// Whole shop on this computer: the real /api code on a real Postgres, with pretend Stripe and Resend.
// Needs Postgres:  TEST_DATABASE_URL=postgres://…/an_empty_test_db node test/run.mjs
// node test/run.mjs --serve  keeps it running to click through at http://localhost:8799
import http from 'node:http';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import postgres from 'postgres';

const serve = process.argv.includes('--serve'), PORT = 8799, FAKE = 8798, SITE = `http://localhost:${PORT}`, TEAM = `http://localhost:${FAKE}`;
const WH = 'whsec_test', DB = process.env.TEST_DATABASE_URL;
if (!DB || !['localhost', '127.0.0.1'].includes(new URL(DB).hostname)) { console.log('先设好 TEST_DATABASE_URL，而且只能是本机的空数据库：测试会清空它'); process.exit(1); }
const S = new Map(), mails = [], refunds = []; let failNext = false, seen = [], contacts = [];
const pay = (s) => Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: 'pi_' + s.id.slice(8), amount_total: s.total, livemode: false,
  customer_details: { name: 'Lin Yue', email: 'lin@example.com', phone: '+61400000000' },
  collected_information: { shipping_details: { name: '林 <b>越</b>', address: { line1: '1 Example St', line2: null, city: 'Perth', state: 'WA', postal_code: '6000', country: 'AU' } } } });

http.createServer(async (q, r) => {
  let b = ''; for await (const c of q) b += c;
  const u = new URL(q.url, TEAM), f = new URLSearchParams(b), out = (d, c = 200) => { r.writeHead(c, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(d)); };
  if (u.pathname === '/contacts') { contacts.push(JSON.parse(b).email); return out({ id: 'c' }); }
  if (u.pathname === '/emails') { mails.push(JSON.parse(b)); return out({ id: 'm' }); }
  if (u.pathname === '/pay') { const s = S.get(u.searchParams.get('s')); pay(s); await hook('checkout.session.completed', s); r.writeHead(302, { Location: s.success_url.replace('{CHECKOUT_SESSION_ID}', s.id) }); return r.end(); }
  if (u.pathname === '/v1/checkout/sessions' && q.method === 'POST') {
    seen.push({ f, h: q.headers });
    if (failNext) { failNext = false; return out({ error: { message: 'pretend failure' } }, 500); }
    const id = 'cs_test_' + randomBytes(12).toString('hex');
    const s = { id, object: 'checkout.session', status: 'open', payment_status: 'unpaid', livemode: false, metadata: { order_no: f.get('metadata[order_no]') }, success_url: f.get('success_url'), url: `${TEAM}/pay?s=${id}`,
      total: f.get('line_items[0][quantity]') * f.get('line_items[0][price_data][unit_amount]') + Number(f.get('shipping_options[0][shipping_rate_data][fixed_amount][amount]')) };
    S.set(id, s); return out(s);
  }
  const m = u.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)(\/expire)?$/);
  if (m) { const s = S.get(m[1]); if (!s) return out({ error: { message: 'none' } }, 404); if (m[2]) { if (s.status !== 'open') return out({ error: { message: 'not open' } }, 400); s.status = 'expired'; } return out(s); }
  if (u.pathname === '/v1/refunds') { refunds.push(f.get('payment_intent')); return out({ id: 're_1', status: 'succeeded' }); }
  out({ error: { message: 'unknown ' + u.pathname } }, 404);
}).listen(FAKE);

const sign = (body, t = Math.floor(Date.now() / 1000), key = WH) => `t=${t},v1=${createHmac('sha256', key).update(`${t}.${body}`).digest('hex')}`;
const hook = (type, object, header) => { const body = JSON.stringify({ id: 'evt_' + randomBytes(6).toString('hex'), type, data: { object } }); return fetch(SITE + '/api/stripe', { method: 'POST', body, headers: { 'Stripe-Signature': header === undefined ? sign(body) : header(body) } }); };
const sqlc = postgres(DB, { onnotice: () => {} }), sql = (t) => sqlc.unsafe(t);
await sql('drop schema if exists shop cascade'); await sql(readFileSync('db/schema.sql', 'utf8')); await sql(readFileSync('db/schema.sql', 'utf8'));
Object.assign(process.env, { DATABASE_URL: DB, STRIPE_SECRET_KEY: 'sk_test_local', STRIPE_WEBHOOK_SECRET: WH, STRIPE_BASE: TEAM, RESEND_BASE: TEAM, RESEND_API_KEY: 're_local', MAIL_FROM: 'Test <a@example.com>', ADMIN_EMAIL: 'Boss@example.com, second@example.com', SHOP_URL: SITE, ADMIN_HOST: 'office.test' });
const { default: api } = await import('../api/index.js');

// what Vercel does with /public and vercel.json
const V = JSON.parse(readFileSync('vercel.json', 'utf8')), all = Object.fromEntries(V.headers[0].headers.map((h) => [h.key, h.value]));
const TYPE = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain' };
http.createServer(async (q, r) => {
  const u = new URL(q.url, SITE);
  if (u.pathname.startsWith('/api')) {
    const chunks = []; for await (const c of q) chunks.push(c);
    const a = await api.fetch(new Request(u, { method: q.method, headers: q.headers, body: ['GET', 'HEAD'].includes(q.method) ? undefined : Buffer.concat(chunks) }));
    r.writeHead(a.status, { ...all, ...Object.fromEntries(a.headers) }); return r.end(Buffer.from(await a.arrayBuffer()));
  }
  const p = join('public', u.pathname), f = [p, p + '.html', join(p, 'index.html')].find((x) => existsSync(x) && statSync(x).isFile());
  r.writeHead(f ? 200 : 404, { ...all, 'Content-Type': TYPE[extname(f || 'x.html')] }); r.end(readFileSync(f || 'public/404.html'));
}).listen(PORT);
const stop = (c) => process.exit(c);

const post = (path, data, h = {}) => fetch(SITE + '/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE, ...h }, body: JSON.stringify(data) });
let cookie = '';
const codeIn = (m) => m?.text.match(/\d{6}/)?.[0], codes = () => mails.filter((m) => m.subject.startsWith('后台验证码'));
const signIn = async (email = 'boss@example.com') => { const { id } = await (await post('login', { email })).json(); const r = await post('login/check', { id, code: codeIn(codes().at(-1)) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
const A = (path, data, h = {}) => fetch(SITE + '/api/admin/' + path, { method: data ? 'POST' : 'GET', headers: { Cookie: cookie, ...(data ? { 'Content-Type': 'application/json', 'X-Admin': '1', Origin: SITE } : {}), ...h }, body: data && JSON.stringify(data) });
const state = async () => (await A('data')).json();
const buy = (qty, h = {}, lang = 'zh') => post('checkout', { qty, lang }, h);
const PRODUCT = { price: 12345, shipping: 1500, currency: 'aud', stock: 10, per_order: 3, countries: ['AU', 'HK'], open: true };
const shop = async (over = {}) => A('product', { ...PRODUCT, was_stock: (await state()).product.stock, ...over });
const clear = () => sql("update shop.orders set ip_hash = 'x'");
const toBuyer = () => mails.filter((m) => m.to[0] === 'lin@example.com');
const byUrl = (url) => S.get(new URL(url).searchParams.get('s'));

if (serve) { cookie = await signIn(); await shop(); console.log(`打开 ${SITE} ，后台 ${SITE}/admin ，登录邮箱 boss@example.com，验证码会显示在这里。价格是测试用的假数，付款页是假的。按 Ctrl+C 结束。`); let n = codes().length; setInterval(() => { for (; n < codes().length; n++) console.log('验证码 ' + codeIn(codes()[n])); }, 300); }
else {
  let bad = 0; const ok = (name, c, extra = '') => { if (!c) bad++; console.log(`${c ? '通过' : '失败'}  ${name}${c ? '' : '  ' + extra}`); };
  let r, d, s, o;
  cookie = await signIn(); ok('用邮箱验证码能登录', cookie.startsWith('__Host-gal=') && (await A('data')).status === 200);
  // closed until everything is set
  d = await (await fetch(SITE + '/api/product')).json(); ok('没定价时不卖，也不显示价格', !d.open && d.price === null);
  ok('没开卖时下不了单', (await buy(1)).status === 409);
  ok('缺价格不能开卖', (await shop({ price: null })).status === 400); ok('缺国家不能开卖', (await shop({ countries: [] })).status === 400);
  ok('价格填小数分被拒', (await shop({ price: 1.5 })).status === 400);
  delete process.env.STRIPE_SECRET_KEY; ok('没接 Stripe 时不能开卖，但能先存价格', (await shop()).status === 400 && (await shop({ open: false })).status === 200);
  process.env.STRIPE_SECRET_KEY = 'sk_live_x'; ok('正式收款时，购买须知没填完不能开卖', (await shop()).status === 400); process.env.STRIPE_SECRET_KEY = 'sk_test_local';
  ok('填齐后能开卖', (await shop()).status === 200);
  // who may enter
  const no = async (c) => (await fetch(SITE + '/api/admin/data', { headers: c ? { Cookie: c } : {} })).status === 403;
  const was = codes().length;
  d = await (await post('login', { email: 'stranger@example.com' })).json(); ok('别人的邮箱收不到验证码，页面也看不出来', /^[0-9a-f-]{36}$/.test(d.id) && codes().length === was);
  ok('没登录进不了后台', await no('') && (await fetch(SITE + '/api/index?p=admin/data')).status === 403 && (await post('admin/product', PRODUCT, { 'X-Admin': '1' })).status === 403);
  const [body] = cookie.slice(11).split('.'), forged = Buffer.from(JSON.stringify({ e: 'boss@example.com', x: Date.now() + 1e9 })).toString('base64url');
  ok('假登录被拒', await no(`__Host-gal=${forged}.${'0'.repeat(64)}`) && await no(`__Host-gal=${body}`) && await no('__Host-gal=x.y') && await no(cookie.replace(body, forged)));
  process.env.ADMIN_EMAIL = 'second@example.com'; ok('从名单里拿掉的人马上进不去', await no(cookie)); process.env.ADMIN_EMAIL = 'Boss@example.com, second@example.com';
  d = await (await post('login', { email: 'second@example.com' })).json(); const right = codeIn(codes().at(-1)), wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await post('login/check', { id: d.id, code: wrong }); ok('猜错 5 次后，对的验证码也作废', (await post('login/check', { id: d.id, code: right })).status === 403);
  await sql("update shop.codes set ip_hash = 'x'"); d = await (await post('login', { email: 'boss@example.com' })).json(); const c1 = codeIn(codes().at(-1)); r = await post('login/check', { id: d.id, code: c1 });
  ok('验证码只能用一次', r.status === 200 && (await post('login/check', { id: d.id, code: c1 })).status === 403); ok('登录凭证别的脚本读不到', /HttpOnly; Secure; SameSite=Strict/.test(r.headers.get('set-cookie')));
  d = await (await post('login', { email: 'boss@example.com' })).json(); await sql("update shop.codes set at = now() - interval '11 minutes'"); ok('验证码 10 分钟过期', (await post('login/check', { id: d.id, code: codeIn(codes().at(-1)) })).status === 403);
  await sql('delete from shop.codes'); r = []; for (let i = 0; i < 7; i++) r.push((await post('login', { email: 'boss@example.com' })).status); ok('一小时最多要 6 次验证码', r.at(-1) === 429 && r[5] === 200, r.join());
  ok('别的网站不能代发后台操作', (await A('product', PRODUCT, { Origin: 'https://evil.example' })).status === 403 && (await A('product', PRODUCT, { 'X-Admin': '0' })).status === 403);
  const office = { 'X-Forwarded-Host': 'office.test', Origin: 'http://office.test' };
  await sql('delete from shop.codes'); ok('后台网址能用后台', (await A('data', null, office)).status === 200 && (await post('login', { email: 'stranger@example.com' }, office)).status === 200);
  ok('后台网址上没有商店', (await buy(1, office)).status === 404 && (await fetch(SITE + '/api/product', { headers: office })).status === 404);
  const shopHost = { 'X-Forwarded-Host': 'www.shop.test', Origin: 'http://www.shop.test' };
  ok('官网网址上没有后台', (await A('data', null, shopHost)).status === 404 && (await post('login', { email: 'boss@example.com' }, shopHost)).status === 404 && (await fetch(SITE + '/api/product', { headers: shopHost })).status === 200);
  // order
  ok('数量不对被拒', (await Promise.all([0, 4, 1.5, -1, '2', null].map((q) => buy(q)))).every((x) => x.status === 400));
  ok('别的网站不能代下单', (await buy(1, { Origin: 'https://evil.example' })).status === 403);
  r = await buy(2); d = await r.json(); s = byUrl(d.url); const sent = seen.at(-1).f;
  ok('下单得到付款页', r.status === 200 && s.total === 12345 * 2 + 1500);
  ok('传给 Stripe 的国家、币种、时限正确', sent.get('shipping_address_collection[allowed_countries][1]') === 'HK' && sent.get('line_items[0][price_data][currency]') === 'aud' && sent.get('expires_at') - Date.now() / 1000 > 1800);
  ok('先占住库存', (await state()).product.stock === 8);
  ok('没付款时凭证页说没付款', !(await (await fetch(`${SITE}/api/receipt?s=${s.id}`)).json()).paid);
  // webhook
  const bodySig = (t, k) => (b) => sign(b, t, k);
  pay(s);
  ok('假通知被拒', (await hook('checkout.session.completed', s, bodySig(undefined, 'wrong'))).status === 400 && (await hook('checkout.session.completed', s, () => '')).status === 400 && (await hook('checkout.session.completed', s, bodySig(1000))).status === 400 && (await state()).orders[0].status === 'unpaid');
  await Promise.all([1, 2, 3].map(() => hook('checkout.session.completed', s))); d = await state(); o = d.orders[0];
  ok('付款后变待发货', o.status === 'topack' && o.total === 26190 && o.address.city === 'Perth' && o.live === false);
  ok('同一通知来三次只记一次、只发一封信', o.log.filter((l) => l.what === '付款').length === 1 && toBuyer().length === 1 && d.product.stock === 8, JSON.stringify(o.log) + toBuyer().length);
  d = await (await fetch(`${SITE}/api/receipt?s=${s.id}`)).json(); ok('登机牌有订单号，不含邮箱电话地址', d.paid && d.no === 'FB43-0001' && !JSON.stringify(d).match(/lin@|6140|Example St/));
  // ship
  ok('序列号数量不对不能发', (await A('ship', { no: 1, carrier: 'AusPost', tracking: 'T1', serials: 'A1' })).status === 400);
  ok('没单号不能发', (await A('ship', { no: 1, carrier: 'AusPost', tracking: '', serials: 'A1 A2' })).status === 400);
  ok('没发货不能标签收', (await A('done', { no: 1 })).status === 409);
  ok('填齐能发货', (await A('ship', { no: 1, carrier: 'AusPost', tracking: 'T1', serials: 'A1、A2' })).status === 200 && toBuyer().length === 2 && toBuyer()[1].text.includes('T1'));
  ok('不能重复发货', (await A('ship', { no: 1, carrier: 'AusPost', tracking: 'T1', serials: 'A3、A4' })).status === 409);
  ok('签收', (await A('done', { no: 1 })).status === 200);
  // refund of a shipped order does not add stock; of an unshipped one does
  ok('退款', (await A('refund', { no: 1 })).status === 200 && refunds.length === 1 && (await state()).product.stock === 8);
  ok('不能退两次', (await A('refund', { no: 1 })).status === 409 && refunds.length === 1);
  s = byUrl((await (await buy(1, {}, 'en')).json()).url); pay(s); await hook('checkout.session.completed', s);
  ok('用过的序列号不能再发', (await A('ship', { no: 2, carrier: 'x', tracking: 'y', serials: 'A1' })).status === 409);
  ok('英文订单发英文信', toBuyer().at(-1).subject.includes('is paid'));
  await hook('charge.refunded', { payment_intent: s.payment_intent, refunded: false, amount_refunded: 500 }); ok('在 Stripe 退一部分只记一笔', (await state()).orders[0].status === 'topack');
  await hook('charge.refunded', { payment_intent: s.payment_intent, refunded: true, amount_refunded: 13845 }); d = await state(); ok('在 Stripe 全退会同步过来，库存加回', d.orders[0].status === 'refund' && d.product.stock === 8);
  // expiry, cancel, failure
  s = byUrl((await (await buy(3)).json()).url); s.status = 'expired'; await Promise.all([1, 2].map(() => hook('checkout.session.expired', s))); d = await state();
  ok('过期没付款会取消，库存只加回一次', d.orders[0].status === 'cancel' && d.product.stock === 8);
  failNext = true; r = await buy(1); d = await state(); ok('付款页打不开时库存加回', r.status === 502 && d.product.stock === 8 && d.orders[0].status === 'cancel');
  s = byUrl((await (await buy(1)).json()).url); const n5 = (await state()).orders[0].no; ok('人工取消', (await A('cancel', { no: n5 })).status === 200 && s.status === 'expired' && (await state()).product.stock === 8);
  s = byUrl((await (await buy(1)).json()).url); pay(s); const n6 = (await state()).orders[0].no; r = await A('cancel', { no: n6 }); d = await state(); ok('客户刚付款时取消不掉，订单转待发货', r.status === 409 && d.orders[0].status === 'topack' && d.product.stock === 7);
  // money arrives for an order whose page we lost track of
  s = byUrl((await (await buy(1)).json()).url); const n7 = (await state()).orders[0].no; await sql(`update shop.orders set session_id = null, status = 'cancel' where no = ${n7}; update shop.product set stock = stock + 1`); pay(s); await hook('checkout.session.completed', s); d = await state(); ok('没存上的订单，付款后能找回', d.orders[0].status === 'topack' && d.product.stock === 6, JSON.stringify(d.orders[0]));
  // missed webhook, picked up by the timer
  s = byUrl((await (await buy(1)).json()).url); pay(s); const s2 = byUrl((await (await buy(1)).json()).url); s2.status = 'expired'; await sql("update shop.orders set created_at = '2026-01-01' where status = 'unpaid'");
  await fetch(SITE + '/api/sweep'); d = await state(); ok('漏掉的通知，定时核对会补上', d.orders[1].status === 'topack' && d.orders[0].status === 'cancel' && d.product.stock === 5, JSON.stringify(d.orders.slice(0, 2).map((x) => x.status)) + d.product.stock);
  // limits
  await clear(); for (let i = 0; i < 3; i++) await buy(1); ok('同一个人最多占 3 张没付款的单', (await buy(1)).status === 429); await clear();
  await shop({ stock: 1 }); s = byUrl((await (await buy(1)).json()).url); s.status = 'expired'; await sql("update shop.orders set created_at = '2026-01-01' where status = 'unpaid'"); ok('别人过期的单会让出库存', (await buy(1)).status === 200); await clear(); await shop({ stock: 1 });
  r = (await Promise.all(Array.from({ length: 6 }, () => buy(1)))).map((x) => x.status); d = await state(); ok('最后一台，6 个人同时抢，只卖出 1 台', r.filter((x) => x === 200).length === 1 && d.product.stock === 0, r.join());
  d = await (await fetch(SITE + '/api/product')).json(); ok('卖完后页面显示卖完', d.open && d.soldOut);
  ok('改商品时库存被人买走会提醒', (await shop({ was_stock: 99 })).status === 409);
  // mail list
  const sub = (email, h = {}) => fetch(SITE + '/api/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE, ...h }, body: JSON.stringify({ email, lang: 'zh' }) });
  await sub('a@b.co'); await sub('A@b.co '); ok('留邮箱，不重复，格式不对被拒', (await state()).subscribers.length === 1 && contacts.length === 1 && (await sub('nope')).status === 400);
  ok('不存在的页面是 404', (await fetch(SITE + '/nothing')).status === 404 && (await fetch(SITE + '/api/nothing')).status === 404);
  ok('页面里看不到的 ?p= 写法也走同一套检查', (await fetch(SITE + '/api/index?p=product')).status === 200);
  ok('老板收到新订单通知', mails.some((m) => m.to[0] === 'boss@example.com' && m.subject.includes('新订单') && m.text.includes('https://office.test/admin')));
  ok('邮件里客户写的字不会变成代码', toBuyer()[0].html.includes('&#60;b&#62;'));
  for (const p of ['/admin', '/', '/en', '/flightboard', '/en/flightboard', '/journal', '/en/journal', '/order', '/en/order', '/done', '/en/done', '/policy', '/en/policy']) { r = await fetch(SITE + p); if (r.status !== 200 || !r.headers.get('content-security-policy')) ok('页面 ' + p, false, r.status); }
  console.log(bad ? `\n${bad} 项失败` : '\n全部通过');
  stop(bad ? 1 : 0);
}
