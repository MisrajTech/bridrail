// The marks of the card networks, for a checkout to show in place of their names: `import 'bridrail-fintech-checkout/logos'`.
// They belong to the networks. Whoever shows them follows the networks' own rules, and uses the files they or the payment
// company hand out where those are newer: `useLogos({ mada: '/img/mada.svg', knet: '/img/knet.svg' })`.
import { useLogos } from './base.ts';
import { marks } from './logos-data.ts';

const SVG = 'http://www.w3.org/2000/svg';
const draw = (into: Element, shapes: (typeof marks)[string][2]): void => {
  for (const [tag, attributes, inside] of shapes) {
    const node = document.createElementNS(SVG, tag) as SVGElement;
    for (const [name, value] of Object.entries(attributes)) if (value.startsWith('*')) node.style.setProperty(name, `var(--mark-ink,${value.slice(1)})`); else node.setAttribute(name, value);
    if (inside) draw(node, inside);
    into.append(node);
  }
};
useLogos(Object.fromEntries(Object.entries(marks).map(([id, [box, high, shapes]]) => [id, () => {
  const svg = document.createElementNS(SVG, 'svg') as SVGSVGElement;
  svg.setAttribute('viewBox', box); svg.setAttribute('class', 'logo'); svg.setAttribute('aria-hidden', 'true'); svg.style.setProperty('--high', String(high));
  draw(svg, shapes);
  return svg;
}])));

/** The networks and ways to pay that this set has a mark for. */
export const logoNames = Object.keys(marks);
export { useLogos } from './base.ts';
