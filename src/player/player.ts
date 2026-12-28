/**
 * Plays a book through one ordinary <audio> element. A finished chapter is a single file, so once it
 * is playing iOS needs nothing from this code, even with the screen locked. A chapter still being
 * made is played from the pieces so far, and swapped for a longer file whenever it reaches a pause.
 */
import type { Book } from '../books/shelf';
import type { Track } from '../books/tracks';
import { silentWav } from '../lib/audio';

export interface Place {
  chapter: number;
  seconds: number;
  /** How far through the chapter, from 0 to 1. */
  fraction: number;
}

export interface PlayerSetup {
  audio: HTMLAudioElement;
  track(book: Book, chapter: number): Track | undefined;
  /** The sound made so far, and where its pieces end, in seconds. */
  open(book: Book, track: Track): Promise<{ file: Blob; ends: number[] }>;
  /** Make sure this chapter, and the one after it, are being made. */
  prepare(book: Book, chapter: number): void;
  save(book: Book, place: Place): void;
  /** A chapter has been heard to its end, and the next one is about to begin. */
  finished?(book: Book, chapter: number): void;
}

interface Source {
  chapter: number;
  done: boolean;
  seconds: number;
  ends: number[];
  url: string;
}

export type Sleep = { until: number } | 'chapter' | null;

const SAVE_EVERY_MS = 4000;
/** The silence a piece ends with is about this long, so a swap in it is not heard. */
const PAUSE = 0.5;

export const nextIncluded = (book: Book, after: number): number => book.chapters.findIndex((c, i) => i > after && c.include);

/** How long a chapter will be once it is finished: exact when it is, a good guess before. */
export function fullLength(book: Book, chapter: number, track?: Track): number {
  if (track?.state === 'done') return track.seconds;
  const share = track?.share ?? 0;
  if (track && share > 0.02) return track.seconds / share;
  return (book.chapters[chapter]?.words ?? 0) / 3;
}

export class Player {
  book: Book | null = null;
  chapter = 0;
  /** True while the user wants sound, even if some still has to be made. */
  playing = false;
  /** True when it has caught up with the voice, or has nothing to play yet. */
  waiting = false;
  /** Something the user should know, such as why it stopped. */
  message = '';
  sleep: Sleep = null;
  rate = 1;
  onchange: () => void = () => {};

  #source: Source | null = null;
  /** The next thing to play, ready beforehand so that switching is immediate. */
  #spare: Source | null = null;
  #sparing = '';
  #at = 0;
  #settling = false;
  #turn = 0;
  #savedAt = 0;
  #unlocked = false;
  /** Where the file last failed. Failing there again means it is no use trying. */
  #failedAt: number | null = null;
  #early: ReturnType<typeof setTimeout> | undefined;
  #sleepTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly setup: PlayerSetup) {
    const { audio } = setup;
    const on = (type: string, run: () => void) => audio.addEventListener(type, () => this.#source && run());
    on('loadedmetadata', () => this.#settle());
    on('timeupdate', () => this.#tick());
    on('ended', () => this.#advance(false));
    on('playing', () => {
      this.playing = true;
      this.waiting = false;
      this.message = '';
      this.onchange();
    });
    on('pause', () => {
      // Also happens at the end of a file and when changing files, which are not the user's doing.
      if (this.#settling || audio.ended) return;
      this.playing = false;
      this.#save();
      this.onchange();
    });
    on('error', () => {
      if (this.#failedAt !== null && Math.abs(this.#at - this.#failedAt) < 10) return this.#halt(`This chapter would not play (${audio.error?.message || `code ${audio.error?.code}`}).`);
      this.#failedAt = this.#at; // iOS sometimes lets go of a file in the background. Open it once more.
      this.#drop();
      void this.#load();
    });
  }

  // -------------------------------------------------------------- what the buttons do

  get seconds(): number {
    return this.#source && !this.#settling ? this.setup.audio.currentTime : this.#at;
  }

  get track(): Track | undefined {
    return this.book ? this.setup.track(this.book, this.chapter) : undefined;
  }

  get length(): number {
    return this.book ? Math.max(fullLength(this.book, this.chapter, this.track), this.#source?.seconds ?? 0) : 0;
  }

  /** Go to a place in a book. Call from a tap when `play` is true. */
  open(book: Book, chapter: number, seconds = 0, play = true): void {
    if (this.book) this.#save();
    this.#drop();
    this.book = book;
    this.chapter = chapter;
    this.#at = Math.max(0, seconds);
    this.#failedAt = null;
    this.message = '';
    if (play) this.play();
    else {
      this.playing = false;
      void this.#load();
      this.onchange();
    }
  }

  play(): void {
    if (!this.book) return;
    const { audio } = this.setup;
    this.playing = true;
    this.message = '';
    this.#failedAt = null;
    this.#save(); // First, so that making room knows which chapters are behind.
    this.setup.prepare(this.book, this.chapter);
    if (this.#source && !audio.error) {
      if (this.#spare?.chapter === this.chapter && this.#spare.done && !this.#source.done) this.#attach(this.#spare, this.seconds);
      else if (audio.ended) this.#advance(false);
      else this.#start();
    } else {
      this.#unlock();
      void this.#load();
    }
    this.onchange();
  }

  pause(): void {
    this.playing = false;
    this.waiting = false;
    this.#at = this.seconds;
    this.setup.audio.pause();
    this.#save();
    this.onchange();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(seconds: number): void {
    // A longer version may be waiting for a pause to take over. If the jump needs it, use it now.
    const longer = this.#source && this.#spare?.chapter === this.chapter && seconds > this.#source.seconds - 0.3 ? this.#spare : null;
    const available = longer?.seconds ?? this.#source?.seconds ?? this.track?.seconds ?? 0;
    this.#at = Math.max(0, Math.min(seconds, Math.max(0, available - 0.3)));
    if (longer) this.#attach(longer, this.#at);
    else if (this.#source && !this.#settling) this.setup.audio.currentTime = this.#at;
    this.#save();
    this.onchange();
  }

  skip(seconds: number): void {
    this.seek(this.seconds + seconds);
  }

  setRate(rate: number): void {
    this.rate = rate;
    this.#applyRate();
    this.onchange();
  }

  setSleep(choice: number | 'chapter' | null): void {
    clearTimeout(this.#sleepTimer);
    this.sleep = typeof choice === 'number' ? { until: Date.now() + choice * 60_000 } : choice;
    if (typeof choice === 'number') this.#sleepTimer = setTimeout(() => this.#checkSleep(), choice * 60_000 + 50);
    this.onchange();
  }

  /** Let go of a book, or of one chapter whose audio is being deleted. */
  forget(book: Book, chapter?: number): void {
    if (this.#spare && this.book === book && (chapter === undefined || chapter === this.#spare.chapter)) this.#dropSpare();
    if (this.book !== book || chapter !== undefined && chapter !== this.chapter) return;
    this.pause();
    this.#drop();
    if (chapter === undefined) this.book = null;
    this.onchange();
  }

  /** The saved audio of a chapter has changed. */
  trackChanged(book: Book, track: Track): void {
    if (book !== this.book) return;
    if (track.chapter === this.chapter && this.waiting && this.playing) void this.#load();
    else this.#plan();
    this.onchange();
  }

  /** Call when the app is about to be hidden or closed. */
  hiding(): void {
    this.#save();
    // With the screen locked there may be no chance to change files later, so do it now.
    const spare = this.#spare;
    if (this.playing && !this.#settling && spare?.done && spare.chapter === this.chapter && !this.#source?.done) this.#attach(spare, this.seconds);
  }

  // -------------------------------------------------------------- inner workings

  #save(): void {
    if (!this.book) return;
    this.#savedAt = Date.now();
    const seconds = this.seconds;
    this.setup.save(this.book, { chapter: this.chapter, seconds, fraction: Math.min(1, this.length ? seconds / this.length : 0) });
  }

  /** iOS only lets a player start by itself later if a tap has started it once. */
  #unlock(): void {
    if (this.#unlocked) return;
    this.#unlocked = true;
    const { audio } = this.setup;
    audio.src = URL.createObjectURL(new Blob([silentWav()], { type: 'audio/wav' }));
    audio.play().catch(() => {});
  }

  #dropSpare(): void {
    if (this.#spare) URL.revokeObjectURL(this.#spare.url);
    this.#spare = null;
  }

  #drop(): void {
    this.#turn++;
    clearTimeout(this.#early);
    this.#dropSpare();
    this.waiting = false;
    if (!this.#source) return;
    const { url } = this.#source;
    this.#source = null;
    this.#settling = false;
    this.setup.audio.pause();
    URL.revokeObjectURL(url);
  }

  #halt(message: string): void {
    this.#save();
    this.playing = false;
    this.waiting = false;
    this.message = message;
    this.onchange();
  }

  async #make(chapter: number): Promise<Source | null> {
    const book = this.book!;
    for (let attempt = 0; ; attempt++) {
      const track = this.setup.track(book, chapter);
      if (!track?.pieces) return null;
      try {
        const { file, ends } = await this.setup.open(book, track);
        return { chapter, done: track.state === 'done', seconds: track.seconds, ends, url: URL.createObjectURL(file) };
      } catch (error) {
        // The pieces are deleted when a chapter is finished. If that just happened, use the finished file.
        if (attempt || this.setup.track(book, chapter) === track) throw error;
      }
    }
  }

  /** Open the current chapter at the current place, or wait for enough of it to be made. */
  async #load(): Promise<void> {
    const turn = ++this.#turn;
    const { track } = this;
    if (track?.state === 'done' && !track.pieces) return this.#next(); // Nothing to read in it.
    if (!track || track.state === 'part' && track.seconds <= this.#at + 0.05) {
      this.waiting = this.playing;
      return this.onchange();
    }
    try {
      const source = await this.#make(this.chapter);
      if (turn !== this.#turn) return void (source && URL.revokeObjectURL(source.url));
      if (source) return this.#attach(source, this.#at);
      this.waiting = this.playing; // Its audio was lost, and is being made again.
      this.onchange();
    } catch (error) {
      if (turn === this.#turn) this.#halt(error instanceof Error ? error.message : 'This chapter could not be opened.');
    }
  }

  #attach(source: Source, at: number): void {
    clearTimeout(this.#early);
    this.#turn++;
    const old = this.#source;
    if (source === this.#spare) this.#spare = null;
    this.#source = source;
    this.#at = at;
    this.#settling = true;
    this.waiting = false;
    const { audio } = this.setup;
    audio.src = source.url;
    if (old) URL.revokeObjectURL(old.url);
    if (this.playing) this.#start();
    else audio.load();
    this.onchange();
  }

  /** The file is open: move to the right place before any sound comes out. */
  #settle(): void {
    if (!this.#settling) return;
    const { audio } = this.setup;
    this.#applyRate();
    if (this.#at > 0) audio.currentTime = Math.min(this.#at, Math.max(0, this.#source!.seconds - 0.05));
    this.#settling = false;
    this.onchange();
  }

  #applyRate(): void {
    const { audio } = this.setup;
    audio.preservesPitch = true;
    audio.defaultPlaybackRate = this.rate;
    audio.playbackRate = this.rate;
  }

  #start(): void {
    this.setup.audio.play().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError' || !this.playing) return;
      if (this.setup.audio.error) return; // The error event deals with it.
      this.#halt('iOS paused the sound. Tap play to carry on.');
    });
  }

  #tick(): void {
    if (this.#settling) return;
    this.#at = this.setup.audio.currentTime;
    if (this.playing && Date.now() - this.#savedAt >= SAVE_EVERY_MS) this.#save();
    this.#checkSleep();
    this.#plan();
    this.onchange();
  }

  #checkSleep(): void {
    if (!this.sleep || this.sleep === 'chapter' || Date.now() < this.sleep.until) return;
    this.sleep = null;
    clearTimeout(this.#sleepTimer);
    if (this.playing) this.pause();
    this.message = 'The sleep timer stopped the book here.';
    this.onchange();
  }

  /** Get whatever comes next ready, and change over during a silence. */
  #plan(): void {
    const source = this.#source;
    if (!source || !this.book || this.#settling) return;
    const now = this.setup.audio.currentTime;
    const left = source.seconds - now;
    const { track } = this;
    if (!source.done && track && (track.seconds > source.seconds || track.state === 'done')) {
      if (track.state === 'done' || left < 10) this.#prepareSpare(this.chapter, track);
      const spare = this.#spare;
      if (spare?.done && spare.chapter === this.chapter && this.playing && source.ends.some((end) => now > end - PAUSE && now < end - 0.1)) {
        return this.#attach(spare, now);
      }
    } else if (source.done && left < 90) {
      const next = nextIncluded(this.book, this.chapter);
      const following = next < 0 ? undefined : this.setup.track(this.book, next);
      if (following?.pieces) this.#prepareSpare(next, following);
    }
    if (this.playing && left < 1.5 * this.rate && this.#spare && this.sleep !== 'chapter') {
      clearTimeout(this.#early);
      // iOS is more willing to start the next file while this one is still sounding.
      this.#early = setTimeout(() => this.#advance(true), Math.max(0, ((left - 0.2) / this.rate) * 1000));
    }
  }

  #prepareSpare(chapter: number, track: Track): void {
    const spare = this.#spare;
    if (spare?.chapter === chapter && spare.seconds === track.seconds && spare.done === (track.state === 'done')) return;
    const key = [chapter, track.seconds, track.state].join();
    if (this.#sparing === key) return;
    this.#sparing = key;
    const book = this.book;
    void this.#make(chapter).then((made) => {
      if (!made) return;
      const wanted = book === this.book && this.#source && (chapter === this.chapter ? !this.#source.done : chapter === nextIncluded(book!, this.chapter));
      if (!wanted) return URL.revokeObjectURL(made.url);
      this.#dropSpare();
      this.#spare = made;
    }, () => {}).finally(() => {
      if (this.#sparing === key) this.#sparing = '';
    });
  }

  /** The current file is over, or within a moment of it when `early`. */
  #advance(early: boolean): void {
    const source = this.#source;
    if (!source || !this.book || this.#settling) return;
    const spare = this.#spare;
    if (early) {
      const left = source.seconds - this.setup.audio.currentTime;
      const useful = spare && (source.done ? spare.chapter !== this.chapter : spare.chapter === this.chapter);
      if (!this.playing || !useful || left > 0.45) return;
    }
    this.#at = source.seconds;
    const { track } = this;
    if (!source.done && !(track?.state === 'done' && track.seconds <= source.seconds + 0.05)) {
      // Caught up with a chapter that is still being made.
      if (spare?.chapter === this.chapter && spare.seconds > source.seconds) return this.#attach(spare, source.seconds);
      return void this.#load();
    }
    this.#next();
  }

  #next(): void {
    const book = this.book!;
    const next = nextIncluded(book, this.chapter);
    const spare = this.#spare;
    if (next < 0) {
      this.#at = this.length;
      this.setup.save(book, { chapter: this.chapter, seconds: this.length, fraction: 1 });
      this.playing = false;
      this.waiting = false;
      this.sleep = null;
      this.message = 'You have reached the end of the book.';
      return this.onchange();
    }
    const heard = this.chapter;
    const stop = this.sleep === 'chapter';
    if (stop) {
      this.sleep = null;
      this.playing = false;
    }
    this.chapter = next;
    this.#at = 0;
    if (spare?.chapter === next) this.#attach(spare, 0);
    else {
      // Let go of the old chapter without pausing it, so iOS still counts the app as playing.
      if (this.#source) URL.revokeObjectURL(this.#source.url);
      this.#source = null;
      this.#settling = false;
      void this.#load();
    }
    this.#save();
    this.setup.finished?.(book, heard);
    if (stop) this.message = 'The sleep timer stopped the book at the end of the chapter.';
    else this.setup.prepare(book, next);
    this.onchange();
  }
}
