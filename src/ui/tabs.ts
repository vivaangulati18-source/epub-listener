/** The bar at the bottom that leads to the four main screens. */
import { h } from './dom';
import { booksIcon, gearIcon, homeIcon, waveIcon } from './icons';

export type Tab = 'home' | 'library' | 'voices' | 'settings';

export function tabBar(): { node: HTMLElement; show: (tab: Tab | null) => void } {
  const links: [Tab, string, string, SVGElement][] = [
    ['home', 'Home', '#', homeIcon()],
    ['library', 'Library', '#library', booksIcon()],
    ['voices', 'Voices', '#studio', waveIcon()],
    ['settings', 'Settings', '#settings', gearIcon()],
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
