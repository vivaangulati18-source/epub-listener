import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/store', () => {
  class FullError extends Error { override message = 'full'; }
  return { FullError, store: {} };
});
vi.mock('../src/books/tracks', () => {
  class LostAudio extends Error { override message = 'lost'; }
  return {
    LostAudio,
    listTracks: async () => [], removeTrack: vi.fn(async () => {}), savePiece: async () => {}, saveEmpty: async () => {},
    finishTrack: vi.fn(async (_: string, t: object) => ({ ...t, state: 'done' })),
  };
});
vi.mock('../src/books/shelf', () => ({ openBook: async () => ({ text: async () => [{ kind: 'paragraph', text: 'It was late.' }] }) }));
vi.mock('../src/ui/wake-lock', () => ({ keepAwake: () => {} }));
vi.mock('../src/audio/encoder', () => ({ CheckedEncoder: class {} }));
vi.mock('../src/speech/finish', () => ({ Finisher: class {} }));
vi.mock('../src/speech/narrate', () => ({ narrate: async () => {} }));
vi.mock('../src/speech/voicebox', () => ({ Voicebox: class { rate = 24000; ready = async () => {}; level = async () => 1; release = () => {}; } }));

import { type Held, isPast, likelyBytes, makeRoom } from '../src/books/room';
import type { Book } from '../src/books/shelf';
import { LostAudio, finishTrack, removeTrack } from '../src/books/tracks';
import { FullError } from '../src/lib/store';
import { keep } from '../src/lib/local';
import { DEFAULTS, parseSettings } from '../src/settings';
import { Preparer } from '../src/speech/preparer';

const MB = 1e6;
const book = (id: string, at: number | null, openedAt = 0, fraction = 0.5) =>
  ({ id, title: id, openedAt, chapters: Array.from({ length: 9 }, (_, i) => ({ title: `C${i}`, words: 300 })), place: at === null ? null : { chapter: at, seconds: 5, fraction } }) as unknown as Book;
const held = (b: Book, chapter: number, mb: number) => ({ book: b, track: { chapter, bytes: mb * MB } }) as Held;
const ids = (list: Held[]) => list.map((h) => `${h.book.id}${h.track.chapter}`);
const on = { tidy: true, limit: 100 };

describe('making room for audio', () => {
  it('deletes nothing while there is space', () => {
    const b = book('a', 5);
    expect(makeRoom([held(b, 1, 40), held(b, 5, 50)], on, 10 * MB)).toEqual({ remove: [], over: 0 });
  });

  it('deletes chapters already heard, oldest book first, and no more than needed', () => {
    const old = book('old', 4, 1);
    const now = book('now', 4, 2);
    const all = [held(now, 1, 30), held(old, 3, 30), held(old, 2, 30), held(now, 4, 30)];
    expect(ids(makeRoom(all, on, 10 * MB).remove)).toEqual(['old2']);
    expect(ids(makeRoom(all, on, 50 * MB).remove)).toEqual(['old2', 'old3', 'now1']);
  });

  it('never deletes the chapter being heard, the ones ahead, or a book not begun', () => {
    const b = book('a', 2);
    const fresh = book('b', null);
    const room = makeRoom([held(b, 2, 90), held(b, 3, 90), held(fresh, 0, 90)], on);
    expect(room).toEqual({ remove: [], over: 170 * MB });
  });

  it('leaves alone what is in use, and everything when the setting is off', () => {
    const b = book('a', 5);
    const all = [held(b, 0, 80), held(b, 1, 80)];
    expect(ids(makeRoom(all, on, 0, (h) => h.track.chapter === 0).remove)).toEqual(['a1']);
    expect(makeRoom(all, { ...on, tidy: false })).toEqual({ remove: [], over: 60 * MB });
  });

  it('counts the last chapter of a finished book as heard', () => {
    expect(isPast(held(book('a', 8, 0, 1), 8, 1))).toBe(true);
    expect(isPast(held(book('a', 8, 0, 0.99), 8, 1))).toBe(false);
  });

  it('guesses about 22 MB for an hour', () => {
    expect(likelyBytes(3 * 3600) / MB).toBeCloseTo(22, 0);
  });
});

describe('settings', () => {
  it('starts at 300 MB with tidying on, and ignores damage', () => {
    expect(DEFAULTS).toEqual({ tidy: true, limit: 300 });
    for (const bad of [null, 'x', 'null', '{"limit":-4,"tidy":"no"}']) expect(parseSettings(bad)).toEqual(DEFAULTS);
    expect(parseSettings('{"limit":1000,"tidy":false}')).toEqual({ limit: 1000, tidy: false });
  });

  it('does not crash when even a small setting cannot be saved', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } });
    expect(keep('a', 'b')).toBe(false);
  });
});

describe('preparing when space runs out', () => {
  let p: Preparer;
  let done: number[];
  const b = book('a', 0);
  const settled = () => vi.waitFor(() => expect([p.work, p.queue.length]).toEqual([null, 0]));

  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
    vi.mocked(removeTrack).mockClear();
    p = new Preparer();
    done = [];
    p.ontrack = (_, t) => void done.push(t.chapter);
  });

  it('at the limit, skips the extras but still makes what is needed next', async () => {
    p.room = async (job) => { if (!job.needed) throw new Error('Your limit is reached'); };
    p.add(b, [3, 4]);
    p.add(b, [1], true);
    await settled();
    expect(done).toEqual([1]);
    expect(p.problem).toMatch(/limit/);
  });

  it('when the phone is full, clears what has been heard and tries again', async () => {
    const urgent: unknown[] = [];
    p.room = async (_, now) => void urgent.push(now);
    vi.mocked(finishTrack).mockRejectedValueOnce(new FullError());
    p.add(b, [2]);
    await settled();
    expect(urgent).toEqual([undefined, true]);
    expect([done, p.problem]).toEqual([[2], null]);
  });

  it('when nothing can be cleared, stops and says why', async () => {
    p.room = async (_, now) => { if (now) throw new FullError(); };
    vi.mocked(finishTrack).mockRejectedValueOnce(new FullError());
    p.add(b, [2, 3]);
    await settled();
    expect([done, p.problem]).toEqual([[], 'full']);
  });

  it('starts a chapter again when iOS has cleared part of it', async () => {
    vi.mocked(finishTrack).mockRejectedValueOnce(new LostAudio());
    p.add(b, [2]);
    await settled();
    expect(removeTrack).toHaveBeenCalledWith('a', 2);
    expect([done, p.problem]).toEqual([[2], null]);
  });
});
