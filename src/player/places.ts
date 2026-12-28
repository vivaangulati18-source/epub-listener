/** Where each book was left, whether it was being heard or read. Kept in localStorage because that saves at once, even as the app closes. */
import { keep } from '../lib/local';
import type { Place } from './player';

export interface SavedPlace extends Place {
  /** When it was saved, to find the book last listened to. */
  when: number;
}
type Places = Record<string, SavedPlace>;

const KEY = 'epub-listener.places';

export function parsePlaces(json: string | null): Places {
  try {
    const raw = JSON.parse(json ?? '{}') as Places;
    const good = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0;
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, p]) => p && [p.chapter, p.seconds, p.fraction, p.when].every(good))
      .map(([id, p]) => {
        const { block, part, eye, ...rest } = p;
        return [id, good(block) ? { ...rest, block, part: good(part) ? Math.min(1, part!) : 0, eye: eye === true } : rest];
      }));
  } catch {
    return {};
  }
}
const load = (): Places => parsePlaces(localStorage.getItem(KEY));

export const placeOf = (book: string): SavedPlace | null => load()[book] ?? null;
export const savePlace = (book: string, place: Place): boolean =>
  keep(KEY, JSON.stringify({ ...load(), [book]: { ...place, when: Date.now() } }));
export function forgetPlace(book: string): void {
  const { [book]: _, ...rest } = load();
  keep(KEY, JSON.stringify(rest));
}

const OLD = 'epub-listener.reading';
/** Reading used to have a place of its own. Hands over those of books that were only read, once. */
export function oldReadingPlaces(): [book: string, place: { chapter: number; block: number; part: number }][] {
  try {
    const old = JSON.parse(localStorage.getItem(OLD) ?? '{}') as Record<string, { chapter: number; block: number; part: number }>;
    localStorage.removeItem(OLD);
    const places = load();
    return Object.entries(old).filter(([id, p]) => !places[id] && p && [p.chapter, p.block].every((n) => Number.isInteger(n) && n >= 0));
  } catch {
    return [];
  }
}

/** Books that have a place, whether or not they are still on the phone. */
export const placedBooks = (): string[] => Object.keys(load());

/** Books that have a place, the most recent first. */
export const recent = (): string[] => Object.entries(load()).sort((a, b) => b[1].when - a[1].when).map(([id]) => id);
/** The book read or listened to most recently, if any. */
export const latest = (): string | null => recent()[0] ?? null;
