import type { SearchIndex } from './search.ts';

export const SITE = 'https://rails.brdgpay.com';

export type Lang = 'en' | 'ar';
export type Status = 'Available' | 'Experimental' | 'Planned';
export type Section = 'docs' | 'guides';

export interface Page {
  section: Section;
  slug: string;
  lang: Lang;
  title: string;
  description: string;
  status: string;
  updated: string;
  /** Files in the SDK that the page rests on. */
  sources: string[];
  /** Markdown, without the site's own components. */
  body: string;
}

export interface Credential {
  name: string;
  variable: string;
  description: string;
  required: boolean;
  secret: boolean;
  values?: string[];
}

export interface Provider {
  id: string;
  name: string;
  status: Status;
  countries: string[];
  currencies: string[];
  paymentMethods: string[];
  operations: string[];
  checkout?: string;
  authorize?: boolean;
  needsCapture?: boolean;
  partialCapture?: boolean;
  partialRefund?: boolean;
  saveCard?: boolean;
  idempotent?: string[];
  webhook?: { verification: string; registration: string };
  requires: string[];
  credentials: Credential[];
  limitations: string[];
  documentation?: string;
  sandbox?: { available: boolean | null; access: string };
}

export interface ErrorInfo {
  code: string;
  httpStatus: number;
  outcome: 'unknown' | 'not_processed';
  retryable: boolean;
  nextStep: string;
}

export interface Release {
  version: string;
  note: string;
  released: boolean;
  body: string;
}

export interface Data {
  sdkVersion: string;
  builtAt: string;
  pages: Page[];
  skipped: string[];
  index: Record<Lang, SearchIndex>;
  providers: Provider[];
  errors: ErrorInfo[];
  releases: Release[];
  schemas: { operations: unknown; policy: unknown; openapi: unknown };
}

/** Where a page is, or will be, on the site. */
export const pageUrl = ({ lang, section, slug }: Pick<Page, 'lang' | 'section' | 'slug'>): string => `${SITE}/${lang}/${section}/${slug}`;
export const docsUrl = (slug: string, lang: Lang = 'en'): string => pageUrl({ lang, section: 'docs', slug });
export const providerUrl = (id?: string, lang: Lang = 'en'): string => `${SITE}/${lang}/providers${id ? `/${id}` : ''}`;
