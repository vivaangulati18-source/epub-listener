/** Scrolls the page by itself, for reading without touching the screen. */
import { h } from './dom';
import { pauseIcon, scrollIcon } from './icons';

/** Give it the text and how many pixels to move each second. It ends at the bottom, or when the page is touched. */
export function autoScroller(text: HTMLElement, speed: () => number): { node: HTMLButtonElement; stop: () => void } {
  let running = false;
  let before = 0;
  /** Kept here because the browser rounds the position it reports. */
  let at = 0;
  const node = h('button', { className: 'round', onclick: () => set(!running) });
  const draw = () => {
    node.replaceChildren(running ? pauseIcon() : scrollIcon());
    node.setAttribute('aria-label', running ? 'Stop scrolling' : 'Scroll automatically');
  };
  const step = (now: number) => {
    if (!running) return;
    requestAnimationFrame(step);
    if (now - before < 30) return; // 30 steps a second look the same at this pace, for half the work or less.
    if (!text.isConnected || scrollY + innerHeight >= document.documentElement.scrollHeight - 1) return set(false);
    if (Math.abs(scrollY - at) > 2) at = scrollY; // Moved by something else.
    at += Math.min(0.1, (now - before) / 1000) * speed();
    before = now;
    scrollTo({ top: at, behavior: 'instant' });
  };
  const set = (on: boolean) => {
    if (running === on) return;
    running = on;
    draw();
    if (!on) return;
    at = scrollY;
    before = performance.now();
    requestAnimationFrame(step);
  };
  for (const type of ['touchmove', 'wheel']) text.addEventListener(type, () => set(false), { passive: true });
  draw();
  return { node, stop: () => set(false) };
}
