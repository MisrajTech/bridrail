// The colours, corners and font that a project already has: CSS variables, Tailwind's `@theme`, or a Tailwind configuration.
// The files are read as text. Nothing in them is ever run.
import type { Design } from './builder.ts';

export interface Found { name: string; value: string; file: string; used: 'accent' | 'ground' | 'surface' | 'ink' | 'radius' | 'font' }

const ROLES: [Found['used'], RegExp][] = [
  ['accent', /^(?:color-)?(?:primary|brand|accent|main)(?:-(?:color|default|500|600))?$/], ['ground', /^(?:color-)?(?:background|bg|page|paper)(?:-color)?$/], ['surface', /^(?:color-)?(?:card|surface|muted)(?:-color)?$/],
  ['ink', /^(?:color-)?(?:foreground|text|ink|fg)(?:-color)?$/], ['radius', /^(?:border-)?radius(?:-lg|-md)?$/], ['font', /^font(?:-family)?(?:-sans|-body|-base)?$/],
];
const hex = (parts: number[]) => `#${parts.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`;
const numbers = (text: string) => [...text.matchAll(/-?\d*\.?\d+%?/g)].map(([one]) => (one.endsWith('%') ? { value: Number(one.slice(0, -1)), percent: true } : { value: Number(one), percent: false }));

function fromHsl(h: number, s: number, l: number): string {
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return hex([f(0) * 255, f(8) * 255, f(4) * 255]);
}
function fromOklch(l: number, c: number, h: number): string {
  const [a, b] = [c * Math.cos((h * Math.PI) / 180), c * Math.sin((h * Math.PI) / 180)];
  const [x, y, z] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((part) => part ** 3) as [number, number, number];
  const linear = [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z];
  return hex(linear.map((part) => 255 * (part <= 0.0031308 ? 12.92 * part : 1.055 * part ** (1 / 2.4) - 0.055)));
}
/** Any colour that people write into a style sheet, as #rrggbb. Undefined for what is not one. */
export function toHex(raw: string): string | undefined {
  const text = raw.trim().toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?$/.exec(text);
  if (short) return `#${short.slice(1).map((one) => one + one).join('')}`;
  if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/.test(text)) return text.slice(0, 7);
  if (text === 'white') return '#ffffff';
  if (text === 'black') return '#000000';
  const [one, two, three] = numbers(text.replace(/^[a-z]+/, ''));
  if (!one || !two || !three) return undefined;
  if (/^rgba?\(/.test(text)) return hex([one, two, three].map(({ value, percent }) => (percent ? value * 2.55 : value)));
  if (/^oklch\(/.test(text)) return fromOklch(one.percent ? one.value / 100 : one.value, two.value, three.value);
  // shadcn/ui writes "222 47% 11%" without a function around it.
  if (/^hsla?\(/.test(text) || (/^[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%$/.test(text))) return fromHsl(one.value, two.value / 100, three.value / 100);
  return undefined;
}

export function findTokens(files: { path: string; text: string }[]): Found[] {
  const found = new Map<Found['used'], Found>();
  for (const { path, text } of files) {
    // What comes after the first dark block is for dark pages.
    const light = text.replace(/\/\*[\s\S]*?\*\//g, '').split(/\.dark\b|prefers-color-scheme:\s*dark|\[data-theme=["']?dark/)[0]!;
    const all = new Map<string, string>();
    for (const [, name, value] of light.matchAll(/--([\w-]+)\s*:\s*([^;{}]+)[;}]/g)) if (!all.has(name!.toLowerCase())) all.set(name!.toLowerCase(), value!.trim());
    if (/tailwind\.config/.test(path)) for (const [, name, value] of light.matchAll(/["']?([\w-]+)["']?\s*:\s*(?:\{\s*DEFAULT\s*:\s*)?["'`]([^"'`]+)["'`]/g)) if (!all.has(name!.toLowerCase())) all.set(name!.toLowerCase(), value!.trim());
    const follow = (value: string, depth = 0): string => { const [, name] = /^(?:hsl\(|rgb\()?\s*var\(--([\w-]+)[^)]*\)\s*\)?$/.exec(value) ?? []; const next = name ? all.get(name.toLowerCase()) : undefined; return next && depth < 5 ? follow(next, depth + 1) : value; };
    for (const [name, raw] of all) for (const [used, pattern] of ROLES) {
      if (found.has(used) || !pattern.test(name)) continue;
      const value = follow(raw);
      const clean = used === 'radius' ? radius(value) : used === 'font' ? (/^[\w\s,'"-]{2,200}$/.test(value) ? value : undefined) : toHex(value);
      if (clean !== undefined) found.set(used, { name, value: clean, file: path, used });
    }
  }
  return [...found.values()];
}
const radius = (value: string): string | undefined => { const [, count, unit] = /^([\d.]+)(px|rem|em)?$/.exec(value) ?? []; return count ? String(Math.min(40, Math.round(Number(count) * (unit === 'px' || !unit ? 1 : 16)))) : undefined; };
export const toTheme = (found: Found[]): Partial<Design['theme']> => Object.fromEntries(found.map(({ used, value }) => [used, used === 'radius' ? Number(value) : value]));
