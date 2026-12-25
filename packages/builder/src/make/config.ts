// A design as the settings that the checkout itself reads: `checkoutRoute({ ...config })`, or the session of a gateway.
import { isColour, paletteOf } from '../colour.ts';
import type { Design } from '../design.ts';
import { runsInProcess } from '../check.ts';

export interface Settings {
  methods?: string[];
  hide?: string[];
  split?: Record<string, number>;
  layout?: Design['methods']['layout'];
  card?: 'here';
  only?: 'payment';
  template?: Design['template'];
  action?: Design['action'];
  theme?: { preset?: string; accent?: string; ground?: string; surface?: string; ink?: string; radius?: number; density?: string; motion?: string; font?: string; currency?: 'code'; notch?: false };
  capture?: 'later';
}
const STANDARD = { preset: 'plain', radius: 14, density: 'regular', motion: 'full', font: 'inherit' };

/** Only what differs from what the checkout does by itself. `dark` gives the theme for a dark page. */
export function themeOf(design: Design, dark = design.look === 'dark'): NonNullable<Settings['theme']> {
  const { theme } = design;
  const out: NonNullable<Settings['theme']> = {};
  for (const name of ['preset', 'radius', 'density', 'motion', 'font'] as const) if (theme[name] !== STANDARD[name]) Object.assign(out, { [name]: theme[name] });
  if (out.font && !/^[\w\s,'"-]{1,200}$/.test(out.font)) delete out.font;
  for (const name of ['accent', 'ground', 'surface', 'ink'] as const) if (isColour(theme[name])) out[name] = theme[name];
  if (dark) Object.assign(out, paletteOf(design, true));
  if (theme.currency === 'code') out.currency = 'code';
  if (!theme.notch) out.notch = false;
  return out;
}

export function settingsOf(design: Design): Settings {
  const { methods, asks, mode, stack } = design;
  const own = runsInProcess(stack.server);
  const theme = themeOf(design);
  return {
    ...(methods.order.length > 0 ? { methods: methods.order } : {}),
    ...(methods.hidden.length > 0 ? { hide: methods.hidden } : {}),
    ...(Object.keys(methods.split).length > 0 ? { split: methods.split } : {}),
    ...(methods.layout === 'rows' ? {} : { layout: methods.layout }),
    ...(methods.card === 'here' && own ? { card: 'here' as const } : {}),
    // The parts of a layout of your own have no place to ask for an address, and neither has a gateway.
    ...((asks.address || asks.delivery) && own && mode === 'template' ? {} : { only: 'payment' as const }),
    ...(mode === 'template' ? { template: design.template } : {}),
    ...(design.action === 'pay' ? {} : { action: design.action }),
    ...(Object.keys(theme).length > 0 ? { theme } : {}),
    ...(design.capture === 'later' ? { capture: 'later' as const } : {}),
  };
}
