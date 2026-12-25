// The environment: names, what they are for, and which of them are secret. Never a value that opens anything.
import type { Design, Made, MadeFile } from '../design.ts';
import { findProvider, takers } from '../ways.ts';
import { file } from './kit.ts';

export type Variable = Made['env'][number] & { /** A value that is no secret and makes the example run. */ example?: string; optional?: boolean };

export function providerVariables(design: Design): Variable[] {
  return takers(design).flatMap((provider) => provider.credentials.map(({ name, about, required, secret, values }) => ({
    name, secret, optional: !required, about: { en: `${provider.name}: ${about}${values ? ` (${values.join(', ')})` : ''}`, ar: `${provider.name}${required ? '' : '، اختياري'}: ${about}${values ? ` (${values.join('، ')})` : ''}` },
  })));
}
export const providerIds = ({ providers }: Design): string => [...new Set(providers)].filter((id) => findProvider(id) && !findProvider(id)!.planned).join(',');

export const common = (design: Design): Variable[] => [
  { name: 'PAYMENT_PROVIDER', secret: false, example: providerIds(design), about: { en: 'The payment providers, in order of preference. “mock” works offline.', ar: 'مزوّدو الدفع بترتيب التفضيل. القيمة “mock” تعمل دون اتصال.' } },
  { name: 'PAYMENT_ENVIRONMENT', secret: false, example: 'sandbox', about: { en: 'sandbox until you go live, then production.', ar: 'القيمة sandbox حتى الإطلاق، ثم production.' } },
];

/** `.env.example`. A secret has a name and no value. */
export function envFile(path: string, variables: Variable[], lang: 'ar' | 'en'): MadeFile {
  const lines = variables.map(({ name, about, example = '', optional }) => `# ${about[lang] ?? about.en}\n${optional && !example ? '# ' : ''}${name}=${example}`);
  const head = lang === 'ar' ? '# انسخ هذا الملف باسم .env واملأ المفاتيح. لا ترفع .env إلى Git ولا تضع مفتاحًا في محادثة.' : '# Copy this file to .env and fill in the keys. Never commit .env, and never paste a key into a chat.';
  return file(path, `${head}\n\n${lines.join('\n\n')}\n`, 'The names of the settings, without any key.', 'أسماء الإعدادات من دون أي مفتاح.');
}
export const made = (variables: Variable[]): Made['env'] => variables.map(({ name, about, secret }) => ({ name, about, secret }));
