// Stripe: plain HTTPS calls, no library.
import { createHmac, timingSafeEqual } from 'node:crypto';

const VERSION = '2026-12-16.endive';

function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export async function stripe(method, path, params, idempotencyKey) {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  const headers = { Authorization: `Bearer ${key}`, 'Stripe-Version': VERSION };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const res = await fetch((process.env.STRIPE_BASE || 'https://api.stripe.com') + '/v1/' + path, {
    method, headers, signal: AbortSignal.timeout(15000), body: params ? form(params) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Stripe ${res.status}: ${data.error?.message || 'unknown error'}`);
  return data;
}

// Returns the event only if Stripe really signed it within the last five minutes.
export function verifyWebhook(body, header, now = Date.now()) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !header) return null;
  const parts = header.split(',').map((p) => p.trim().split('='));
  const t = parts.find((p) => p[0] === 't')?.[1];
  if (!t || !(Math.abs(now / 1000 - Number(t)) <= 300)) return null;
  const want = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  const ok = parts.some(([k, v]) => {
    const got = Buffer.from(k === 'v1' ? v || '' : '', 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  });
  return ok ? JSON.parse(body) : null;
}
