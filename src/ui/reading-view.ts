/** Where the reader is in a chapter's text, for the two ways of showing it: one long page, or pages to turn. */
import { blockAt } from '../books/reading';

/** A paragraph, and how far through it, from 0 to 1. */
export interface Spot {
  block: number;
  part: number;
}
export interface ReadingView {
  /** Pixels from the beginning. */
  position(): number;
  move(by: number, smooth: boolean): void;
  /** How far to move to open the chapter at this place. */
  toOpen(at: Spot): number;
  /** How far to move to keep up with the voice, or 0. `fresh` when it has begun another paragraph. */
  toFollow(at: Spot, fresh: boolean): number;
  /** What is being read now. Null above the first paragraph. */
  reading(): Spot | null;
}

/** How far down the screen the paragraph being read is taken to be. */
const READING_LINE = 80;

export function scrollView(text: HTMLElement): ReadingView {
  const pointOf = (at: Spot) => {
    const { top, height } = text.children[Math.min(at.block, text.children.length - 1)].getBoundingClientRect();
    return top + at.part * height;
  };
  return {
    position: () => scrollY,
    move: (by, smooth) => scrollTo({ top: scrollY + by, behavior: smooth ? 'smooth' : 'instant' }),
    toOpen: (at) => (at.block > 0 || at.part > 0 ? pointOf(at) - READING_LINE : 0),
    toFollow: (at, fresh) => {
      const point = pointOf(at);
      return fresh || point > innerHeight * 0.65 ? point - innerHeight * 0.25 : 0;
    },
    reading: () => blockAt([...text.children].map((el) => el.getBoundingClientRect()), READING_LINE),
  };
}
