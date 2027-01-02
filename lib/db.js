// Postgres on Supabase, through the transaction pooler (so: no prepared statements).
import postgres from 'postgres';

let sql;
function client() {
  if (sql) return sql;
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!raw) throw new Error('DATABASE_URL is not set');
  const url = new URL(raw);
  url.search = ''; // extras such as ?supa=… are not for the server
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  // max_pipeline: the pooler hangs when a second query is sent before the first has answered
  sql = postgres(url.toString(), { prepare: false, max: 3, max_pipeline: 1, idle_timeout: 20, connect_timeout: 10, ssl: local ? false : 'require', onnotice: () => {} });
  return sql;
}
// For the private log only: what looks wrong about the address, never the address or the password itself.
export function lookAtAddress() {
  const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL || '', out = [];
  let u; try { u = new URL(raw); } catch { return ['not an address']; }
  const p = decodeURIComponent(u.password);
  if (raw !== raw.trim()) out.push('spaces or a line break around it');
  if (/[[\]]/.test(p)) out.push('square brackets left in the password');
  if (/YOUR|PASSWORD/i.test(p)) out.push('the placeholder is still there');
  if (/\s/.test(p)) out.push('a space inside the password');
  if (!p) out.push('no password');
  if (/[^A-Za-z0-9]/.test(p)) out.push('symbols in the password');
  out.push(`password length ${p.length}`, `user ${/^postgres\.[a-z]{20}$/.test(u.username) ? 'looks right' : 'looks wrong'}`, `project ${u.username.slice(9, 13)}…`, `host ${u.hostname}:${u.port}`);
  return out;
}
const on = (c) => ({
  all: async (text, ...args) => [...(await c.unsafe(text, args))],
  one: async (text, ...args) => (await c.unsafe(text, args))[0] || null,
  run: async (text, ...args) => (await c.unsafe(text, args)).count, // rows changed
});
export const db = {
  all: (...a) => on(client()).all(...a), one: (...a) => on(client()).one(...a), run: (...a) => on(client()).run(...a),
  tx: (work) => client().begin((c) => work(on(c))), // all or nothing
};
