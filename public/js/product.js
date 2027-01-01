// product page: the five screens, and whether it is on sale
const modes = [...document.querySelectorAll('.mode')], buttons = [...document.querySelectorAll('[data-mode]')], grounds = [...document.querySelectorAll('[data-bg]')];
const pick = (n) => {
  modes.forEach((m, i) => { m.style.opacity = i === n ? 1 : 0; m.alt = i === n ? m.dataset.alt : ''; });
  grounds.forEach((g) => { g.style.opacity = Number(g.dataset.bg) === n ? 1 : 0; });
  buttons.forEach((b, i) => {
    b.setAttribute('aria-pressed', String(i === n));
    b.style.background = i === n ? '#C4560F' : 'transparent';
    const s = b.querySelector('[data-on]'); s.textContent = i === n ? s.dataset.on : s.dataset.off;
  });
};
buttons.forEach((b, i) => { b.onclick = () => pick(i); });

const en = document.body.dataset.lang === 'en';
const money = (v, c) => new Intl.NumberFormat(en ? 'en' : 'zh-CN', { style: 'currency', currency: c.toUpperCase(), currencyDisplay: 'code' }).format(v / 100);
const show = (p) => {
  const price = document.getElementById('price'), chip = document.getElementById('chip'), can = p.open && !p.soldOut;
  price.textContent = p.open ? (p.soldOut ? price.dataset.sold : money(p.price, p.currency)) : price.dataset.soon;
  chip.textContent = can ? chip.dataset.open : chip.dataset.shut;
  if (!can) document.querySelectorAll('[data-state]').forEach((e) => { e.textContent = e.dataset.state; });
  document.querySelectorAll('[data-buy]').forEach((a) => { a.textContent = can ? a.dataset.open : a.dataset.shut; if (!can) a.href = (en ? '/en' : '/') + '#contact'; });
};
fetch('/api/product').then((r) => (r.ok ? r.json() : { open: false })).catch(() => ({ open: false })).then(show);
