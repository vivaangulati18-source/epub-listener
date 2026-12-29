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
  /** The piece of glass over the current tab. */
  const lens = h('span', { className: 'lens', 'aria-hidden': 'true' });
  const node = h('nav', { className: 'tabs', 'aria-label': 'Main' }, ...items.map((i) => i.link), lens);
  let current = -1;
  let settle = 0;
  /** Between two tabs while it is being dragged, so not always a whole number. */
  const place = (at: number) => {
    node.style.setProperty('--at', String(at));
    items.forEach(({ link }, i) => link.classList.toggle('near', i === Math.round(at)));
  };
  /** Lifts the glass off the bar while it moves, then lets it sink back. */
  const lift = () => {
    clearTimeout(settle);
    node.classList.add('lifted');
  };
  const sink = (wait: number) => {
    clearTimeout(settle);
    settle = window.setTimeout(() => node.classList.remove('lifted'), wait);
  };

  let start: { x: number; pointer: number } | null = null;
  let dragged = false;
  const under = (x: number) => {
    const { left, width } = node.getBoundingClientRect();
    return Math.min(items.length - 1, Math.max(0, ((x - left) / width) * items.length - 0.5));
  };
  const release = (at: number) => {
    start = null;
    node.classList.remove('held');
    if (at >= 0) place(at);
    sink(260);
  };
  node.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button) return;
    start = { x: event.clientX, pointer: event.pointerId };
    dragged = false;
  });
  node.addEventListener('pointermove', (event) => {
    if (start?.pointer !== event.pointerId) return;
    if (!dragged) {
      if (Math.abs(event.clientX - start.x) < 8) return;
      dragged = true;
      node.setPointerCapture(event.pointerId); // Not before: a plain tap has to reach its link.
      node.classList.add('held');
      lift();
    }
    place(under(event.clientX));
  });
  node.addEventListener('pointerup', (event) => {
    if (start?.pointer !== event.pointerId) return;
    if (!dragged) return void (start = null);
    const to = Math.round(under(event.clientX));
    release(to);
    if (to === current) return;
    dragged = false;
    items[to].link.click();
    dragged = true;
  });
  node.addEventListener('pointercancel', () => start && release(current));
  // The end of a drag is not a tap on whatever is under the finger.
  node.addEventListener('click', (event) => {
    if (!dragged) return;
    event.preventDefault();
    event.stopPropagation();
    dragged = false;
  }, { capture: true });
  node.addEventListener('dragstart', (event) => event.preventDefault());

  return { node, show: (tab) => {
    const seen = !node.hidden && current >= 0;
    node.hidden = !tab;
    document.documentElement.classList.toggle('tabbed', !!tab);
    for (const item of items) {
      if (item.tab === tab) item.link.setAttribute('aria-current', 'page');
      else item.link.removeAttribute('aria-current');
    }
    const to = items.findIndex((item) => item.tab === tab);
    if (to < 0 || to === current) return;
    current = to;
    place(to);
    if (!seen) return;
    lift();
    sink(340);
  } };
}
