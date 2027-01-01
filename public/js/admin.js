// Back office. Everything a customer typed is put on the page as plain text, never as HTML.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? (e[k] = v) : e.setAttribute(k, v); e.append(...kids.filter((k) => k !== null && k !== undefined)); return e; };
const NAMES = { unpaid: '待付款', topack: '待发货', sent: '已发货', done: '已签收', refund: '已退款', cancel: '已取消' };
const CUR = { aud: '澳元 AUD', usd: '美元 USD', hkd: '港元 HKD', cny: '人民币 CNY', eur: '欧元 EUR', gbp: '英镑 GBP', sgd: '新加坡元 SGD', nzd: '新西兰元 NZD', cad: '加元 CAD' };
const region = (c) => { try { return new Intl.DisplayNames(['zh-CN'], { type: 'region' }).of(c); } catch { return c; } };
const when = (s) => (s ? new Date(s).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const money = (o) => `${((o.total ?? o.unit_price * o.qty + o.shipping) / 100).toFixed(2)} ${o.currency.toUpperCase()}`;
const addr = (a) => (a ? [a.line1, a.line2, a.city, a.state, a.postal_code, a.country && region(a.country)].filter(Boolean).join('，') : '');
const mask = (s) => (s ? s.slice(0, 3) + '••••' + s.slice(-2) : '没有');
let D = null, filter = 'all', sel = null, shown = false, asking = '', open = false, loaded = 0;

const alertMsg = (t) => { $('alert').textContent = t; $('alert').hidden = !t; };
const load = async () => {
  try {
    const r = await fetch('/api/admin/data');
    if (r.status === 403) { door(); return false; }
    if (!r.ok) throw 0;
    D = await r.json(); alertMsg('');
  } catch { alertMsg('没读到数据。等一会儿刷新看看；一直这样，就是数据库没连上。'); return false; }
  $('who').textContent = D.who; draw(); return true;
};
const tab = (id) => document.querySelectorAll('[data-tab]').forEach((x) => { const on = x.dataset.tab === id; x.setAttribute('aria-pressed', String(on)); $(x.dataset.tab).hidden = !on; });
const nav = document.querySelector('nav');
// not signed in: show only the login form
function door() {
  D = null; sel = null; tab(''); nav.hidden = true; $('out').hidden = true; $('who').textContent = ''; $('rows').replaceChildren(); $('detail').replaceChildren(); $('detail').hidden = true; $('subs-list').replaceChildren();
  $('login').hidden = false; $('l-mail').focus();
}
async function enter() { if (await load()) { $('login').hidden = true; nav.hidden = false; $('out').hidden = false; tab('orders'); } }
let ticket = '';
const stage = (n) => { $('step-1').hidden = n !== 1; $('step-2').hidden = n !== 2; $('l-back').hidden = n !== 2; $('l-go').textContent = n === 1 ? '寄验证码' : '登录'; $('l-msg').textContent = ''; $('l-code').value = ''; (n === 1 ? $('l-mail') : $('l-code')).focus(); };
const knock = async (path, data) => {
  $('l-go').disabled = true; $('l-msg').textContent = '';
  let d = null;
  try { const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); d = await r.json(); if (!r.ok) { $('l-msg').textContent = d.error || '没成功，再试一次'; d = null; } } catch { $('l-msg').textContent = '网络连不上，再试一次'; }
  $('l-go').disabled = false; return d;
};
$('login-form').onsubmit = async (e) => {
  e.preventDefault();
  if (!$('step-1').hidden) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test($('l-mail').value.trim())) { $('l-msg').textContent = '邮箱格式不对'; return; }
    const d = await knock('login', { email: $('l-mail').value }); if (d) { ticket = d.id; stage(2); }
  } else if (await knock('login/check', { id: ticket, code: $('l-code').value.trim() })) { stage(1); await enter(); }
};
$('l-back').onclick = () => stage(1);
$('out').onclick = async () => { await knock('logout', {}); door(); };
const post = async (path, data) => {
  try {
    const r = await fetch('/api/admin/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' }, body: JSON.stringify(data) });
    const d = await r.json(); return r.ok ? '' : d.error || '没成功，再试一次';
  } catch { return '网络连不上，刷新看看有没有成功，再决定要不要重试'; }
};
// one button, one request: stays grey until the answer is in
const act = async (btn, path, data, err) => {
  btn.disabled = true; err.textContent = '';
  const bad = await post(path, data);
  if (bad) { err.textContent = bad; btn.disabled = false; return false; }
  asking = ''; await load(); return true;
};

const match = (o) => (filter === 'all' || o.status === filter) && [o.id, o.name, o.email, o.phone, o.tracking, ...o.serials].join(' ').toLowerCase().includes($('q').value.trim().toLowerCase());
function draw() {
  $('filters').replaceChildren(...['all', ...Object.keys(NAMES)].map((k) => el('button', { type: 'button', ariaPressed: String(filter === k), onclick: () => { filter = k; draw(); } }, `${k === 'all' ? '全部' : NAMES[k]} ${k === 'all' ? D.orders.length : D.orders.filter((o) => o.status === k).length}`)));
  const list = D.orders.filter(match);
  $('rows').replaceChildren(...list.map((o) => el('button', { type: 'button', className: 'grid ro', ariaPressed: String(sel === o.no), onclick: () => { sel = o.no; shown = false; asking = ''; draw(); if (innerWidth < 861) scrollTo(0, 0); } },
    el('span', { className: 'c1' }, o.id), el('span', { className: 'c2' }, o.name || '还没填'), el('span', { className: 'c3' }, when(o.created_at)), el('span', { className: 'c4' }, `${o.qty} 台`), el('span', { className: 'c5' }, money(o)), el('span', { className: 'c6' }, o.carrier ? `${o.carrier} ${o.tracking}` : ''), el('span', { className: 'c7' }, el('span', { className: 'pill ' + o.status }, NAMES[o.status])))));
  if (!list.length) $('rows').append(el('div', { className: 'none' }, D.orders.length ? '这里没有订单。' : '还没有订单。'));
  detail();
  if (!loaded++) goods();
  subs();
}

function detail() {
  const o = D.orders.find((x) => x.no === sel), box = $('detail');
  box.hidden = !o; $('orders').classList.toggle('open', !!o);
  if (!o) return;
  const err = el('div', { className: 'err', role: 'alert' });
  const out = [
    el('div', { className: 'row between' }, el('h2', {}, o.id), el('button', { type: 'button', className: 'lt', onclick: () => { sel = null; draw(); } }, '关闭')),
    el('div', { className: 'row' }, el('span', { className: 'pill ' + o.status }, NAMES[o.status]), el('span', {}, `${o.qty} 台`), el('span', {}, money(o))),
  ];
  if (o.live === false) out.push(el('div', { className: 'test' }, '测试付款，没有真的收到钱。不要发货。'));
  if (o.name || o.email) out.push(el('section', {}, el('div', { style: 'font-weight:700;font-size:19px' }, o.name || ''), el('div', {}, shown ? o.phone || '没有电话' : mask(o.phone)), el('div', {}, shown ? addr(o.address) || '没有地址' : o.address ? `${o.address.city || ''} ••••` : '没有地址'), el('div', {}, shown ? o.email || '没有邮箱' : mask(o.email)),
    el('button', { type: 'button', className: 'lt', style: 'margin-top:10px', onclick: () => { shown = !shown; detail(); } }, shown ? '收起联系方式' : '显示联系方式')));
  if (o.status === 'topack') {
    const co = el('input', { id: 'a-co', type: 'text' }), tr = el('input', { id: 'a-tr', type: 'text' }), sn = el('input', { id: 'a-sn', type: 'text', placeholder: o.qty > 1 ? `${o.qty} 个，用顿号隔开` : '' }), e = el('div', { className: 'err', role: 'alert' });
    const b = el('button', { type: 'button', className: 'dk', onclick: () => act(b, 'ship', { no: o.no, carrier: co.value, tracking: tr.value, serials: sn.value }, e) }, '确认发货');
    out.push(el('section', { className: 'stack' }, el('h3', { style: 'margin:0' }, '发货'), el('div', {}, el('label', { htmlFor: 'a-co' }, '快递公司'), co), el('div', {}, el('label', { htmlFor: 'a-tr' }, '快递单号'), tr), el('div', {}, el('label', { htmlFor: 'a-sn' }, '设备序列号'), sn), e, b));
  } else if (o.carrier) out.push(el('section', {}, el('h3', {}, '物流'), el('div', {}, `${o.carrier} ${o.tracking}`), el('div', {}, '序列号 ' + o.serials.join('、'))));
  if (o.status === 'sent') { const b = el('button', { type: 'button', className: 'dk', onclick: () => act(b, 'done', { no: o.no }, err) }, '标记已签收'); out.push(b); }
  if (o.status === 'unpaid') { const b = el('button', { type: 'button', className: 'lt', onclick: () => act(b, 'cancel', { no: o.no }, err) }, '取消订单'); out.push(el('section', {}, el('p', { className: 'soft', style: 'margin:0 0 12px' }, '客户还没付款。付款后这里会自动变成待发货。'), b)); }
  const note = el('textarea', { id: 'a-note', rows: 2, value: o.note }), nm = el('div', { className: 'err', role: 'status' });
  const nb = el('button', { type: 'button', className: 'lt', onclick: () => act(nb, 'note', { no: o.no, note: note.value }, nm) }, '保存备注');
  out.push(el('section', { className: 'stack' }, el('div', {}, el('label', { htmlFor: 'a-note' }, '内部备注，客户看不到'), note), nm, nb));
  out.push(el('section', {}, el('h3', {}, '记录'), ...o.log.map((l) => el('div', { className: 'log' }, el('span', {}, when(l.at)), el('span', {}, l.what)))));
  if (['topack', 'sent', 'done'].includes(o.status)) {
    if (asking === 'refund') {
      const yes = el('button', { type: 'button', className: 'dk red', onclick: () => act(yes, 'refund', { no: o.no }, err) }, '确认退款');
      out.push(el('div', { className: 'box' }, el('p', { style: 'line-height:1.6;margin-bottom:14px' }, `全额退 ${money(o)} 给${o.name || '客户'}？退了就收不回来。`), el('div', { className: 'row' }, yes, el('button', { type: 'button', className: 'lt', onclick: () => { asking = ''; detail(); } }, '不退'))));
    } else out.push(el('button', { type: 'button', className: 'lt red', onclick: () => { asking = 'refund'; detail(); } }, '退款'));
  }
  out.push(err);
  box.replaceChildren(...out);
}

const codes = () => [...new Set($('g-to').value.toUpperCase().split(/[\s,，、]+/).filter(Boolean))];
const names = () => { $('g-names').textContent = codes().map((c) => (/^[A-Z]{2}$/.test(c) ? region(c) : `${c}？`)).join('、'); };
function goods() {
  const p = D.product;
  $('g-price').value = p.price === null ? '' : (p.price / 100).toFixed(2); $('g-ship').value = p.shipping === null ? '' : (p.shipping / 100).toFixed(2);
  $('g-cur').value = p.currency || ''; $('g-stock').value = p.stock; $('g-per').value = p.per_order; $('g-to').value = (p.countries || '').split(',').filter(Boolean).join(', ');
  open = !!p.open; names(); sw();
}
const sw = () => { $('open-t').textContent = open ? '正在卖' : '没在卖'; $('open-b').textContent = open ? '停售' : '开始卖'; };
const cents = (v) => { v = v.trim(); return v === '' ? null : /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 'bad'; };
const int = (v) => (/^\d+$/.test(v.trim()) ? Number(v) : 'bad');
const save = async (want) => {
  const btns = [$('open-b'), $('goods-form').querySelector('[type=submit]')], m = $('g-msg');
  btns.forEach((b) => { b.disabled = true; }); m.className = ''; m.textContent = '';
  const bad = await post('product', { price: cents($('g-price').value), shipping: cents($('g-ship').value), currency: $('g-cur').value || null, stock: int($('g-stock').value), per_order: int($('g-per').value), countries: codes(), open: want, was_stock: D.product.stock });
  if (!bad && await load()) goods();
  m.className = bad ? 'err' : ''; m.textContent = bad || '已保存';
  btns.forEach((b) => { b.disabled = false; });
};
$('open-b').onclick = () => save(!open);
$('goods-form').onsubmit = (e) => { e.preventDefault(); save(open); };
$('g-to').oninput = names;
$('g-cur').append(...Object.entries(CUR).map(([k, v]) => el('option', { value: k }, v)));

function subs() {
  $('subs-list').replaceChildren(...(D.subscribers.length ? D.subscribers.map((s) => el('div', { className: 'sub' }, el('span', {}, s.email), el('span', { className: 'soft', style: 'margin:0' }, `${s.lang === 'en' ? '英文' : '中文'}　${when(s.at)}`))) : ['还没有人留邮箱。']));
  $('copy').hidden = !D.subscribers.length;
}
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(D.subscribers.map((s) => s.email).join('\n')); $('copy').textContent = '已复制'; } catch { $('copy').textContent = '没复制成'; } setTimeout(() => { $('copy').textContent = '复制全部'; }, 2000); };
$('q').oninput = () => D && draw();
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => tab(b.dataset.tab); });
enter();
