// after payment: wait for Stripe's word, then print the boarding pass
const $ = (id) => document.getElementById(id);
const en = document.body.dataset.lang === 'en', S = JSON.parse($('done').dataset.s);
const id = new URLSearchParams(location.search).get('s') || '';
const say = (t, p) => { $('d-t').textContent = t; $('d-p').textContent = p; };
let n = 0;
const look = async () => {
  let r = null, d = null;
  try { r = await fetch('/api/receipt?s=' + encodeURIComponent(id)); d = await r.json(); } catch { /* try again below */ }
  if (r && (r.status === 404 || r.status === 400)) return say(S.none, S.nonep);
  if (d && d.cancelled) return say(S.cancel, S.cancelp);
  if (d && d.paid) {
    say(S.t, d.mail ? S.p : S.plain);
    $('p-name').textContent = d.name || ''; if (d.city) $('p-city').textContent = d.city;
    $('p-n').textContent = d.qty; $('p-no').textContent = d.no;
    $('p-total').textContent = new Intl.NumberFormat(en ? 'en' : 'zh-CN', { style: 'currency', currency: d.currency.toUpperCase(), currencyDisplay: 'code' }).format(d.total / 100);
    $('ticket').hidden = false;
    return;
  }
  if (++n < 40) setTimeout(look, n < 10 ? 2000 : 6000);
};
look();
