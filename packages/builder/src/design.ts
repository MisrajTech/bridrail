// The design of a checkout, as plain JSON. The visual studio writes it, the MCP tools write it, a person can write it.
// It never holds a key, a secret, a customer or a card: only choices. Safe to commit, to share as a link, to paste into a chat.
// This file is the contract between the studio, the code generator and the MCP server. No dependency, runs anywhere.

export const FRONTS = ['next', 'react', 'vue', 'nuxt', 'svelte', 'angular', 'html'] as const;
export const SERVERS = ['next', 'express', 'fastify', 'nest', 'hono', 'node', 'laravel', 'django', 'fastapi', 'go', 'rails', 'spring'] as const;
export const TEMPLATES = ['fusion-air', 'bento-pro', 'wallet-stack', 'fusion-pills', 'control-center', 'glass-fusion', 'fusion-one', 'adaptive'] as const;
export const PRESETS = ['plain', 'palm', 'sea', 'rose', 'morph', 'clay', 'night'] as const;
export const BLOCKS = ['heading', 'text', 'image', 'amount', 'lines', 'methods', 'pay', 'status', 'trust', 'divider', 'spacer', 'button', 'html'] as const;
export type Front = (typeof FRONTS)[number];
export type Server = (typeof SERVERS)[number];
export type TemplateName = (typeof TEMPLATES)[number];
export type PresetName = (typeof PRESETS)[number];
export type BlockType = (typeof BLOCKS)[number];
export type Lang = 'ar' | 'en';
export type Words = Partial<Record<Lang, string>>;

/** One piece of a layout of your own. `amount`, `lines`, `methods`, `pay` and `status` are parts of the checkout and share its state. */
export interface Block {
  id: string;
  type: BlockType;
  /** Column in a two-column layout: 0 is where reading starts. */
  column?: 0 | 1;
  hidden?: boolean;
  /** heading, text, trust, button */
  words?: Words;
  /** image: address and description. button: address */
  src?: string;
  alt?: Words;
  /** heading 1 to 3, spacer in steps of 8 px */
  size?: number;
  align?: 'start' | 'center' | 'end';
  /** pixels, on this block only */
  padding?: number;
  radius?: number;
  /** #rrggbb */
  ground?: string;
  ink?: string;
}

export interface Design {
  version: 1;
  name: string;
  stack: { front: Front; server: Server; typescript: boolean };
  market: { country: string; currency: string; languages: Lang[]; first: Lang };
  /** The first is asked first. Ids from the registry of bridrail-fintech. */
  providers: string[];
  failover: boolean;
  /** `template`: one of the eight finished checkouts. `blocks`: your own layout, below. */
  mode: 'template' | 'blocks';
  template: TemplateName;
  look: 'light' | 'dark' | 'auto';
  placement: 'page' | 'sheet' | 'side' | 'floating';
  layout: { columns: 1 | 2; width: number; gap: number; padding: number; blocks: Block[] };
  methods: { layout: 'rows' | 'tiles' | 'wallet'; order: string[]; hidden: string[]; split: Record<string, number>; card: 'page' | 'here'; logos: boolean };
  theme: { preset: PresetName; accent?: string; ground?: string; surface?: string; ink?: string; radius: number; density: 'compact' | 'regular' | 'roomy'; motion: 'full' | 'calm' | 'none'; font: string; currency: 'sign' | 'code'; notch: boolean };
  action: 'pay' | 'order' | 'book' | 'donate' | 'top_up' | 'reserve';
  asks: { address: boolean; delivery: boolean };
  capture: 'now' | 'later';
  /** Sentences of your own, by key of the checkout's messages. */
  messages: Partial<Record<Lang, Record<string, string>>>;
  /** Pages for the people who run the shop. `columns` are fields of an order; see DATA_COLUMNS. */
  data: { views: { id: string; kind: 'table' | 'cards' | 'chart' | 'timeline'; title: Words; columns: string[]; filter?: 'all' | 'open' | 'paid' | 'failed' | 'unresolved' | 'refunded'; /** Only orders placed since then. All of them when left out. */ period?: 'today' | 'week' | 'month' }[] };
}
export const DATA_COLUMNS = ['reference', 'status', 'amount', 'currency', 'method', 'provider', 'createdAt', 'paidAt', 'refunded', 'attempts'] as const;

export const blocks = (): Block[] => [
  { id: 'b1', type: 'heading', column: 0, size: 2, words: { en: 'Your order', ar: 'طلبك' } },
  { id: 'b2', type: 'amount', column: 0 }, { id: 'b3', type: 'lines', column: 0 }, { id: 'b4', type: 'methods', column: 1 }, { id: 'b5', type: 'pay', column: 1 }, { id: 'b6', type: 'status', column: 1 },
  { id: 'b7', type: 'trust', column: 1, words: { en: 'You pay on the payment provider’s own page.', ar: 'تدفع في صفحة مزوّد الدفع نفسه.' } },
];
export const start = (): Design => ({
  version: 1, name: 'my-checkout', stack: { front: 'next', server: 'next', typescript: true }, market: { country: 'SA', currency: 'SAR', languages: ['ar', 'en'], first: 'ar' },
  providers: ['moyasar'], failover: true, mode: 'template', template: 'bento-pro', look: 'light', placement: 'page', layout: { columns: 1, width: 440, gap: 16, padding: 20, blocks: blocks() },
  methods: { layout: 'rows', order: [], hidden: [], split: {}, card: 'page', logos: false },
  theme: { preset: 'plain', radius: 14, density: 'regular', motion: 'full', font: 'inherit', currency: 'sign', notch: true },
  action: 'pay', asks: { address: false, delivery: false }, capture: 'now', messages: {}, data: { views: [] },
});

export interface Issue { path: string; level: 'error' | 'warning'; en: string; ar: string }
export interface MadeFile { path: string; language: string; content: string; /** What it is for, in one line. */ about: Words }
export interface Made { files: MadeFile[]; /** Commands to run, in order. */ install: string[]; /** Names of environment variables, never values. */ env: { name: string; about: Words; secret: boolean }[]; /** What a person still has to do. */ next: Words[] }
