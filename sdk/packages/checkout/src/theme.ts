/** A few choices; everything else follows from them, with readable contrast. All of it is plain JSON. */
export interface Theme {
  /** Where to start: `plain`, `palm`, `sea`, `rose`, `morph`, `clay` or `night`. */
  preset?: keyof typeof presets;
  /**
   * The ticket, the button and what is chosen. Any CSS colour. What stands on it follows by itself, which takes a colour that
   * can be read: hex, `rgb()`, `hsl()` and the common names everywhere, and in a browser every other one but `var(…)`.
   */
  accent?: string;
  ground?: string;
  /** Behind groups and fields. */
  surface?: string;
  ink?: string;
  /** Corners, in pixels. */
  radius?: number;
  density?: 'compact' | 'regular' | 'roomy';
  /** Any CSS font family. Your page loads it. */
  font?: string;
  motion?: 'full' | 'calm' | 'none';
  /** The notches of the ticket. */
  notch?: boolean;
  /** `sign`: the central bank's symbol where there is one, such as the riyal's. `code`: SAR, or ر.س. in Arabic. */
  currency?: 'sign' | 'code';
}

export const presets = {
  plain: { ground: '#ffffff', surface: '#f3f3f1', ink: '#17181a', accent: '#17181a' },
  palm: { ground: '#ffffff', surface: '#edf3ea', ink: '#12261c', accent: '#14573a' },
  sea: { ground: '#ffffff', surface: '#e6f2f3', ink: '#08262c', accent: '#0b6170' },
  rose: { ground: '#ffffff', surface: '#fbebef', ink: '#33101d', accent: '#a32a52' },
  morph: { ground: '#ffffff', surface: '#f2f2f7', ink: '#1c1c1e', accent: '#1c1c1e' },
  clay: { ground: '#ffffff', surface: '#f4ece5', ink: '#2b1d14', accent: '#9a4b26' },
  night: { ground: '#17151c', surface: '#25222d', ink: '#f4f0ea', accent: '#f0b35a' },
} as const;

/** The measures of the checkout templates, for the pages around them. */
export const morphTokens = {
  colors: { action: '#007AFF', success: '#34C759', required: '#FF9500', surface: '#F2F2F7', primary: '#1C1C1E' },
  radius: [12, 20, 28, 40], spacing: [4, 8, 12, 16], touchTarget: 44, iconStroke: 1.7,
  spring: { type: 'spring', stiffness: 320, damping: 28 }, microDuration: 0.2, morphDuration: 0.45, pressScale: 0.96,
} as const;

type Rgb = [number, number, number];
/** The names of the first CSS. A browser is asked about the others. */
const NAMES: Record<string, string> = { black: '000', silver: 'c0c0c0', gray: '808080', grey: '808080', white: 'fff', maroon: '800000', red: 'f00', purple: '800080', fuchsia: 'f0f', green: '008000', lime: '0f0', olive: '808000', yellow: 'ff0', navy: '000080', blue: '00f', teal: '008080', aqua: '0ff', orange: 'ffa500' };
const seen = new Map<string, Rgb | undefined>();
let brush: CanvasRenderingContext2D | null | undefined;
/** Paints one dot with it, where there is something to paint on. */
function painted(color: string): Rgb | undefined {
  if (typeof document === 'undefined') return undefined;
  brush ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!brush) return undefined;
  brush.fillStyle = '#010203'; brush.fillStyle = color;
  if (brush.fillStyle === '#010203') return undefined;
  brush.fillRect(0, 0, 1, 1);
  return [...brush.getImageData(0, 0, 1, 1).data].slice(0, 3) as Rgb;
}
/** How much of a colour can be seen through is left out: words are measured on it as if it were solid. */
function rgb(color: string): Rgb | undefined {
  const text = color.trim().toLowerCase();
  const full = Object.hasOwn(NAMES, text) ? NAMES[text] : /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (full) return [0, 1, 2].map((at) => parseInt(full.length < 6 ? full[at]!.repeat(2) : full.slice(at * 2, at * 2 + 2), 16)) as Rgb;
  if (seen.has(text)) return seen.get(text);
  const [, name, ...given] = /^(rgb|hsl)a?\(\s*([\d.]+)(%|deg)?[\s,]+([\d.]+)(%)?[\s,]+([\d.]+)(%)?\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(text) ?? [];
  const [a, b, c] = [0, 2, 4].map((at) => Number(given[at])) as Rgb;
  const made: Rgb | undefined = name === 'rgb' ? [0, 2, 4].map((at) => Math.min(255, Number(given[at]) * (given[at + 1] ? 2.55 : 1))) as Rgb
    : name === 'hsl' ? [0, 8, 4].map((n) => { const k = (n + a / 30) % 12; const [s, l] = [b / 100, c / 100]; return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))); }) as Rgb : painted(text);
  seen.set(text, made);
  return made;
}
const told = new Set<string>();
/** Nothing can be measured on a colour that cannot be read, so whoever chose it has to know. */
function readableOrSaid(...colors: string[]): void {
  for (const color of colors) {
    if (rgb(color) || told.has(color)) continue;
    told.add(color);
    console.warn(`bridrail-fintech-checkout: the colour "${color}" cannot be read here, so nobody checks whether the words on it can be. Write it as #rrggbb, or set --fr-on-accent and the other variables yourself`);
  }
}
const toHex = (parts: Rgb) => `#${parts.map((part) => Math.round(part).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a: string, b: string, share: number): string => {
  const [x, y] = [rgb(a), rgb(b)];
  return x && y ? toHex(x.map((part, i) => part * (1 - share) + y[i]! * share) as Rgb) : a;
};
/** WCAG contrast, 1 to 21. Undefined for a colour that cannot be read. */
export function contrast(a: string, b: string): number | undefined {
  const light = (color: string) => {
    const parts = rgb(color)?.map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
    return parts && 0.2126 * parts[0]! + 0.7152 * parts[1]! + 0.0722 * parts[2]!;
  };
  const [x, y] = [light(a), light(b)];
  return x === undefined || y === undefined ? undefined : (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** `color`, moved towards `towards` until it can be read on `on`. */
function readable(color: string, on: string, towards: string, wanted = 4.5): string {
  for (let share = 0; share <= 1; share += 0.05) {
    const candidate = mix(color, towards, share);
    if ((contrast(candidate, on) ?? 21) >= wanted) return candidate;
  }
  return towards;
}

function well(accent: string): string {
  const words = (contrast(accent, '#ffffff') ?? 5) >= (contrast(accent, '#000000') ?? 4) ? '#ffffff' : '#111111';
  const lighter = mix(accent, words, 0.13);
  return (contrast(lighter, words) ?? 5) >= 4.5 ? lighter : mix(accent, words === '#ffffff' ? '#000000' : '#ffffff', 0.16);
}

/** The CSS variables a theme comes down to. Set any of them yourself to override it. */
export function tokens(theme: Theme = {}): Record<`--fr-${string}`, string> {
  const base = presets[theme.preset ?? 'plain'] ?? presets.plain;
  const ground = theme.ground ?? base.ground;
  const dark = (contrast(ground, '#000000') ?? 21) < 7;
  const ends = dark ? '#ffffff' : '#000000';
  const ink = readable(theme.ink ?? base.ink, ground, ends, 7);
  const surface = theme.surface ?? base.surface;
  const accent = theme.accent ?? base.accent;
  readableOrSaid(ground, surface, accent, theme.ink ?? base.ink);
  const space = { compact: 0.82, regular: 1, roomy: 1.2 }[theme.density ?? 'regular'] ?? 1;
  return {
    '--fr-ground': ground, '--fr-surface': surface, '--fr-ink': ink, '--fr-muted': readable(mix(ink, ground, 0.42), surface, ink), '--fr-line': mix(ink, ground, 0.84),
    '--fr-accent': accent, '--fr-on-accent': (contrast(accent, '#ffffff') ?? 5) >= (contrast(accent, '#000000') ?? 4) ? '#ffffff' : '#111111',
    // The letters of mada and Visa turn white on a dark ground, as their owners' rules ask.
    '--fr-mark': dark ? '#ffffff' : 'initial',
    // What is pressed on the accent itself. It moves towards the words only as far as they stay readable.
    '--fr-accent-well': well(accent),
    // For words and rings on the page itself, where a pale accent would vanish.
    '--fr-accent-ink': readable(accent, surface, ends), '--fr-accent-ring': readable(accent, ground, ends, 3),
    '--fr-good': readable(dark ? '#63c08f' : '#1a7a4c', surface, ends), '--fr-bad': readable(dark ? '#ff8d80' : '#b3261e', surface, ends),
    '--fr-radius': `${theme.radius ?? 14}px`, '--fr-space': String(space), '--fr-font': theme.font ?? 'inherit',
    '--fr-motion': { full: '1', calm: '0.6', none: '0' }[theme.motion ?? 'full'] ?? '1', '--fr-notch': theme.notch === false ? '0px' : '9px',
  };
}

/** The same as a style sheet, to keep in your own CSS. */
export function toCss(theme: Theme = {}, selector = ':root'): string {
  return `${selector} {\n${Object.entries(tokens(theme)).map(([name, value]) => `  ${name}: ${value};`).join('\n')}\n}\n`;
}
