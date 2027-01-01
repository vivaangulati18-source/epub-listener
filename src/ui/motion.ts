/**
 * A chapter and the player grow out of what was tapped until they fill the screen, and shrink back into it. The browser
 * does this with pictures of the two screens, so the app itself changes in one step. Without that, screens simply change.
 */
type Shared = Record<string, Element | null | undefined>;

interface Move {
  /** Put the new screen in place. */
  draw: () => void;
  /** What exists on both screens, by name, so that it travels from one place to the other. Asked before and after drawing. */
  shared?: () => Shared;
}

/** Only as old as this, a tap can be what opened a screen. */
const RECENT = 1000;
let tapped: { box: DOMRect; bar: boolean; at: number } | null = null;
addEventListener('click', (event) => {
  // Measured now, because what was tapped may be gone by the time the screen changes.
  const on = event.target as Element;
  const from = on.closest?.('.mini, .chapters li') ?? on.closest?.('a, button');
  tapped = from ? { box: from.getBoundingClientRect(), bar: from.matches('.mini'), at: performance.now() } : null;
}, { capture: true });
const recent = () => (tapped && performance.now() - tapped.at < RECENT ? tapped : null);
/** Whether the small bar at the bottom was what was tapped. */
export const fromBar = (): boolean => !!recent()?.bar;

/** Swiping back from the edge of the screen already moves the page. */
let swiped = false;
addEventListener('popstate', (event) => {
  swiped = !!event.hasUAVisualTransition;
});

const able = () => 'startViewTransition' in document && !document.hidden && !swiped && !matchMedia('(prefers-reduced-motion: reduce)').matches;

const onScreen = (box: DOMRect): boolean => box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < innerHeight && box.right > 0 && box.left < innerWidth;
const visible = (el: Element | null | undefined): el is Element => !!el?.isConnected && onScreen(el.getBoundingClientRect());

const root = document.documentElement;
/** The opening that the screen is seen through at its smallest. */
function setOpening(box: DOMRect): void {
  const sides = [box.top, innerWidth - box.right, innerHeight - box.bottom, box.left];
  root.style.setProperty('--opening', `inset(${sides.map((n) => `${Math.max(0, n)}px`).join(' ')} round 14px)`);
}

let latest: ViewTransition | null = null;
function run(way: 'open' | 'close', { draw, shared = () => ({}) }: Move, opening?: () => Element | null): void {
  let named: HTMLElement[] = [];
  const unname = () => {
    for (const el of named) el.style.viewTransitionName = '';
    named = [];
  };
  const name = () => {
    unname();
    for (const [key, el] of Object.entries(shared())) {
      if (!visible(el)) continue;
      (el as HTMLElement).style.viewTransitionName = key;
      named.push(el as HTMLElement);
    }
  };
  name();
  root.dataset.move = way;
  const move = document.startViewTransition(() => {
    draw();
    name();
    const to = opening?.();
    if (visible(to)) setOpening(to.getBoundingClientRect());
    // Nothing to go back into, so it only draws back a little as it fades.
    else if (opening) setOpening(new DOMRect(innerWidth * 0.06, innerHeight * 0.06, innerWidth * 0.88, innerHeight * 0.88));
  });
  latest = move;
  move.ready.catch(() => {}); // Passed over, for example because another screen was opened meanwhile.
  void move.finished.catch(() => {}).then(() => {
    unname();
    if (latest !== move) return;
    latest = null;
    delete root.dataset.move;
  });
}

/** Grow the new screen out of what was just tapped. */
export function openScreen(move: Move): void {
  const from = recent();
  tapped = null;
  if (!from || !able() || !onScreen(from.box)) return move.draw();
  setOpening(from.box);
  run('open', move);
}

/** Shrink the old screen into the part of the new one that it belongs to. */
export function closeScreen(move: Move, into: () => Element | null): void {
  tapped = null;
  if (!able()) return move.draw();
  run('close', move, into);
}
