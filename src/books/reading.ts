/** Where reading by eye stopped in each book. Separate from the listening place, so neither moves the other. */
import { keep } from '../lib/local';

export interface ReadingPlace {
  chapter: number;
  /** The paragraph at the top of the screen, and how far through it, from 0 to 1. */
  block: number;
  part: number;
}
type Places = Record<string, ReadingPlace>;

const KEY = 'epub-listener.reading';

export function parseReading(json: string | null): Places {
  try {
    const whole = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;
    const good = (p: ReadingPlace) => p && whole(p.chapter) && whole(p.block) && typeof p.part === 'number' && p.part >= 0 && p.part <= 1;
    return Object.fromEntries(Object.entries((JSON.parse(json ?? '{}') ?? {}) as Places).filter(([, p]) => good(p)));
  } catch {
    return {};
  }
}
const load = (): Places => parseReading(localStorage.getItem(KEY));

export const readingOf = (book: string): ReadingPlace | null => load()[book] ?? null;
export const saveReading = (book: string, place: ReadingPlace): boolean => keep(KEY, JSON.stringify({ ...load(), [book]: place }));
export function forgetReading(book: string): void {
  const { [book]: _, ...rest } = load();
  keep(KEY, JSON.stringify(rest));
}

/** Which paragraph is at `line`, given where each one starts and ends. Null while the text is still below it. */
export function blockAt(blocks: { top: number; bottom: number }[], line: number): { block: number; part: number } | null {
  const block = blocks.findLastIndex((b) => b.top <= line);
  if (block < 0) return null;
  const { top, bottom } = blocks[block];
  return { block, part: Math.min(1, Math.max(0, (line - top) / Math.max(1, bottom - top))) };
}
