// Colours as the checkout reads them: contrast and mixing on hex values, and what each preset starts from.
import type { Design, PresetName } from './design.ts';

type Rgb = [number, number, number];
export interface Palette { ground: string; surface: string; ink: string; accent: string }

/** The same values as `presets` of the checkout. A test compares the two. */
export const PALETTES: Record<PresetName, Palette> = {
  plain: { ground: '#ffffff', surface: '#f3f3f1', ink: '#17181a', accent: '#17181a' },
  palm: { ground: '#ffffff', surface: '#edf3ea', ink: '#12261c', accent: '#14573a' },
  sea: { ground: '#ffffff', surface: '#e6f2f3', ink: '#08262c', accent: '#0b6170' },
  rose: { ground: '#ffffff', surface: '#fbebef', ink: '#33101d', accent: '#a32a52' },
  morph: { ground: '#ffffff', surface: '#f2f2f7', ink: '#1c1c1e', accent: '#1c1c1e' },
  clay: { ground: '#ffffff', surface: '#f4ece5', ink: '#2b1d14', accent: '#9a4b26' },
  night: { ground: '#17151c', surface: '#25222d', ink: '#f4f0ea', accent: '#f0b35a' },
};

export const isColour = (text: unknown): text is string => typeof text === 'string' && /^#[0-9a-f]{6}$/i.test(text);
const rgb = (colour: string): Rgb => [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as Rgb;

/** `share` of `b` in `a`. */
export const mix = (a: string, b: string, share: number): string =>
  `#${rgb(a).map((part, at) => Math.round(part * (1 - share) + rgb(b)[at]! * share).toString(16).padStart(2, '0')).join('')}`;

/** WCAG contrast, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const light = (colour: string) => {
    const [r, g, blue] = rgb(colour).map((part) => { const c = part / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * blue;
  };
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** `colour`, moved towards black or white until it can be read on `on`. */
export function readable(colour: string, on: string, wanted = 4.5): string {
  const end = contrast(on, '#ffffff') > contrast(on, '#000000') ? '#ffffff' : '#000000';
  for (let share = 0; share < 1; share += 0.05) if (contrast(mix(colour, end, share), on) >= wanted) return mix(colour, end, share);
  return end;
}

/** The four colours a design comes down to, for a light and for a dark page. */
export function paletteOf({ theme }: Design, dark = false): Palette {
  const base = PALETTES[theme.preset] ?? PALETTES.plain;
  const own = { ...base, ...Object.fromEntries((['ground', 'surface', 'ink', 'accent'] as const).filter((name) => isColour(theme[name])).map((name) => [name, theme[name]!])) };
  if (!dark || contrast(own.ground, '#ffffff') > contrast(own.ground, '#000000')) return own;
  const ground = mix(own.ink, '#0b0b0e', 0.7);
  const ink = '#f4f3f1';
  // A black or grey accent becomes the light ink; a colour stays itself, only as much lighter as it has to be.
  const [least, most] = [Math.min(...rgb(own.accent)), Math.max(...rgb(own.accent))];
  return { ground, surface: mix(ground, '#ffffff', 0.08), ink, accent: most - least < 24 ? ink : readable(own.accent, ground, 3) };
}
