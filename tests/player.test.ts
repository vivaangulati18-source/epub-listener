import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Book } from '../src/books/shelf';
import type { Track } from '../src/books/tracks';
import { parsePlaces } from '../src/player/places';
import { type Place, Player, fullLength, nextIncluded } from '../src/player/player';

/** Behaves like the audio element in Safari, on a clock the test controls. */
class FakeAudio extends EventTarget {
  #src = '';
  currentTime = 0;
  duration = NaN;
  paused = true;
  ended = false;
  error: { code: number } | null = null;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = false;
  refuse = false;
  /** Every file it was given, and every moment of each that was heard. */
  history: string[] = [];
  heard: [string, number][] = [];
  get src() { return this.#src; }
  set src(url: string) {
    this.#src = url;
    this.history.push(url);
    this.load();
  }
  load() {
    this.paused = true;
    this.ended = false;
    this.error = null;
    this.currentTime = 0;
    this.playbackRate = this.defaultPlaybackRate;
    this.duration = Number(/#(.*)/.exec(this.#src)?.[1] ?? 0.1);
    const url = this.#src;
    queueMicrotask(() => url === this.#src && this.fire('loadedmetadata'));
  }
  play() {
    if (this.refuse) return Promise.reject(new DOMException('no', 'NotAllowedError'));
    this.paused = false;
    this.ended = false;
    queueMicrotask(() => !this.paused && this.fire('playing'));
    return Promise.resolve();
  }
  pause() {
    if (this.paused) return;
    this.paused = true;
    this.fire('pause');
  }
  fire(type: string) { this.dispatchEvent(new Event(type)); }
}

const sleep = () => vi.advanceTimersByTimeAsync(0);
const chapters = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `C${i}`, segments: [], words: 300, include: true }));
const makeBook = (n = 3) => ({ id: 'b', title: 'B', chapters: chapters(n), place: null }) as unknown as Book;
const track = (chapter: number, seconds: number, state: 'part' | 'done' = 'done'): Track =>
  ({ chapter, seconds, state, pieces: seconds ? Math.ceil(seconds / 20) : 0, share: 0.5 }) as Track;

function phone(book = makeBook()) {
  const audio = new FakeAudio();
  const tracks = new Map<number, Track>();
  const prepared: number[] = [];
  const saved: Place[] = [];
  const setup = {
    audio: audio as unknown as HTMLAudioElement,
    track: (_: Book, chapter: number) => tracks.get(chapter),
    open: vi.fn(async (_: Book, t: Track) => ({ file: `c${t.chapter}-${t.state}#${t.seconds}` as unknown as Blob, ends: Array.from({ length: t.pieces }, (_, i) => Math.min(t.seconds, (i + 1) * 20)) })),
    prepare: (_: Book, chapter: number) => void prepared.push(chapter),
    save: (_: Book, place: Place) => void saved.push(place),
  };
  const player = new Player(setup);
  /** Let time pass, a quarter of a second at a time, as Safari does. */
  const run = async (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.25) {
      if (!audio.paused && !audio.ended) {
        audio.heard.push([audio.src, audio.currentTime]);
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 0.25 * audio.playbackRate);
        audio.fire('timeupdate');
        if (audio.currentTime >= audio.duration) {
          audio.ended = true;
          audio.paused = true;
          audio.fire('pause');
          audio.fire('ended');
        }
      }
      await vi.advanceTimersByTimeAsync(250);
    }
  };
  const update = async (t: Track) => {
    tracks.set(t.chapter, t);
    player.trackChanged(book, t);
    await sleep();
  };
  return { audio, player, book, tracks, prepared, saved, setup, run, update };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (x: unknown) => (typeof x === 'string' ? x : 'silence'), revokeObjectURL: () => {} }));
});

describe('playing a finished chapter', () => {
  it('starts where it was left, before any sound comes out', async () => {
    const p = phone();
    p.tracks.set(1, track(1, 100));
    p.player.open(p.book, 1, 42);
    await sleep();
    await p.run(1);
    expect(p.audio.heard.filter(([url]) => url !== 'silence')[0]).toEqual(['c1-done#100', 42]);
    expect(p.player.playing).toBe(true);
    expect(p.prepared).toEqual([1]);
  });

  it('can be ready without playing, then starts at once', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0, 10, false);
    await sleep();
    expect(p.audio.paused).toBe(true);
    p.player.play();
    expect(p.audio.paused).toBe(false); // In the same moment as the tap, which iOS insists on.
    expect(p.audio.history).toEqual(['c0-done#100']);
  });

  it('saves the place before asking for audio, so that room is made in the right chapters', () => {
    const p = phone();
    let known: number | undefined;
    p.setup.prepare = () => void (known = p.saved.at(-1)?.chapter);
    p.player.open(p.book, 2);
    expect(known).toBe(2);
  });

  it('saves the place every few seconds, and when paused or hidden', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(13);
    expect(p.saved.length).toBeGreaterThanOrEqual(3);
    p.player.pause();
    expect(p.saved.at(-1)!.seconds).toBeCloseTo(p.audio.currentTime);
    expect(p.saved.at(-1)!.fraction).toBeCloseTo(p.audio.currentTime / 100);
    p.player.hiding();
    expect(p.player.playing).toBe(false);
  });

  it('skips, seeks and keeps its speed between files', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 40));
    p.tracks.set(1, track(1, 100));
    p.player.setRate(1.5);
    p.player.open(p.book, 0);
    await p.run(1);
    p.player.skip(-15);
    expect(p.audio.currentTime).toBe(0);
    p.player.skip(30);
    expect(p.audio.currentTime).toBe(30);
    p.player.skip(30); // Past the end: goes on to the next chapter.
    await p.run(3);
    expect(p.player.chapter).toBe(1);
    expect([p.audio.playbackRate, p.audio.preservesPitch]).toEqual([1.5, true]);
  });

  it('notices when iOS pauses it, for a phone call say', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(5);
    p.audio.pause();
    expect(p.player.playing).toBe(false);
    p.player.play();
    await p.run(1);
    expect(p.audio.currentTime).toBeGreaterThan(5);
  });

  it('tells an AirPod coming out from a tap on pause, and carries on from the same moment', async () => {
    const p = phone();
    const held = vi.fn();
    p.player.onheld = held;
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(5);
    p.audio.pause();
    const at = p.audio.currentTime;
    expect([held.mock.calls.length, p.saved.at(-1)!.seconds]).toEqual([1, at]);
    await p.run(600);
    p.player.play();
    expect([p.audio.paused, p.audio.currentTime, p.audio.history.length]).toEqual([false, at, 2]); // The silence, then the chapter, once.
    await p.run(1);
    p.player.pause();
    expect(held).toHaveBeenCalledTimes(1);
  });

  it('opens the file again at the same moment when iOS only pretends to play', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(5);
    p.audio.pause();
    const at = p.audio.currentTime;
    const real = p.audio.play;
    p.audio.play = () => Promise.resolve(); // No sound, no error, no events.
    p.player.play();
    p.audio.play = real;
    await vi.advanceTimersByTimeAsync(3100);
    expect([p.audio.history.length, p.audio.paused, p.audio.currentTime]).toEqual([3, false, at]);
  });

  it('opens a file again if iOS has let go of it, but only once', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(10);
    const at = p.audio.currentTime;
    const fail = () => {
      p.audio.error = { code: 4 };
      p.audio.paused = true;
      p.audio.fire('error');
    };
    fail();
    await sleep();
    expect([p.player.playing, p.audio.currentTime]).toEqual([true, at]);
    fail();
    fail();
    expect(p.player.playing).toBe(false);
    expect(p.player.message).toMatch(/would not play/);
  });
});

describe('moving to the next chapter', () => {
  it('changes over just before the end, while there is still sound', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 30));
    p.tracks.set(1, track(1, 100));
    p.player.open(p.book, 0);
    await p.run(32);
    expect([p.player.chapter, p.player.playing]).toEqual([1, true]);
    const last = p.audio.heard.filter(([url]) => url === 'c0-done#30').at(-1)![1];
    expect(last).toBeGreaterThan(29.2);
    expect(p.saved.some((s) => s.chapter === 1 && s.seconds === 0)).toBe(true);
    expect(p.prepared).toEqual([0, 1]);
  });

  it('passes over chapters that are unticked or have nothing in them', async () => {
    const p = phone(makeBook(5));
    p.book.chapters[1].include = false;
    p.tracks.set(0, track(0, 10));
    p.tracks.set(2, track(2, 0));
    p.tracks.set(3, track(3, 50));
    p.player.open(p.book, 0);
    await p.run(14);
    expect([p.player.chapter, p.player.playing]).toEqual([3, true]);
    expect(nextIncluded(p.book, 0)).toBe(2);
  });

  it('recovers when iOS refuses to go on by itself', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 10));
    p.tracks.set(1, track(1, 100));
    p.player.open(p.book, 0);
    await p.run(5);
    p.audio.refuse = true;
    await p.run(7);
    expect([p.player.chapter, p.player.playing]).toEqual([1, false]);
    expect(p.player.message).toMatch(/Tap play/);
    expect(p.saved.at(-1)).toMatchObject({ chapter: 1, seconds: 0 });
    p.audio.refuse = false;
    p.player.play();
    await p.run(2);
    expect(p.audio.heard.at(-1)![0]).toBe('c1-done#100');
  });

  it('reports a chapter as heard only when it is over, and never for a skip in the list', async () => {
    const p = phone();
    const heard: [number, number][] = [];
    Object.assign(p.setup, { finished: (_: Book, chapter: number) => heard.push([chapter, p.player.chapter]) });
    p.tracks.set(0, track(0, 10));
    p.tracks.set(1, track(1, 100));
    p.tracks.set(2, track(2, 100));
    p.player.open(p.book, 0);
    await p.run(8);
    expect(heard).toEqual([]);
    await p.run(4);
    expect(heard).toEqual([[0, 1]]); // Chapter 1 is already playing by then.
    p.player.open(p.book, 2);
    await p.run(2);
    expect(heard).toHaveLength(1);
  });

  it('makes a chapter again when iOS has cleared its audio, and keeps the place', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.setup.open.mockImplementationOnce(async () => {
      p.tracks.delete(0);
      throw new Error('missing');
    });
    p.player.open(p.book, 0, 30);
    await p.run(1);
    expect([p.player.playing, p.player.waiting]).toEqual([true, true]);
    await p.update(track(0, 60, 'part'));
    await p.run(1);
    expect(p.audio.heard.filter(([url]) => url !== 'silence')[0]).toEqual(['c0-part#60', 30]);
  });

  it('stops at the end of the book', async () => {
    const p = phone(makeBook(1));
    p.tracks.set(0, track(0, 10));
    p.player.open(p.book, 0);
    await p.run(12);
    expect(p.player.playing).toBe(false);
    expect(p.player.message).toMatch(/end of the book/);
    expect(p.saved.at(-1)!.fraction).toBe(1);
  });
});

describe('playing a chapter while it is being made', () => {
  it('waits for the first piece, then starts by itself', async () => {
    const p = phone();
    p.player.open(p.book, 0);
    await p.run(2);
    expect(p.player.waiting).toBe(true);
    expect(p.audio.history).toEqual(['silence']);
    await p.update(track(0, 5, 'part'));
    await p.run(1);
    expect([p.player.waiting, p.audio.src]).toEqual([false, 'c0-part#5']);
  });

  it('never loses its place, repeats or skips as the chapter grows', async () => {
    const p = phone();
    await p.update(track(0, 5, 'part'));
    p.player.open(p.book, 0);
    await p.run(3);
    await p.update(track(0, 20, 'part'));
    await p.run(12);
    await p.update(track(0, 45, 'part'));
    await p.run(10);
    await p.update(track(0, 60, 'done'));
    await p.run(20);
    expect(p.audio.src).toBe('c0-done#60');
    const times = p.audio.heard.filter(([url]) => url !== 'silence').map(([, t]) => t);
    for (let i = 1; i < times.length; i++) {
      expect(times[i] - times[i - 1]).toBeGreaterThan(0);
      expect(times[i] - times[i - 1]).toBeLessThan(0.8);
    }
    expect(p.audio.history.length).toBeLessThanOrEqual(5);
  });

  it('waits when it catches up, and carries on from the same moment', async () => {
    const p = phone();
    await p.update(track(0, 5, 'part'));
    p.player.open(p.book, 0);
    await p.run(8);
    expect([p.player.waiting, p.player.playing]).toEqual([true, true]);
    await p.update(track(0, 25, 'part'));
    await p.run(1);
    expect(p.audio.heard.filter(([url]) => url === 'c0-part#25')[0][1]).toBeCloseTo(5, 0);
  });

  it('changes to the finished file straight away when the phone is being locked', async () => {
    const p = phone();
    await p.update(track(0, 50, 'part'));
    p.player.open(p.book, 0);
    await p.run(7);
    await p.update(track(0, 90, 'done'));
    expect(p.audio.src).toBe('c0-part#50');
    const at = p.audio.currentTime;
    p.player.hiding();
    await sleep();
    expect([p.audio.src, p.audio.currentTime]).toEqual(['c0-done#90', at]);
  });

  it('skips into the finished file when the part being played is too short', async () => {
    const p = phone();
    await p.update(track(0, 22, 'part'));
    p.player.open(p.book, 0);
    await p.run(3);
    await p.update(track(0, 90, 'done'));
    await p.run(1);
    expect(p.audio.src).toBe('c0-part#22');
    p.player.skip(30);
    await p.run(1);
    expect([p.audio.src, p.player.playing]).toEqual(['c0-done#90', true]);
    expect(p.audio.currentTime).toBeGreaterThan(33);
  });

  it('copes when the pieces are tidied away just as it opens them', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 30, 'part'));
    p.setup.open.mockImplementationOnce(async () => {
      p.tracks.set(0, track(0, 40));
      throw new Error('missing');
    });
    p.player.open(p.book, 0);
    await p.run(1);
    expect(p.audio.src).toBe('c0-done#40');
  });
});

describe('the sleep timer', () => {
  it('stops after a time, and remembers the place', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 1000));
    p.player.open(p.book, 0);
    p.player.setSleep(5);
    await p.run(299);
    expect(p.player.playing).toBe(true);
    await p.run(3);
    expect([p.player.playing, p.player.sleep]).toEqual([false, null]);
    expect(p.saved.at(-1)!.seconds).toBeGreaterThan(298);
  });

  it('stops at the end of the chapter, ready for the next', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 10));
    p.tracks.set(1, track(1, 100));
    p.player.open(p.book, 0);
    p.player.setSleep('chapter');
    await p.run(15);
    expect([p.player.playing, p.player.chapter, p.player.sleep]).toEqual([false, 1, null]);
    expect(p.audio.heard.some(([url]) => url.startsWith('c1'))).toBe(false);
    p.player.play();
    await p.run(1);
    expect(p.audio.heard.at(-1)![0]).toBe('c1-done#100');
  });
});

describe('places and lengths', () => {
  it('lets go of a chapter whose audio is deleted', async () => {
    const p = phone();
    p.tracks.set(0, track(0, 100));
    p.player.open(p.book, 0);
    await p.run(3);
    p.player.forget(p.book, 0);
    p.tracks.delete(0);
    expect([p.player.playing, p.player.book]).toEqual([false, p.book]);
    p.player.play();
    await sleep();
    expect(p.player.waiting).toBe(true);
  });

  it('guesses the length of a chapter that is not finished', () => {
    const book = makeBook();
    expect(fullLength(book, 0)).toBe(100);
    expect(fullLength(book, 0, track(0, 40, 'part'))).toBe(80);
    expect(fullLength(book, 0, track(0, 77))).toBe(77);
  });

  it('ignores damaged places', () => {
    expect(parsePlaces('nonsense')).toEqual({});
    const good = { chapter: 1, seconds: 2, fraction: 0.1, when: 5 };
    expect(parsePlaces(JSON.stringify({ a: good, b: { chapter: 'x' }, c: null }))).toEqual({ a: good });
  });
});

describe('one place for reading and listening', () => {
  const marked = (seconds: number, extra: Partial<Track> = {}): Track => ({ ...track(0, seconds, 'part'), marks: [[0, 0], [1, 10], [2, 30]], ...extra });

  it('plays from the start of the paragraph that was read', async () => {
    const p = phone();
    p.tracks.set(0, marked(60));
    p.player.open(p.book, 0, 0, false);
    await sleep();
    p.player.moveTo(0, 30, 2);
    expect(p.player.seconds).toBe(30);
    expect(p.saved).toEqual([]);
    p.player.play();
    await sleep();
    expect(p.audio.currentTime).toBeCloseTo(30, 0);
  });

  it('waits for audio that begins at the paragraph, and counts time from the start of the chapter', async () => {
    const p = phone();
    p.player.open(p.book, 0, 400, true, { block: 7, eye: true });
    await sleep();
    expect(p.player.waiting).toBe(true);
    expect(p.saved.at(-1)).toMatchObject({ block: 7, eye: true });
    await p.update(marked(20, { start: 7, offset: 390, skip: 0.6, share: 0.7, marks: [[7, 0], [8, 12]] }));
    await sleep();
    expect(p.player.waiting).toBe(false);
    await p.run(5);
    expect(p.audio.currentTime).toBeGreaterThan(4);
    expect(p.player.seconds).toBeCloseTo(390 + p.audio.currentTime, 1);
    p.player.skip(-15);
    expect(p.player.seconds).toBe(390);
    p.player.pause();
    expect(p.saved.at(-1)).toMatchObject({ block: 7, chapter: 0 });
    expect(p.saved.at(-1)!.eye).toBeFalsy();
  });
});
