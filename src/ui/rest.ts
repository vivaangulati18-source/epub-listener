/**
 * Turns the page black while chapters are being made and nobody is touching the phone. The screen has to stay on for
 * that work, and on an iPhone's screen black costs almost nothing to show.
 */
import { h } from './dom';

const AFTER_MS = 30_000;

export interface RestSetup {
  /** Whether the screen is being kept on, with nothing on it that someone may be reading. */
  may(): boolean;
  /** One line about the work, or an empty one when it is finished. */
  status(): string;
  /** The page can be seen again. */
  onwake(): void;
}

export function restScreen({ may, status, onwake }: RestSetup): { update: () => void; resting: () => boolean } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const text = h('span', {});
  // It goes on a click, not when first touched, so that the same tap does not also press what is underneath.
  const node = h('button', { className: 'rest', hidden: true, onclick: () => wake() }, text, h('span', {}, 'Tap to light the screen'));
  document.body.append(node);

  const draw = () => {
    const now = status() || 'Ready';
    if (text.textContent !== now) text.textContent = now;
  };
  const begin = () => {
    timer = undefined;
    if (!may()) return;
    draw();
    node.hidden = false;
  };
  const wake = () => {
    if (node.hidden) return;
    node.hidden = true;
    onwake();
    update();
  };
  const update = () => {
    if (!node.hidden) return draw();
    if (may()) timer ??= setTimeout(begin, AFTER_MS);
    else {
      clearTimeout(timer);
      timer = undefined;
    }
  };
  const touched = () => {
    clearTimeout(timer);
    timer = undefined;
    update();
  };
  for (const type of ['pointerdown', 'touchmove', 'wheel', 'scroll', 'hashchange']) addEventListener(type, touched, { passive: true });
  addEventListener('keydown', () => (node.hidden ? touched() : wake()));
  document.addEventListener('visibilitychange', () => (document.hidden ? touched() : wake()));
  return { update, resting: () => !node.hidden };
}
