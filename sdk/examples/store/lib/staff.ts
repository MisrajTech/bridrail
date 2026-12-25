import { createHash, timingSafeEqual } from 'node:crypto';

/** Without a password set, nobody gets in. */
export function mayEnter(authorization: string | null): boolean {
  const wanted = process.env.STAFF_PASSWORD;
  if (!wanted || !authorization?.startsWith('Basic ')) return false;
  const given = Buffer.from(authorization.slice(6), 'base64').toString().split(':').slice(1).join(':');
  const hash = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(hash(given), hash(wanted));
}
