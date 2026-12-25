import { createHmac, timingSafeEqual } from 'node:crypto';

/** The event the gateway sent, or undefined when it is not genuine. `body` is the raw bytes, exactly as they arrived. */
export function verify(body, signature, secret, now = Date.now()) {
  if (!secret || secret.length < 16) throw new Error('The webhook secret must have at least 16 characters');
  const [, t, v1] = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature ?? '') ?? [];
  if (!v1 || Math.abs(now / 1000 - Number(t)) > 300) return undefined;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(v1, 'hex')) ? JSON.parse(Buffer.from(body).toString('utf8')) : undefined;
}
