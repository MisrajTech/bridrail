import 'server-only';
import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { table } from './file';

// Who somebody is, as far as this small shop knows: a random number in a cookie that no script can read. A shop with
// accounts uses the account instead.
export interface Place { id: string; customer: { firstName: string; lastName: string; email: string; phone: string }; address: { line1: string; city: string; postalCode: string } }
const customers = table<{ places: Place[] }>('customers');
const COOKIE = 'customer';

export async function whoIsThis(): Promise<string> {
  const jar = await cookies();
  const known = jar.get(COOKIE)?.value;
  if (known && /^[0-9a-f]{32}$/.test(known)) return known;
  const id = randomBytes(16).toString('hex');
  jar.set(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure: process.env.PUBLIC_URL?.startsWith('https') ?? false, path: '/', maxAge: 60 * 60 * 24 * 365 });
  return id;
}
/** The same, from the request that the checkout passes on. */
export const customerOf = (request?: Request) => new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{32})(?:;|$)`).exec(request?.headers.get('cookie') ?? '')?.[1];
export const placesOf = async (id: string) => (await customers.find(id))?.places ?? [];
export const keepPlace = (id: string, place: Omit<Place, 'id'>) => customers.change((all) => {
  const { places } = all[id] ??= { places: [] };
  const same = places.find(({ address, customer }) => JSON.stringify([address, customer]) === JSON.stringify([place.address, place.customer]));
  if (same) return same;
  const made = { id: `p${places.length + 1}`, ...place };
  places.push(made);
  return made;
});
