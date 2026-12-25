// What there is to choose from. The studio, the lab and the documentation are drawn from this list.
export type TemplateId = 'fusion-air' | 'bento-pro' | 'wallet-stack' | 'fusion-pills' | 'control-center' | 'glass-fusion' | 'fusion-one' | 'adaptive';
export interface TemplateEntry {
  id: TemplateId;
  category: 'checkout';
  name: string;
  /** The element, and the React component from `bridrail-fintech-checkout/react`. */
  tag: `fr-${TemplateId}`;
  react: string;
  about: string;
  /** What it suits best. */
  when: string;
  /** Starts as one small button. */
  compact?: true;
}
const entry = (id: TemplateId, name: string, about: string, when: string, compact?: true): TemplateEntry => ({ id, category: 'checkout', name, tag: `fr-${id}`, react: name.replace(/\s/g, ''), about, when, ...(compact ? { compact } : {}) });
export const templates: readonly TemplateEntry[] = [
  entry('fusion-air', 'Fusion Air', 'Three light tiles side by side. The one you touch opens across the full width.', 'A calm default for any shop.'),
  entry('bento-pro', 'Bento Pro', 'A wide address tile above delivery and payment, each in its own tint.', 'Orders where the address matters most.'),
  entry('wallet-stack', 'Wallet Stack', 'Full-width coloured cards, stacked like a wallet. The open one grows.', 'Phones, and customers who read from top to bottom.'),
  entry('fusion-pills', 'Fusion Pills', 'Each choice is a small capsule that opens in place.', 'Little room, and customers who come back.'),
  entry('control-center', 'Control Center', 'Dark controls with round, coloured icons, and payment across the full width.', 'Dark shops, and apps.'),
  entry('glass-fusion', 'Glass Fusion', 'Translucent tiles that let the background through.', 'Pages with a photo or a colour field behind them.'),
  entry('fusion-one', 'Fusion One', 'One button that opens into capsules, and closes again once it is paid.', 'A product page or a bar at the foot of the screen.', true),
  entry('adaptive', 'Adaptive', 'Starts as one button. Opens into capsules when everything is known, and into tiles when something is missing or being changed.', 'Shops with both new and returning customers.', true),
];
