/** The user's choices about storage. */
import { keep } from './lib/local';

export interface Settings {
  /** Delete a chapter's audio once it has been heard to the end. */
  tidy: boolean;
  /** The most audio to keep, in MB. */
  limit: number;
}

const KEY = 'epub-listener.settings';
export const LIMITS = [100, 200, 300, 500, 1000, 2000, 5000];
export const DEFAULTS: Settings = { tidy: true, limit: 300 };

export function parseSettings(json: string | null): Settings {
  try {
    const raw = JSON.parse(json ?? '{}') as Partial<Settings> | null;
    return {
      tidy: typeof raw?.tidy === 'boolean' ? raw.tidy : DEFAULTS.tidy,
      limit: LIMITS.includes(raw?.limit as number) ? raw!.limit! : DEFAULTS.limit,
    };
  } catch {
    return DEFAULTS;
  }
}
export const loadSettings = (): Settings => parseSettings(localStorage.getItem(KEY));
export const storeSettings = (settings: Settings): boolean => keep(KEY, JSON.stringify(settings));
