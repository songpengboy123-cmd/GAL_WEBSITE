// order page: pick a number, then Stripe takes over
const $ = (id) => document.getElementById(id);
const en = document.body.dataset.lang === 'en', S = JSON.parse($('order').dataset.s);
let p = null, qty = 1;
const money = (v) => new Intl.NumberFormat(en ? 'en' : 'zh-CN', { style: 'currency', currency: p.currency.toUpperCase(), currencyDisplay: 'code' }).format(v / 100);
const draw = () => {
  $('qty').textContent = $('p-n').textContent = qty;
  $('less').disabled = qty <= 1; $('more').disabled = qty >= p.max;
  $('l-price').textContent = money(p.price); $('l-ship').textContent = p.shipping ? money(p.shipping) : S.free;
  $('l-total').textContent = $('p-total').textContent = money(p.price * qty + p.shipping);
};
const shut = (text) => { $('closed-t').textContent = text; $('closed').hidden = false; $('form').hidden = true; };
const load = async () => {
  try { p = await (await fetch('/api/product')).json(); } catch { $('closed-t').textContent = S.net; $('closed').hidden = false; $('closed').querySelector('a').hidden = true; return; }
  if (!p.open) return shut(S.closed);
  if (p.soldOut) return shut(S.soldout);
  qty = Math.min(qty, p.max);
  const names = new Intl.DisplayNames([en ? 'en' : 'zh-CN'], { type: 'region' });
  $('to').textContent = S.to + p.countries.map((c) => names.of(c)).join(en ? ', ' : '、');
  $('form').hidden = false; draw();
};
$('less').onclick = () => { if (qty > 1) { qty--; draw(); } };
$('more').onclick = () => { if (qty < p.max) { qty++; draw(); } };
const idle = () => { $('pay').disabled = false; $('pay').textContent = S.pay; };
$('pay').onclick = async () => {
  $('pay').disabled = true; $('pay').textContent = S.load; $('msg').textContent = '';
  try {
    const r = await fetch('/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qty, lang: en ? 'en' : 'zh' }) });
    const d = await r.json();
    if (r.ok) { location.href = d.url; return; }
    if (d.error === 'soldout' || d.error === 'closed') await load();
    else $('msg').textContent = d.error === 'wait' ? S.wait : S.fail;
  } catch { $('msg').textContent = S.fail; }
  idle();
};
addEventListener('pageshow', (e) => { if (e.persisted) { idle(); load(); } }); // came back from the payment page
load();
