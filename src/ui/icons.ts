import { h } from './dom';

const NS = 'http://www.w3.org/2000/svg';
const shape = (tag: string, attributes: Record<string, string | number>): SVGElement => {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value));
  return el;
};
function svg(size: number, ...children: SVGElement[]): SVGElement {
  const el = shape('svg', { viewBox: `0 0 ${size} ${size}`, 'aria-hidden': 'true' });
  el.append(...children);
  return el;
}
const line = (d: string, width = 2.4) => shape('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const solid = (d: string) => shape('path', { d, fill: 'currentColor' });

export const playIcon = () => svg(24, solid('M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z'));
export const pauseIcon = () => svg(24, solid('M7 4h2a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 9 20H7a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 7 4Zm8 0h2a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 17 20h-2a1.5 1.5 0 0 1-1.5-1.5v-13A1.5 1.5 0 0 1 15 4Z'));
export const stopIcon = () => svg(24, solid('M7.5 6h9A1.500 1.500 0 0 1 18 7.500v9a1.500 1.500 0 0 1-1.500 1.500h-9A1.500 1.500 0 0 1 6 16.500v-9A1.500 1.500 0 0 1 7.500 6Z'));
export const binIcon = () => svg(24, line('M5 7h14M10 7V4.500h4V7M7 7l.8 12h8.400L17 7M10.500 10.500v5M13.500 10.500v5', 1.7));
export const plusIcon = () => svg(24, line('M12 5v14M5 12h14'));

/** A round arrow with the number of seconds inside it. */
export function skipIcon(seconds: number, forward: boolean): SVGElement {
  const arrow = shape('g', forward ? {} : { transform: 'matrix(-1 0 0 1 48 0)' });
  arrow.append(line('M24 9.5a16.5 16.5 0 1 0 14.3 8.25', 2.8), solid('M23.5 3.6v11.8a.8.8 0 0 0 1.25.66l8.4-5.9a.8.8 0 0 0 0-1.32l-8.4-5.9a.8.8 0 0 0-1.25.66Z'));
  const number = shape('text', { x: 24, y: 31, 'text-anchor': 'middle', 'font-size': 13.5, 'font-weight': 700, fill: 'currentColor' });
  number.textContent = String(seconds);
  return svg(48, arrow, number);
}

/** The round button that goes back, which stays in reach while scrolling. */
export const backLink = (label: string, href: string, onclick: (event: Event) => void = () => {}): HTMLElement =>
  h('a', { className: 'back', href, onclick, 'aria-label': `Back to ${label}` }, svg(24, line('M14.5 5.5 8 12l6.5 6.5', 2.6)));
