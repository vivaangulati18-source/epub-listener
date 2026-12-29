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
export const pencilIcon = () => svg(24, line('M4.500 19.500l1-4.300L16.200 4.500a1.800 1.800 0 0 1 2.550 0l.75.75a1.800 1.800 0 0 1 0 2.550L8.800 18.500ZM14.200 6.500l3.300 3.300', 2));
export const closeIcon = () => svg(24, line('M6.500 6.500l11 11M17.500 6.500l-11 11'));
export const plusIcon = () => svg(24, line('M12 5v14M5 12h14'));

export const textIcon = () => svg(24, line('M2.500 18.500 7.500 6l5 12.500M4.300 14.200h6.400', 2), line('M21.500 12.500v6M21.500 15.500a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z', 2));
export const scrollIcon = () => svg(24, line('M12 4v15M6.500 13.500 12 19l5.500-5.500', 2.2));

export const homeIcon = () => svg(24, solid('M11 3.4a1.6 1.6 0 0 1 2 0l7 5.7a1.6 1.6 0 0 1 .6 1.250V19a1.700 1.700 0 0 1-1.700 1.700H15a.8.8 0 0 1-.8-.8V15a.9.9 0 0 0-.9-.9h-2.600a.9.9 0 0 0-.9.9v4.900a.8.8 0 0 1-.8.8H5.100A1.700 1.700 0 0 1 3.400 19v-8.650a1.600 1.600 0 0 1 .6-1.250Z'));
export const booksIcon = () => svg(24, solid('M4.200 4h2.600a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4.200a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm6 2.500h2a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1V7.500a1 1 0 0 1 1-1Zm5.200-1.700 1.900-.5a1 1 0 0 1 1.220.71l3.200 12.500a1 1 0 0 1-.71 1.210l-1.900.5a1 1 0 0 1-1.220-.71L14.700 6.010a1 1 0 0 1 .7-1.210Z'));
export const waveIcon = () => svg(24, line('M3.500 10v4M7.750 6.500v11M12 3.500v17M16.250 7.500v9M20.500 10v4'));
export const gearIcon = () => svg(24, line('M12 3v3M12 18v3M3 12h3M18 12h3M5.640 5.640l2.120 2.120M16.240 16.240l2.120 2.120M5.640 18.360l2.120-2.120M16.240 7.760l2.120-2.120', 3), shape('circle', { cx: 12, cy: 12, r: 5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.6 }));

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
