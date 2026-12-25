'use client';
import { createElement, useEffect, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { priceText, signSize } from './currency.ts';
import { createCheckout, type CheckoutClient, type CheckoutClientOptions, type CheckoutState } from './headless.ts';
import type { CardState } from './card.ts';
import type { Messages } from './messages.ts';
import type { Layout } from './shared.ts';
import type { TemplateId } from './catalog.ts';
import { icons, type IconName } from './icons.ts';
import type { Placement } from './panel.ts';
import type { Theme } from './theme.ts';
import type { TemplateMessages } from './words.ts';

/** The headless checkout in React: `{ state, select, pay, check, load }`. Draw it however you like. */
export function useCheckout(options: CheckoutClientOptions): CheckoutClient & { state: CheckoutState } {
  // Another order is another checkout. The first one would go on showing, and paying, what the page has left.
  const key = `${options.endpoint ?? ''} ${options.order}`;
  const held = useRef<{ key: string; client: CheckoutClient }>(undefined);
  if (held.current?.key !== key) held.current = { key, client: createCheckout(options) };
  const { client } = held.current;
  const state = useSyncExternalStore(client.subscribe, () => client.state, () => client.state);
  useEffect(() => { void client.load(); }, [client]);
  return { ...client, state };
}

export interface CheckoutProps {
  order: string;
  endpoint?: string;
  locale?: string;
  layout?: Layout;
  /** Templates only: `auto` follows the device. */
  mode?: 'light' | 'dark' | 'auto';
  /** Templates only: without the backdrop. */
  bare?: boolean;
  /** `Template` only. By default the shop's configuration decides. */
  variant?: TemplateId;
  returned?: boolean;
  /** Shows the marks of the card networks in place of their names. They are loaded once, for every checkout of the page. */
  logos?: boolean;
  theme?: Theme;
  messages?: Partial<Messages & TemplateMessages>;
  onPhase?: (phase: CheckoutState['phase']) => void;
  /** What the provider's card form reports, where it is in the page: networks, finished fields, readiness. Never a digit. */
  onCard?: (card: CardState) => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}
const part = (tag: string, load: () => Promise<unknown> = () => import('./index.ts')) => function Part({ theme, messages, onPhase, onCard, returned, bare, logos, children, className, ...rest }: CheckoutProps) {
  const ref = useRef<HTMLElement & { theme?: Theme | undefined; messages?: Partial<Messages> }>(null);
  useEffect(() => { void load(); }, []);
  useEffect(() => { if (logos) void import('./logos.ts'); }, [logos]);
  useEffect(() => { const node = ref.current; if (node && theme) node.theme = theme; if (node && messages) node.messages = messages; }, [theme, messages]);
  useEffect(() => {
    const node = ref.current;
    if (!node || !onPhase) return undefined;
    const tell = (event: Event) => onPhase((event as CustomEvent<{ phase: CheckoutState['phase'] }>).detail.phase);
    node.addEventListener('phase', tell);
    return () => node.removeEventListener('phase', tell);
  }, [onPhase]);
  useEffect(() => {
    const node = ref.current;
    if (!node || !onCard) return undefined;
    const tell = (event: Event) => onCard((event as CustomEvent<CardState>).detail);
    node.addEventListener('card', tell);
    return () => node.removeEventListener('card', tell);
  }, [onCard]);
  return createElement(tag, { ref, ...rest, ...(className ? { class: className } : {}), ...(returned ? { returned: '' } : {}), ...(bare ? { bare: '' } : {}) }, children);
};
/**
 * Any price on your pages, with the currency's own sign. Plain markup, also on the server: no script draws it, and it
 * takes the size, weight and colour of the text around it.
 */
export function Price({ amount, currency = 'SAR', locale, sign = true, className }: { amount: number; currency?: string; locale?: string; sign?: boolean; className?: string }) {
  const { label, sign: outline, code, minus, major, minor } = priceText(amount, currency, locale, sign);
  const digits = createElement('bdi', { dir: 'ltr', key: 'digits' }, minus + major + minor);
  const attributes = { role: 'img', 'aria-label': label, lang: locale?.toLowerCase().startsWith('ar') ? 'ar' : 'en', ...(className ? { className } : {}) };
  if (!outline) return createElement('span', attributes, ...(locale?.startsWith('ar') ? [digits, '\u00a0', code] : [code, '\u00a0', digits]));
  // Many style resets turn every svg into a block or give it a width. The attributes say the same where styles are refused.
  const size = signSize(outline);
  return createElement('span', { ...attributes, dir: 'ltr' }, createElement('svg', { ...size, key: 'sign', fill: 'currentColor', 'aria-hidden': true, style: { display: 'inline', width: size.width, height: size.height, maxWidth: 'none', verticalAlign: 'baseline', background: 'none', borderRadius: 0 } }, createElement('path', { d: outline.path })), '\u00a0', digits);
}
export const Checkout = part('fr-checkout');
export const Amount = part('fr-amount');
export const Lines = part('fr-lines');
export const Methods = part('fr-methods');
export const Pay = part('fr-pay');
export const Status = part('fr-status');
/** The whole checkout in one pill that changes shape. */
export const Island = part('fr-island', () => import('./island.ts'));

// The eight templates. Each is a component of its own; `Template` takes the one that `variant` or the shop's settings name.
const template = (tag: string) => part(tag, () => import('./templates.ts'));
export const Template = template('fr-template');
export const FusionAir = template('fr-fusion-air');
export const BentoPro = template('fr-bento-pro');
export const WalletStack = template('fr-wallet-stack');
export const FusionPills = template('fr-fusion-pills');
export const ControlCenter = template('fr-control-center');
export const GlassFusion = template('fr-glass-fusion');
export const FusionOne = template('fr-fusion-one');
export const Adaptive = template('fr-adaptive');
export { templates, type TemplateEntry, type TemplateId } from './catalog.ts';
/** One of the templates' icons, in the colour of the text. */
export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return createElement('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, createElement('path', { d: icons[name] }));
}

/** Where a checkout sits: in the page, floating, in a sheet from below, or at the side. Put any of the components inside. */
export function Panel({ placement = 'auto', open, onClose, label, className, children }: { placement?: Placement; open?: boolean; onClose?: () => void; label?: string; className?: string; children?: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { void import('./panel.ts'); }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node || !onClose) return undefined;
    node.addEventListener('close', onClose);
    return () => node.removeEventListener('close', onClose);
  }, [onClose]);
  return createElement('fr-panel', { ref, placement, ...(open ? { open: '' } : {}), ...(label ? { label } : {}), ...(className ? { class: className } : {}) }, children);
}
