// The whole shop behind /api. Static pages are in /public.
import { db, lookAtAddress } from '../lib/db.js';
import { stripe, verifyWebhook } from '../lib/stripe.js';
import { orderMail, tellOwner, addContact, canMail, orderNo } from '../lib/mail.js';
import { SHOP, isAdminHost, isLocal } from '../lib/hosts.js';
import { sign, sendCode, checkCode, who as signedIn, logout } from '../lib/login.js';

const reply = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const CURRENCIES = ['aud', 'usd', 'hkd', 'cny', 'eur', 'gbp', 'sgd', 'nzd', 'cad']; // all have cents
const getProduct = () => db.one('select * from shop.product where id = 1');
const getOrder = (no) => db.one('select * from shop.orders where no = $1', no);
const log = (c, no, what, who = null) => c.run('insert into shop.log (order_no, what, who) values ($1, $2, $3)', no, what, who);
const restock = (c, qty) => c.run('update shop.product set stock = stock + $1 where id = 1', qty);
const ready = (p) => p.price > 0 && !!p.currency && p.shipping !== null && !!p.countries;
const str = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

// our own address, as the visitor typed it
function site(request) {
  const u = new URL(request.url), h = (k) => request.headers.get(k);
  return `${h('x-forwarded-proto') || u.protocol.slice(0, -1)}://${h('x-forwarded-host') || h('host') || u.host}`;
}
const sameSite = (request) => request.headers.get('origin') === site(request);
const ipOf = (request) => sign('ip ' + (request.headers.get('x-real-ip') || 'local'));
async function body(request) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) return null;
  const text = await request.text();
  if (text.length > 5000) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : null; } catch { return null; }
}

// ---------------- shop ----------------
async function product() {
  const p = await getProduct(), open = p.open && ready(p);
  return reply({ open, soldOut: open && p.stock < 1, price: open ? p.price : null, shipping: open ? p.shipping : null, currency: open ? p.currency : null, countries: open ? p.countries.split(',') : [], max: Math.max(1, Math.min(p.per_order, p.stock)) });
}

async function checkout(request) {
  if (!sameSite(request)) return reply({ error: 'origin' }, 403);
  const b = await body(request), qty = b?.qty, lang = b?.lang === 'en' ? 'en' : 'zh';
  const p = await getProduct();
  if (!p.open || !ready(p)) return reply({ error: 'closed' }, 409);
  if (!Number.isInteger(qty) || qty < 1 || qty > p.per_order) return reply({ error: 'qty' }, 400);

  // one visitor cannot hold the whole stock with unpaid orders
  const ip = await ipOf(request);
  const held = await db.one("select count(*)::int as n from shop.orders where ip_hash = $1 and status = 'unpaid' and created_at > now() - interval '35 minutes'", ip);
  if (held.n >= 3) return reply({ error: 'wait' }, 429);

  // take the stock first, in one statement, so the last unit cannot be sold twice
  const take = () => db.tx(async (c) => {
    if ((await c.run('update shop.product set stock = stock - $1 where id = 1 and stock >= $1 and open', qty)) !== 1) return null;
    return (await c.one('insert into shop.orders (qty, unit_price, shipping, currency, lang, ip_hash) values ($1, $2, $3, $4, $5, $6) returning no', qty, p.price, p.shipping, p.currency, lang, ip)).no;
  });
  let no = await take();
  if (!no && (await sweep())) no = await take(); // somebody's unpaid order may have run out
  if (!no) return reply({ error: 'soldout' }, 409);
  try {
    const at = site(request) + (lang === 'en' ? '/en' : '');
    const s = await stripe('POST', 'checkout/sessions', {
      mode: 'payment', locale: lang,
      line_items: { 0: { quantity: qty, price_data: { currency: p.currency, unit_amount: p.price, product_data: { name: 'FlightBoard FB-43' } } } },
      shipping_address_collection: { allowed_countries: Object.fromEntries(p.countries.split(',').map((c, i) => [i, c])) },
      shipping_options: { 0: { shipping_rate_data: { type: 'fixed_amount', display_name: lang === 'en' ? 'Shipping' : '运费', fixed_amount: { amount: p.shipping, currency: p.currency } } } },
      phone_number_collection: { enabled: true },
      client_reference_id: orderNo(no), metadata: { order_no: no },
      payment_intent_data: { description: `FlightBoard ${orderNo(no)}`, metadata: { order_no: no } },
      expires_at: Math.floor(Date.now() / 1000) + 31 * 60,
      success_url: `${at}/done?s={CHECKOUT_SESSION_ID}`, cancel_url: `${at}/order`,
    }, `order-${no}-${Date.now()}`);
    await db.run('update shop.orders set session_id = $1 where no = $2', s.id, no);
    await log(db, no, '下单');
    return reply({ url: s.url });
  } catch (e) {
    console.error('checkout', e.message);
    await giveUp(await getOrder(no), '没能打开付款页，已取消');
    return reply({ error: 'stripe' }, 502);
  }
}

// Brings one order in line with what Stripe says. Safe to run any number of times, also at once.
async function sync(o, why = '30 分钟没付款，自动取消', who = null) {
  if (!o || !['unpaid', 'cancel'].includes(o.status) || !o.session_id) return o;
  const s = await stripe('GET', `checkout/sessions/${encodeURIComponent(o.session_id)}`);
  if (s.payment_status === 'paid') {
    const c = s.customer_details || {}, ship = s.collected_information?.shipping_details || s.shipping_details || {};
    const won = await db.tx(async (t) => {
      const n = await t.run("update shop.orders set status = 'topack', paid_at = now(), total = $1, payment_intent = $2, live = $3, name = $4, email = $5, phone = $6, address = $7::text::jsonb where no = $8 and status = $9",
        s.amount_total, s.payment_intent, !!s.livemode, ship.name || c.name || null, c.email || null, c.phone || null, ship.address ? JSON.stringify(ship.address) : null, o.no, o.status);
      if (n !== 1) return false;
      // paid although we had already given up: the money is real, so the order comes back and takes stock again
      if (o.status === 'cancel') {
        await t.run('update shop.product set stock = greatest(0, stock - $1) where id = 1', o.qty);
        await log(t, o.no, '取消之后客户付款成功，订单恢复。请核对库存');
      }
      await log(t, o.no, '付款');
      return true;
    });
    const fresh = await getOrder(o.no);
    if (won) {
      const [sent] = await Promise.all([orderMail('paid', fresh), tellOwner(fresh)]);
      await log(db, o.no, sent);
    }
    return fresh;
  }
  if (s.status === 'expired' && o.status === 'unpaid') return giveUp(o, why, who);
  return o;
}
async function giveUp(o, why, who) {
  await db.tx(async (c) => {
    if ((await c.run("update shop.orders set status = 'cancel' where no = $1 and status = 'unpaid'", o.no)) !== 1) return;
    await restock(c, o.qty);
    await log(c, o.no, why, who);
  });
  return getOrder(o.no);
}
// Unpaid orders whose time is up: catches notices that never arrived. Returns how many it looked at.
async function sweep() {
  const late = await db.all("select * from shop.orders where status = 'unpaid' and created_at < now() - interval '32 minutes' order by no limit 20");
  await Promise.all(late.map((o) => (o.session_id ? sync(o) : giveUp(o, '没能打开付款页，已取消')).catch((e) => console.error('sweep', o.no, e.message))));
  return late.length;
}

async function webhook(request) {
  const e = verifyWebhook(await request.text(), request.headers.get('stripe-signature'));
  if (!e) return reply({ error: 'signature' }, 400);
  const x = e.data.object, byPayment = () => (x.payment_intent ? db.one('select * from shop.orders where payment_intent = $1', x.payment_intent) : null);
  if (e.type.startsWith('checkout.session.')) {
    const find = () => db.one('select * from shop.orders where session_id = $1', x.id);
    let o = await find();
    if (!o && /^\d{1,9}$/.test(x.metadata?.order_no || '')) { // the page was made but we lost the answer: find the order by its number
      await db.run('update shop.orders set session_id = $1 where no = $2 and session_id is null', x.id, Number(x.metadata.order_no));
      o = await find();
    }
    if (o && e.type === 'checkout.session.async_payment_failed') await giveUp(o, '付款没成功，已取消');
    else await sync(o);
  } else if (e.type === 'charge.refunded') {
    const o = await byPayment();
    if (o && x.refunded) await refunded(o, 'Stripe');
    else if (o) await log(db, o.no, `在 Stripe 退了一部分，共 ${(x.amount_refunded / 100).toFixed(2)} ${o.currency.toUpperCase()}`, 'Stripe');
  } else if (e.type === 'refund.failed') {
    const o = await byPayment();
    if (o) await log(db, o.no, '注意：退款没退到客户手里，去 Stripe 后台处理', 'Stripe');
  }
  return reply({ ok: true });
}

const refunded = (o, who) => db.tx(async (c) => {
  const now = await c.one('select status from shop.orders where no = $1 for update', o.no);
  if (!['topack', 'sent', 'done'].includes(now.status)) return;
  await c.run("update shop.orders set status = 'refund' where no = $1", o.no);
  if (now.status === 'topack') await restock(c, o.qty); // never left, so it is back in stock
  await log(c, o.no, '退款', who);
});

async function receipt(url) {
  const id = url.searchParams.get('s') || '';
  if (!/^cs_[A-Za-z0-9_]{10,}$/.test(id)) return reply({ error: 'id' }, 400);
  let o = await db.one('select * from shop.orders where session_id = $1', id);
  if (!o) return reply({ error: 'none' }, 404);
  try { o = await sync(o); } catch (e) { console.error('receipt', e.message); }
  const a = o.address || {};
  return reply({ no: orderNo(o.no), paid: !['unpaid', 'cancel'].includes(o.status), cancelled: o.status === 'cancel', qty: o.qty, name: o.name, city: a.city || a.state || a.country || null, total: o.total, currency: o.currency, mail: canMail() });
}

async function subscribe(request) {
  if (!sameSite(request)) return reply({ error: 'origin' }, 403);
  const b = await body(request), email = str(b?.email, 201).toLowerCase();
  if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: 'email' }, 400);
  const fresh = await db.run('insert into shop.subscribers (email, lang) values ($1, $2) on conflict do nothing', email, b.lang === 'en' ? 'en' : 'zh');
  if (fresh) await addContact(email);
  return reply({ ok: true });
}

async function login(request, path) {
  if (!sameSite(request)) return reply({ error: '请求不对' }, 403);
  if (path === 'logout') return reply({ ok: true }, 200, { 'Set-Cookie': logout() });
  const b = (await body(request)) || {};
  if (path === 'login') {
    const r = await sendCode(str(b.email, 200).toLowerCase(), await ipOf(request));
    if (r.error === 'wait') return reply({ error: '要得太多次了，一小时后再试' }, 429);
    return r.id ? reply(r) : reply({ error: '验证码没寄出去，检查 Resend 的设置' }, 502);
  }
  const c = await checkCode(str(b.id, 40), str(b.code, 10));
  return c ? reply({ ok: true }, 200, { 'Set-Cookie': c }) : reply({ error: '验证码不对，或者过期了' }, 403);
}

// ---------------- back office ----------------
async function adminApi(request, path, who) {
  if (request.method === 'GET' && path === 'data') {
    await sweep();
    const [p, orders, logs, serials, subs] = await Promise.all([
      getProduct(),
      db.all('select * from shop.orders order by no desc limit 1000'),
      db.all('select order_no, at, what, who from shop.log where order_no > (select coalesce(max(no), 0) - 1000 from shop.orders) order by id desc'),
      db.all('select * from shop.serials'),
      db.all('select * from shop.subscribers order by at desc limit 2000'),
    ]);
    const by = (list, f) => { const m = {}; for (const r of list) (m[r.order_no] ||= []).push(f(r)); return m; };
    const L = by(logs, (r) => ({ at: r.at, what: r.what, who: r.who })), S = by(serials, (r) => r.serial);
    return reply({ who, product: p, subscribers: subs, orders: orders.map(({ ip_hash, session_id, ...o }) => ({ ...o, id: orderNo(o.no), log: L[o.no] || [], serials: S[o.no] || [] })) });
  }
  // the custom header cannot be sent by another website's form
  if (request.method !== 'POST' || !sameSite(request) || request.headers.get('x-admin') !== '1') return reply({ error: '请求不对' }, 403);
  const b = await body(request);
  if (!b) return reply({ error: '请求不对' }, 400);
  if (path === 'product') return saveProduct(b);

  const o = Number.isInteger(b.no) && b.no > 0 && b.no < 2 ** 31 ? await getOrder(b.no) : null;
  if (!o) return reply({ error: '没有这个订单' }, 404);

  if (path === 'ship') {
    const carrier = str(b.carrier, 60), tracking = str(b.tracking, 80), list = [...new Set(str(b.serials, 500).split(/[、,，;；\s]+/).filter(Boolean))];
    if (o.status !== 'topack') return reply({ error: '这个订单现在不能发货' }, 409);
    if (!carrier || !tracking) return reply({ error: '先填快递公司和单号' }, 400);
    if (list.length !== o.qty) return reply({ error: `买了 ${o.qty} 台，要填 ${o.qty} 个不同的序列号，现在是 ${list.length} 个` }, 400);
    for (const s of list) {
      const used = await db.one('select order_no from shop.serials where serial = $1', s);
      if (used) return reply({ error: `序列号 ${s} 已经发给 ${orderNo(used.order_no)} 了` }, 409);
    }
    try {
      await db.tx(async (c) => {
        if ((await c.run("update shop.orders set status = 'sent', carrier = $1, tracking = $2 where no = $3 and status = 'topack'", carrier, tracking, o.no)) !== 1) throw new Error('changed');
        for (const s of list) await c.run('insert into shop.serials (serial, order_no) values ($1, $2)', s, o.no);
        await log(c, o.no, `发货，${carrier} ${tracking}`, who);
      });
    } catch (e) { console.error('ship', e.message); return reply({ error: '没存上，刷新后再试' }, 409); }
    await log(db, o.no, await orderMail('sent', { ...o, carrier, tracking }));
    return reply({ ok: true });
  }
  if (path === 'done') {
    if ((await db.run("update shop.orders set status = 'done' where no = $1 and status = 'sent'", o.no)) !== 1) return reply({ error: '这个订单还没发货' }, 409);
    await log(db, o.no, '签收', who);
    return reply({ ok: true });
  }
  if (path === 'note') {
    await db.run('update shop.orders set note = $1 where no = $2', str(b.note, 1000), o.no);
    return reply({ ok: true });
  }
  if (path === 'refund') {
    if (!['topack', 'sent', 'done'].includes(o.status) || !o.payment_intent) return reply({ error: '这个订单不能退款' }, 409);
    try {
      const r = await stripe('POST', 'refunds', { payment_intent: o.payment_intent, metadata: { order_no: o.no } }); // Stripe itself refuses to refund the same payment twice
      if (r.status === 'failed' || r.status === 'canceled') return reply({ error: 'Stripe 没退成，去 Stripe 后台看原因' }, 502);
    } catch (e) { return reply({ error: '没退成。' + e.message }, 502); }
    await refunded(o, who);
    return reply({ ok: true });
  }
  if (path === 'cancel') {
    if (o.status !== 'unpaid') return reply({ error: '只有没付款的订单能取消' }, 409);
    if (!o.session_id) { await giveUp(o, '人工取消', who); return reply({ ok: true }); }
    try { await stripe('POST', `checkout/sessions/${o.session_id}/expire`); } catch (e) { console.error('expire', e.message); }
    // the customer may have paid a second ago: ask Stripe before giving up
    const after = await sync(o, '人工取消', who);
    if (after.status === 'topack') return reply({ error: '客户刚刚付款了，订单没有取消' }, 409);
    if (after.status === 'unpaid') return reply({ error: 'Stripe 那边还没关掉付款页，过一会儿再试' }, 409);
    return reply({ ok: true });
  }
  return reply({ error: '没有这个操作' }, 404);
}

async function saveProduct(b) {
  const whole = (v, min, max) => (v === null ? null : Number.isInteger(v) && v >= min && v <= max ? v : undefined);
  const price = whole(b.price, 50, 99999900), shipping = whole(b.shipping, 0, 9999900), stock = whole(b.stock, 0, 100000), per = whole(b.per_order, 1, 50);
  const currency = b.currency === null ? null : CURRENCIES.includes(b.currency) ? b.currency : undefined;
  const list = Array.isArray(b.countries) ? [...new Set(b.countries)] : [];
  if (price === undefined) return reply({ error: '单价不对，至少 0.50' }, 400);
  if (shipping === undefined) return reply({ error: '运费不对，包邮就填 0' }, 400);
  if (!Number.isInteger(stock)) return reply({ error: '库存不对' }, 400);
  if (!Number.isInteger(per)) return reply({ error: '每单最多几台，填 1 到 50' }, 400);
  if (currency === undefined) return reply({ error: '币种不对' }, 400);
  if (!list.every((c) => /^[A-Z]{2}$/.test(c))) return reply({ error: '国家代码是两个大写字母，例如 AU' }, 400);
  const countries = list.join(',') || null;
  if (b.open && !ready({ price, currency, shipping, countries })) return reply({ error: '单价、币种、运费、送货国家都填好，才能开始卖' }, 400);
  if (b.open && !process.env.STRIPE_SECRET_KEY) return reply({ error: '还没接 Stripe，客户付不了款，先不能开始卖。其他设置可以先保存' }, 400);
  if (b.open && (process.env.STRIPE_SECRET_KEY || '').includes('_live_')) { // real money: the terms must be finished first
    for (const p of ['/policy', '/en/policy']) {
      const page = await fetch(SHOP + p).then((r) => r.text()).catch(() => '');
      if (!page || page.includes('data-todo')) return reply({ error: '现在是正式收款，购买须知还没写完，写完才能开始卖' }, 400);
    }
  }
  // only write the stock if nobody bought anything since the page was loaded
  const n = await db.run('update shop.product set price = $1, currency = $2, shipping = $3, countries = $4, stock = $5, per_order = $6, open = $7 where id = 1 and stock = $8', price, currency, shipping, countries, stock, per, !!b.open, Number.isInteger(b.was_stock) ? b.was_stock : -1);
  return n === 1 ? reply({ ok: true }) : reply({ error: '刚刚有人下单，库存变了。刷新后再改' }, 409);
}

async function route(request) {
  const url = new URL(request.url), m = request.method;
  // vercel.json sends every /api/… here; the original path is in the address, or else in ?p=
  const path = /^\/api(\/index)?\/?$/.test(url.pathname) ? url.searchParams.get('p') || '' : url.pathname.slice(5);
  const at = `${m} ${path}`, host = new URL(site(request)).host, office = path.startsWith('admin/') || /^(login|login\/check|logout)$/.test(path);
  // no shop at the back office address, no back office anywhere else
  if (!isLocal(host) && isAdminHost(host) !== office && at !== 'GET health') return reply({ error: 'not found' }, 404);
  if (at === 'GET product') return product();
  if (at === 'POST checkout') return checkout(request);
  if (at === 'GET receipt') return receipt(url);
  if (at === 'POST subscribe') return subscribe(request);
  if (at === 'POST stripe') return webhook(request);
  if (at === 'GET health') { // is the database there, and is it next door? (the regions should match)
    const t = Date.now(); await getProduct(); const open = Date.now() - t; await getProduct();
    return reply({ ok: true, connect: open, query: Date.now() - t - open, here: process.env.VERCEL_REGION || null, database: (process.env.DATABASE_URL || '').match(/@[\w-]*?((?:ap|eu|us|ca|sa)-[a-z]+-\d)\./)?.[1] || null });
  }
  if (at === 'GET sweep') { await sweep(); return reply({ ok: true }); } // only tidies what is overdue, so anyone may ask
  if (['POST login', 'POST login/check', 'POST logout'].includes(at)) return login(request, path);
  if (path.startsWith('admin/')) {
    const who = await signedIn(request);
    return who ? adminApi(request, path.slice(6), who) : reply({ error: '没有登录' }, 403);
  }
  return reply({ error: 'not found' }, 404);
}

export default {
  async fetch(request) {
    try { return await route(request); } catch (e) {
      console.error(request.method, new URL(request.url).pathname, e.stack || e);
      if (e.code === '28P01' || /password|tenant|ENOTFOUND|Invalid URL/i.test(e.message)) console.error('DATABASE_URL:', lookAtAddress().join('; '));
      return reply({ error: '出错了' }, 500); // Stripe retries a webhook that gets a 500
    }
  },
};
