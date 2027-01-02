import { ADMIN_HOST } from './hosts.js';

// E-mail through Resend. Without a key nothing is sent, and the order's record says so.
export const orderNo = (n) => 'FB43-' + String(n).padStart(4, '0');
export const admins = () => (process.env.ADMIN_EMAIL || '').toLowerCase().match(/[^\s<>,，;；"'“”=]+@[^\s<>,，;；"'“”]+/g) || []; // forgives quotes and “Name <a@b.c>”
export const canMail = () => !!(process.env.RESEND_API_KEY && process.env.MAIL_FROM);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (o) => `${o.currency.toUpperCase()} ${(o.total / 100).toFixed(2)}`;

const api = (path, body, key) => fetch((process.env.RESEND_BASE || 'https://api.resend.com') + path, {
  method: 'POST', signal: AbortSignal.timeout(8000),
  headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
  body: JSON.stringify(body),
});
// '' when sent, otherwise the reason
async function send(to, subject, text, html, key) {
  if (!canMail()) return '还没设置发信';
  try { const r = await api('/emails', { from: process.env.MAIL_FROM, to, subject, text, html }, key); const d = await r.json().catch(() => ({})); console.log('mail', r.status, r.ok ? d.id : d.message); return r.ok ? '' : `Resend 回了 ${r.status}`; } catch { return '连不上 Resend'; }
}

// the boarding pass, as a table because mail programs need one
const pass = (bar, intro, rows, lang) => `<!doctype html><html lang="${lang}"><body style="margin:0;background:#E9EAEB;color:#14161C;font-family:Inter,'PingFang SC','Microsoft YaHei',Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#FFFFFF;border-radius:10px">
<tr><td style="background:#E8871E;border-radius:10px 10px 0 0;padding:16px 28px;font-size:20px;font-weight:700">${esc(bar)}</td></tr>
<tr><td style="padding:28px 28px 8px;font-size:17px;line-height:1.7">${esc(intro)}</td></tr>
${rows.map(([k, v]) => `<tr><td style="padding:10px 28px"><div style="font-size:14px;color:#4A4E55">${esc(k)}</div><div style="font-size:22px;font-weight:700">${esc(v)}</div></td></tr>`).join('\n')}
<tr><td style="padding:24px 28px 28px;font-size:15px;color:#4A4E55">Genius Aviation Labs</td></tr>
</table></td></tr></table></body></html>`;

export async function orderMail(kind, o) {
  const en = o.lang === 'en', no = orderNo(o.no), name = o.name || '';
  const [subject, bar, intro, rows] = kind === 'paid'
    ? en ? [`Order ${no} is paid`, 'Boarding pass', 'We have your payment. We will send the tracking number to this address when it ships.', [['Passenger', name], ['Order', no], ['FlightBoard FB-43', `${o.qty}`], ['Paid', money(o)]]]
         : [`订单 ${no} 已付款`, '登机牌', '收到你的付款了。发货后，快递单号会寄到这个邮箱。', [['旅客', name], ['订单号', no], ['FlightBoard FB-43', `${o.qty} 台`], ['已付', money(o)]]]
    : en ? [`Order ${no} has shipped`, 'Departed', 'Your FlightBoard is on its way.', [['Order', no], ['Carrier', o.carrier], ['Tracking number', o.tracking]]]
         : [`订单 ${no} 已发货`, '已起飞', '你的 FlightBoard 出发了。', [['订单号', no], ['快递', o.carrier], ['单号', o.tracking]]];
  const what = kind === 'paid' ? '付款' : '发货';
  if (!o.email) return `${what}邮件没发：没有邮箱`;
  const bad = await send([o.email], subject, `${intro}\n\n${rows.map((r) => r.join(': ')).join('\n')}\n\nGenius Aviation Labs`, pass(bar, intro, rows, en ? 'en' : 'zh-CN'), `${kind}-${o.session_id}`);
  return bad ? `${what}邮件没发出去：${bad}` : `已发${what}邮件`;
}
export const tellOwner = (o) => admins().length && send(admins(), `${o.live ? '' : '【测试】'}新订单 ${orderNo(o.no)}，${o.qty} 台`, `${orderNo(o.no)}，${o.qty} 台，${money(o)}。\n去发货：https://${ADMIN_HOST}/admin`, undefined, `owner-${o.session_id}`);
export const codeMail = (to, code) => send([to], `后台验证码 ${code}`, `验证码 ${code}，10 分钟内有效。\n不是你本人在登录，就不用管这封信。`);

// keep the list in Resend too, so a newsletter sent from there carries its own unsubscribe link
export async function addContact(email) {
  if (!process.env.RESEND_API_KEY) return;
  try { const r = await api('/contacts', { email, unsubscribed: false }); if (!r.ok) console.error('contact', r.status); } catch (e) { console.error('contact', e.message); }
}
