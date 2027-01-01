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
const on = (c) => ({
  all: async (text, ...args) => [...(await c.unsafe(text, args))],
  one: async (text, ...args) => (await c.unsafe(text, args))[0] || null,
  run: async (text, ...args) => (await c.unsafe(text, args)).count, // rows changed
});
export const db = {
  all: (...a) => on(client()).all(...a), one: (...a) => on(client()).one(...a), run: (...a) => on(client()).run(...a),
  tx: (work) => client().begin((c) => work(on(c))), // all or nothing
};
