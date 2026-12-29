/**
 * Shows a chapter as pages to turn. The text is laid out in columns, each as wide as the screen, inside a box that
 * scrolls sideways and stops at each one. So a swipe is the phone's own, and a tap at either side turns a page too.
 */
import { h } from './dom';
import type { ReadingView, Spot } from './reading-view';

export interface Pager extends ReadingView {
  node: HTMLElement;
  /** Which page this is, for the bottom of the screen. */
  folio: HTMLElement;
  /** Call when the text has been put in. After that it keeps itself up to date. */
  begin(): void;
  /** The last page with text on it. */
  toEnd(): number;
  /** Called after the pages have been moved by a change of size, and not by the reader. */
  onshift: () => void;
}

interface Setup {
  title: HTMLElement;
  text: HTMLElement;
  /** Shown on a page of its own after the text. */
  end: HTMLElement;
  /** Turning back from the first page, or on from the last. */
  beyond: (direction: -1 | 1) => void;
  /** A tap in the middle. */
  onmiddle: () => void;
}

/** How far a finger has to pull beyond the first or last page to leave the chapter. */
const PULL = 60;

export function pager({ title, text, end, beyond, onmiddle }: Setup): Pager {
  const flow = h('div', { className: 'flow' }, title, text, end);
  const stops = h('div', { 'aria-hidden': 'true' });
  const node = h('div', { className: 'pager' }, flow, stops);
  const folio = h('p', { className: 'folio' });
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let pages = 1;
  /** The page being turned to, so that quick taps add up. */
  let aim = 0;
  /** Kept so that the same words stay on the screen when the pages change size. */
  let anchor: Spot | 'end' | null = null;
  /** The page a change of size led to. While it stays there, the anchor does too, or it would creep back a little every time. */
  let shifted = -1;
  let idle = 0;
  let ready = false;

  const width = () => Math.max(1, node.clientWidth);
  const page = () => Math.min(pages - 1, Math.max(0, Math.round(node.scrollLeft / width())));
  /** The page of each line of a paragraph. Lines, because browsers differ in how they measure a paragraph that is split. */
  const lines = (block: number): number[] => {
    const range = document.createRange();
    range.selectNodeContents(text.children[block]);
    const start = node.getBoundingClientRect().left - node.scrollLeft;
    return [...range.getClientRects()].map((r) => Math.floor((r.left - start + 1) / width()));
  };
  const pageOf = ({ block, part }: Spot): number => {
    for (let i = Math.min(block, text.children.length - 1); i > 0; i--) {
      const at = lines(i);
      if (at.length) return at[i < block ? at.length - 1 : Math.min(at.length - 1, Math.floor(part * at.length + 1e-6))];
    }
    return 0;
  };
  /** The first words on a page, or null when the text has ended before it. */
  const spotOn = (wanted: number): Spot | null => {
    if (wanted === 0) return { block: 0, part: 0 };
    for (let block = 0; block < text.children.length; block++) {
      const at = lines(block);
      const line = at.findIndex((p) => p >= wanted);
      if (line >= 0) return { block, part: line / at.length };
    }
    return null;
  };

  const draw = () => {
    if (!ready) return;
    const last = pages - 1; // The page after the text.
    const said = page() === last && last > 0 ? '' : `${page() + 1} of ${Math.max(1, last)}`;
    if (folio.textContent !== said) folio.textContent = said;
  };
  const settle = () => {
    aim = page();
    if (aim !== shifted) {
      anchor = spotOn(aim) ?? 'end';
      shifted = -1;
    }
    draw();
  };
  const jump = (to: number, smooth: boolean) => {
    aim = Math.min(pages - 1, Math.max(0, to));
    node.scrollTo({ left: aim * width(), behavior: smooth && !calm.matches ? 'smooth' : 'instant' });
  };
  const turn = (direction: -1 | 1) => {
    if (aim + direction < 0 || aim + direction >= pages) beyond(direction);
    else jump(aim + direction, true);
  };

  const layout = () => {
    if (!ready || !node.isConnected || !node.clientWidth) return;
    const gap = parseFloat(getComputedStyle(flow).columnGap) || 0;
    pages = Math.max(1, Math.round((flow.scrollWidth + gap) / width()));
    if (stops.children.length !== pages) {
      stops.replaceChildren(...Array.from({ length: pages }, (_, i) => {
        const stop = h('i', {});
        stop.style.left = `${i * 100}%`;
        return stop;
      }));
    }
    if (anchor) {
      jump(anchor === 'end' ? pages - 1 : pageOf(anchor), false);
      shifted = aim;
      pager.onshift();
      draw();
    } else settle();
  };

  node.addEventListener('scroll', () => {
    text.dispatchEvent(new Event('reading'));
    draw();
    clearTimeout(idle);
    idle = window.setTimeout(settle, 140);
  }, { passive: true });
  node.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a, button, input, select, label') || getSelection()?.isCollapsed === false) return;
    const { left, width: wide } = node.getBoundingClientRect();
    const at = (event.clientX - left) / wide;
    if (at < 0.3) turn(-1);
    else if (at > 0.7) turn(1);
    else onmiddle();
  });
  node.addEventListener('keydown', (event) => {
    const direction = event.key === 'ArrowRight' || event.key === 'PageDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'PageUp' ? -1 : 0;
    if (!direction || (event.target as Element).matches('input, select')) return;
    event.preventDefault();
    turn(direction);
  });

  let pull: { x: number; y: number; page: number } | null = null;
  node.addEventListener('touchstart', ({ touches }) => {
    pull = touches.length === 1 ? { x: touches[0].clientX, y: touches[0].clientY, page: page() } : null;
  }, { passive: true });
  node.addEventListener('touchend', ({ changedTouches }) => {
    if (!pull) return;
    const [x, y] = [changedTouches[0].clientX - pull.x, changedTouches[0].clientY - pull.y];
    const from = pull.page;
    pull = null;
    if (Math.abs(x) < PULL || Math.abs(x) < Math.abs(y) * 1.5) return;
    if (x > 0 && from === 0) beyond(-1);
    else if (x < 0 && from === pages - 1) beyond(1);
  }, { passive: true });

  // The bar of the player comes and goes, the phone is turned, and a font can arrive late.
  const watcher = new ResizeObserver(() => {
    if (node.isConnected) layout();
    else watcher.disconnect();
  });
  watcher.observe(node);
  void document.fonts?.ready.then(layout);

  const pager: Pager = {
    node, folio, onshift: () => {},
    begin: () => {
      ready = true;
      layout();
    },
    position: () => node.scrollLeft,
    move: (by, smooth) => {
      jump(Math.round((node.scrollLeft + by) / width()), smooth);
      if (!smooth) settle();
    },
    toOpen: (at) => pageOf(at) * width() - node.scrollLeft,
    toFollow: (at) => {
      const to = pageOf(at);
      return to === aim ? 0 : to * width() - node.scrollLeft;
    },
    toEnd: () => Math.max(0, pages - 2) * width() - node.scrollLeft,
    reading: () => spotOn(page()) ?? { block: Math.max(0, text.children.length - 1), part: 1 },
  };
  return pager;
}
