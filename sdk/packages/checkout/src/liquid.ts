// The movement of the island, without a library: springs that keep their speed when they are sent elsewhere halfway,
// and the neck between two drops of the same liquid. The neck is drawn as an outline, not with a blur filter: it stays
// sharp, costs little, and looks the same in every browser.

export interface Spring { x: number; v: number; to: number; pull: number; brake: number }
export const spring = (x: number, pull: number, brake: number): Spring => ({ x, v: 0, to: x, pull, brake });
/** Moves it on by `ms`. True once it has arrived. */
export function step(s: Spring, ms: number, near: number): boolean {
  // Small equal steps, so that a slow screen sees the same movement as a fast one.
  for (let left = Math.min(ms, 64); left > 0; left -= 4) {
    const dt = Math.min(left, 4) / 1000;
    s.v += (-s.pull * (s.x - s.to) - s.brake * s.v) * dt;
    s.x += s.v * dt;
  }
  if (Math.abs(s.x - s.to) > near || Math.abs(s.v) > near * 20) return false;
  s.x = s.to; s.v = 0;
  return true;
}

const n = (value: number) => Math.round(value * 100) / 100;
/**
 * The neck between a circle at x1 and a smaller one at x2, both at the height y. It thins until it snaps at `reach`.
 * `wall`, 0 to 1: how far the first circle is only the corner of something tall, with a straight side below it.
 */
export function neck(x1: number, r1: number, x2: number, r2: number, y: number, reach: number, wall = 0): string {
  const d = Math.abs(x2 - x1);
  if (d <= r1 - r2 || d >= reach) return '';
  const touching = d < r1 + r2;
  const u1 = touching ? Math.acos((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d)) : 0;
  const u2 = touching ? Math.acos((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d)) : 0;
  const spread = 0.55 * (touching ? 1 : 1 - (d - r1 - r2) / (reach - r1 - r2));
  const lean = Math.acos((r1 - r2) / d);
  const a1 = u1 + (lean - u1) * spread;
  const a2 = Math.PI - u2 - (Math.PI - u2 - lean) * spread;
  const way = Math.sign(x2 - x1);
  const at = (x: number, r: number, a: number, side: number): [number, number] => [x + way * r * Math.cos(a), y - side * r * Math.sin(a)];
  const [p, q] = [at(x1, r1, a1, 1), at(x2, r2, a2, 1)];
  const pull = Math.min(1.2 * spread / 0.55, Math.hypot(p[0] - q[0], p[1] - q[1]) / (r1 + r2)) * Math.min(1, (2 * d) / (r1 + r2));
  const line = (side: number, back: boolean) => {
    const [from, to] = [at(x1, r1, a1, side), at(x2, r2, a2, side)];
    const flat = side < 0 ? wall : 0;
    from[0] += flat * (x1 + way * r1 - from[0]);
    // The handles lie along the edge of each circle.
    const h1 = [from[0] + way * Math.sin(a1) * (1 - flat) * r1 * pull, from[1] + side * (Math.cos(a1) + flat * (1 - Math.cos(a1))) * r1 * pull * (1 - flat / 2)];
    const h2 = [to[0] - way * Math.sin(a2) * r2 * pull, to[1] - side * Math.cos(a2) * r2 * pull];
    return back ? `L${to.map(n)}C${h2.map(n)} ${h1.map(n)} ${from.map(n)}Z` : `M${from.map(n)}C${h1.map(n)} ${h2.map(n)} ${to.map(n)}`;
  };
  return line(1, false) + line(-1, true);
}
/** A box with round corners. */
export const box = (x: number, w: number, h: number, r: number) => { const c = Math.min(r, w / 2, h / 2); return `M${n(x + c)},0H${n(x + w - c)}a${n(c)},${n(c)} 0 0 1 ${n(c)},${n(c)}V${n(h - c)}a${n(c)},${n(c)} 0 0 1 ${n(-c)},${n(c)}H${n(x + c)}a${n(c)},${n(c)} 0 0 1 ${n(-c)},${n(-c)}V${n(c)}a${n(c)},${n(c)} 0 0 1 ${n(c)},${n(-c)}Z`; };
export const ball = (x: number, y: number, r: number) => `M${n(x - r)},${n(y)}a${r},${r} 0 1 0 ${2 * r},0a${r},${r} 0 1 0 ${-2 * r},0Z`;
