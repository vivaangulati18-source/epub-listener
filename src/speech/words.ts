/** The user's own list of how to say names and unusual words. It applies to every book. */
import { keep } from '../lib/local';
import type { Pronunciation } from './speakable';

const KEY = 'epub-listener.words';

export function parseWords(json: string | null): Pronunciation[] {
  try {
    const raw: unknown = JSON.parse(json ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((w) => typeof w?.word === 'string' && typeof w?.say === 'string' && w.word.trim() && w.say.trim())
      .map((w) => ({ word: w.word, say: w.say }));
  } catch {
    return [];
  }
}
export const loadWords = (): Pronunciation[] => parseWords(localStorage.getItem(KEY));
export const storeWords = (words: Pronunciation[]): boolean => keep(KEY, JSON.stringify(words));

/** Add a word, or change how it is said. */
export const setWord = (words: Pronunciation[], word: string, say: string): Pronunciation[] =>
  [...words.filter((w) => w.word !== word.trim()), { word: word.trim(), say: say.trim() }].sort((a, b) => a.word.localeCompare(b.word));
