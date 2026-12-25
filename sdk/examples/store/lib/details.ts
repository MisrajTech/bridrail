import type { Place } from './customers';

const RULES = { firstName: /^.{1,60}$/, lastName: /^.{1,60}$/, email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, phone: /^(?:\+?966|0)5\d{8}$/, line1: /^.{3,120}$/, city: /^.{2,60}$/, postalCode: /^\d{5}$/ };
export type DetailField = keyof typeof RULES;
export const FIELDS = Object.keys(RULES) as DetailField[];

/** Checks what a customer typed, wherever they typed it. */
export function readDetails(typed: Partial<Record<string, unknown>>): { values: Record<DetailField, string>; wrong: DetailField[]; place: Omit<Place, 'id'> } {
  const values = Object.fromEntries(FIELDS.map((name) => [name, String(typed[name] ?? '').trim()])) as Record<DetailField, string>;
  // Arabic keyboards write ٠٥ where the payment companies want 05.
  for (const name of ['phone', 'postalCode'] as const) values[name] = values[name].replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660)).replace(/[\s-]/g, '');
  const { firstName, lastName, email, line1, city, postalCode, phone } = values;
  return { values, wrong: FIELDS.filter((name) => !RULES[name].test(values[name])), place: { customer: { firstName, lastName, email, phone: `+966${phone.slice(-9)}` }, address: { line1, city, postalCode } } };
}
