// Back office login: a code by e-mail to the addresses in ADMIN_EMAIL, then a signed cookie for 7 days.
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { db } from './db.js';
import { admins, codeMail } from './mail.js';

const NAME = '__Host-gal', DAYS = 7;
let secret;
export async function sign(text) {
  secret ||= (await db.one('select value from shop.secret where id = 1')).value;
  return createHmac('sha256', secret).update(text).digest('hex');
}
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const cookie = (v, age) => `${NAME}=${v}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
export const logout = () => cookie('', 0);

// The answer is the same whether or not the address may enter.
export async function sendCode(email, ip) {
  await db.run("delete from shop.codes where at < now() - interval '1 day'");
  const n = await db.one("select count(*) filter (where ip_hash = $1)::int as mine, count(*) filter (where hash is not null)::int as sent from shop.codes where at > now() - interval '1 hour'", ip);
  if (n.mine >= 6 || n.sent >= 20) return { error: 'wait' };
  const id = randomUUID(), code = String(randomInt(1e6)).padStart(6, '0'), ok = admins().includes(email);
  await db.run('insert into shop.codes (id, email, hash, ip_hash) values ($1, $2, $3, $4)', id, email, ok ? await sign(`code ${id} ${code}`) : null, ip);
  if (!ok) console.log(`login: that address is not in ADMIN_EMAIL (${admins().length} there)`);
  if (ok) {
    const bad = await codeMail(email, code);
    if (bad) { console.error('code mail', bad); return { error: 'mail' }; }
  }
  return { id };
}

export async function checkCode(id, code) {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || !/^\d{6}$/.test(code)) return null;
  // counting the try first means many guesses at once still get only five
  const c = await db.one("update shop.codes set tries = tries + 1 where id = $1 and tries < 5 and not used and at > now() - interval '10 minutes' returning email, hash", id);
  if (!c?.hash || !same(c.hash, await sign(`code ${id} ${code}`))) return null;
  if ((await db.run('update shop.codes set used = true where id = $1 and not used', id)) !== 1) return null;
  const body = Buffer.from(JSON.stringify({ e: c.email, x: Date.now() + DAYS * 864e5 })).toString('base64url');
  return cookie(`${body}.${await sign('session ' + body)}`, DAYS * 86400);
}

export async function who(request) {
  const v = (request.headers.get('cookie') || '').split(/;\s*/).find((c) => c.startsWith(NAME + '='))?.slice(NAME.length + 1);
  const [body, mac] = (v || '').split('.');
  if (!body || !mac || !same(mac, await sign('session ' + body))) return null;
  const s = JSON.parse(Buffer.from(body, 'base64url').toString());
  return s.x > Date.now() && admins().includes(s.e) ? s.e : null; // taken off the list = out at once
}
