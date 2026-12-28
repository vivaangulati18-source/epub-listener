/** Where listening stopped in each book. Kept in localStorage because that saves at once, even as the app closes. */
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
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, p]) => p && [p.chapter, p.seconds, p.fraction, p.when].every(good)));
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
/** Books that have a place, whether or not they are still on the phone. */
export const placedBooks = (): string[] => Object.keys(load());

/** The book listened to most recently, if any. */
export const latest = (): string | null => Object.entries(load()).sort((a, b) => b[1].when - a[1].when)[0]?.[0] ?? null;
