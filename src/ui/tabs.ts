/** The bar at the bottom that leads to the four main screens. Voices is a page of its own, so its links differ. */
import { h } from './dom';
import { booksIcon, gearIcon, homeIcon, waveIcon } from './icons';

export type Tab = 'home' | 'library' | 'voices' | 'settings';

export function tabBar(base = ''): { node: HTMLElement; show: (tab: Tab | null) => void } {
  const links: [Tab, string, string, SVGElement][] = [
    ['home', 'Home', `${base}#`, homeIcon()],
    ['library', 'Library', `${base}#library`, booksIcon()],
    ['voices', 'Voices', 'studio.html', waveIcon()],
    ['settings', 'Settings', `${base}#settings`, gearIcon()],
  ];
  const items = links.map(([tab, label, href, icon]) => ({ tab, link: h('a', { href }, icon, h('span', {}, label)) }));
  const node = h('nav', { className: 'tabs', 'aria-label': 'Main' }, ...items.map((i) => i.link));
  return { node, show: (tab) => {
    node.hidden = !tab;
    document.documentElement.classList.toggle('tabbed', !!tab);
    for (const item of items) {
      if (item.tab === tab) item.link.setAttribute('aria-current', 'page');
      else item.link.removeAttribute('aria-current');
    }
  } };
}
