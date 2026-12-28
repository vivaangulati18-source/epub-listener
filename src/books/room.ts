/** Decides which audio may be deleted to make room. Only ever chapters the listener is already past. */
import type { Settings } from '../settings';
import type { Book } from './shelf';
import type { Track } from './tracks';

export interface Held {
  book: Book;
  track: Track;
}

/** Speech at 48 kbps, for a chapter that has not been made yet. */
export const likelyBytes = (words: number): number => (words / 3) * 6200;

const total = (held: Held[]): number => held.reduce((sum, h) => sum + h.track.bytes, 0);
/**
 * Heard already: before the listener's place, or the last chapter of a finished book. After reading ahead
 * by eye nothing counts, because the audio in between was never heard.
 */
export const isPast = ({ book, track }: Held): boolean => {
  const { place } = book;
  return !!place && !place.eye && (track.chapter < place.chapter || track.chapter === place.chapter && place.fraction >= 1);
};

export interface Room {
  remove: Held[];
  /** Bytes that still do not fit once those are gone. 0 when there is room. */
  over: number;
}

/**
 * Make room for `incoming` more bytes. Chapters already behind the listener go first, starting with the
 * book left alone the longest. Audio still ahead of the listener is never deleted here: that is the user's call.
 */
export function makeRoom(held: Held[], { tidy, limit }: Settings, incoming = 0, busy: (h: Held) => boolean = () => false): Room {
  let over = total(held) + incoming - limit * 1e6;
  const remove: Held[] = [];
  if (over > 0 && tidy) {
    const past = held.filter((h) => isPast(h) && !busy(h))
      .sort((a, b) => a.book.openedAt - b.book.openedAt || a.track.chapter - b.track.chapter);
    for (const h of past) {
      if (over <= 0) break;
      remove.push(h);
      over -= h.track.bytes;
    }
  }
  return { remove, over: Math.max(0, over) };
}
