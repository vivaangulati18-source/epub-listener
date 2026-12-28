/**
 * iOS can kill a page without any error or warning. So before each risky step a note is saved
 * saying what is about to happen, and it is removed when the step ends. A note still there at
 * the next launch means that the page died in the middle.
 */
import type { Backend } from '../engine/types';

const KEY = 'epub-listener.journal';

export interface JournalEntry {
  modelId: string;
  backend: Backend | null;
  stage: 'downloading' | 'loading' | 'speaking' | 'long';
  startedAt: number;
  /** Refreshed every couple of seconds while running. */
  aliveAt: number;
  hiddenAt: number | null;
  /** The page was told it was being closed, as happens on a reload. */
  closed: boolean;
}

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class Journal {
  constructor(private readonly storage: Storage = localStorage) {}

  read(): JournalEntry | null {
    try {
      return JSON.parse(this.storage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  }

  begin(modelId: string, backend: Backend | null, stage: JournalEntry['stage'], now = Date.now()): void {
    const entry: JournalEntry = { modelId, backend, stage, startedAt: now, aliveAt: now, hiddenAt: null, closed: false };
    this.storage.setItem(KEY, JSON.stringify(entry));
  }

  update(change: Partial<JournalEntry>): void {
    const entry = this.read();
    if (entry) this.storage.setItem(KEY, JSON.stringify({ ...entry, ...change }));
  }

  end(): void {
    this.storage.removeItem(KEY);
  }
}

export type Ending = 'crashed' | 'background' | 'closed';

/** Work out the likeliest reason that a test never finished. */
export function explainEnding(entry: JournalEntry): Ending {
  if (entry.closed) return 'closed';
  if (entry.hiddenAt !== null) return 'background';
  return 'crashed';
}
