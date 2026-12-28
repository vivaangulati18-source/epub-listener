/** Works through a queue of chapters, turning each into audio. */
import { CheckedEncoder } from '../audio/encoder';
import { type Book, openBook } from '../books/shelf';
import { timeOf } from '../books/marks';
import { FullError } from '../lib/store';
import { LostAudio, type Track, type Voices, finishTrack, listTracks, removeTrack, saveEmpty, savePiece } from '../books/tracks';
import { isDownloaded } from '../engine/download';
import { modelById } from '../engine/models';
import { keepAwake } from '../ui/wake-lock';
import { loadLibrary } from '../voice/library';
import { MODEL_ID, PLAIN, sameSettings } from '../voice/settings';
import { Finisher } from './finish';
import { narrate } from './narrate';
import { fingerprint, planChapter } from './plan';
import { loadWords } from './words';
import { Voicebox } from './voicebox';

export interface Job {
  book: Book;
  chapter: number;
  /** The listener is at this chapter or the one before it, so it is made even if the audio limit is reached. */
  needed?: boolean;
  /** Begin with this paragraph, leaving out what comes before, unless there is already audio for it. */
  start?: number;
}

export interface Work extends Job {
  stage: string;
  /** How much of the chapter is spoken, from 0 to 1. */
  fraction: number;
  /** Seconds of audio made per second, or 0 when not known yet. */
  speed: number;
  /** Seconds until the chapter is ready, or null. */
  left: number | null;
}

const KEEP_LOADED_MS = 180_000;

/** The voices as chosen now. */
export function currentVoices(): Voices {
  const library = loadLibrary();
  const find = (id: string | null) => library.voices.find((v) => v.id === id)?.settings ?? null;
  const narrator = find(library.narrator) ?? PLAIN;
  const dialogue = find(library.dialogue);
  return { narrator, dialogue: dialogue && !sameSettings(dialogue, narrator) ? dialogue : null };
}

export class Preparer {
  queue: Job[] = [];
  work: Work | null = null;
  /** Why it stopped, when that was not the user's doing. */
  problem: string | null = null;
  readonly voicebox = new Voicebox();
  onchange: () => void = () => {};
  /** Makes room before a chapter is begun. Throws, with the reason, if it cannot. */
  room: (job: Job, urgent?: boolean) => Promise<void> = async () => {};
  /** Called whenever a chapter's saved audio changes. */
  ontrack: (bookId: string, track: Track) => void = () => {};
  #stop: AbortController | null = null;
  /** Ends only the chapter being made, to let a more urgent one go first. */
  #yield: AbortController | null = null;
  #idle: ReturnType<typeof setTimeout> | undefined;

  has(bookId: string, chapter: number): boolean {
    return [this.work, ...this.queue].some((j) => j?.book.id === bookId && j.chapter === chapter);
  }

  add(book: Book, chapters: number[], needed = false, start?: number): void {
    this.problem = null;
    for (const chapter of chapters) {
      const queued = this.queue.find((j) => j.book.id === book.id && j.chapter === chapter);
      if (queued) {
        queued.needed ||= needed;
        queued.start ??= start;
      } else if (!this.has(book.id, chapter)) this.queue.push({ book, chapter, needed, start });
    }
    if (!this.#stop && this.queue.length) void this.#run();
    this.onchange();
  }

  /** Make this chapter before anything else: someone is waiting to hear it. */
  urgent(book: Book, chapter: number, start?: number): void {
    const { work } = this;
    const same = work?.book.id === book.id && work.chapter === chapter;
    if (same && (start === undefined || work.start === start)) return;
    this.queue = this.queue.filter((j) => j.book.id !== book.id || j.chapter !== chapter);
    if (work && !same) this.queue.unshift({ book: work.book, chapter: work.chapter, needed: work.needed, start: work.start });
    this.queue.unshift({ book, chapter, needed: true, start });
    this.problem = null;
    if (this.#stop) this.#yield?.abort(new DOMException('Something more urgent', 'AbortError'));
    else void this.#run();
    this.onchange();
  }

  /** Load the voice before it is needed, so that the first sound comes sooner. Never starts a download. */
  async warm(): Promise<void> {
    if (this.#stop || !(await isDownloaded(modelById(MODEL_ID)).catch(() => false)) || this.#stop) return;
    clearTimeout(this.#idle);
    const { signal } = new AbortController();
    try {
      await this.voicebox.ready(signal);
      const { narrator, dialogue } = currentVoices();
      for (const voice of [narrator, dialogue]) if (voice && !this.#stop) await this.voicebox.level(voice, signal);
    } catch { /* It will be tried again, and explained, when it is really needed. */ }
    if (!this.#stop) this.#idle = setTimeout(() => this.voicebox.release(), KEEP_LOADED_MS);
  }

  /** Stop at once. What is already saved is kept. */
  async stop(): Promise<void> {
    this.queue = [];
    this.#stop?.abort(new DOMException('Stopped', 'AbortError'));
    await this.#running;
  }
  #running: Promise<void> = Promise.resolve();

  #run(): Promise<void> {
    const stop = new AbortController();
    this.#stop = stop;
    clearTimeout(this.#idle);
    keepAwake(true);
    this.#running = (async () => {
      try {
        for (let job = this.queue.shift(); job; job = this.queue.shift()) {
          this.work = { ...job, stage: 'Opening the chapter', fraction: 0, speed: 0, left: null };
          this.onchange();
          const mine = (this.#yield = new AbortController());
          stop.signal.addEventListener('abort', () => mine.abort(stop.signal.reason), { once: true });
          try {
            await this.room(job);
          } catch (error) {
            // No room for extras. What the listener needs next is still made.
            this.problem = error instanceof Error ? error.message : 'There is no room for more audio.';
            this.queue = this.queue.filter((j) => j.needed);
            continue;
          }
          const { work } = this;
          await this.#prepare(work, mine.signal).catch(async (error) => {
            if (mine.signal.aborted && !stop.signal.aborted) return;
            if (error instanceof LostAudio) await removeTrack(job!.book.id, job!.chapter); // Start this chapter again.
            else if (error instanceof FullError) await this.room(job!, true); // Delete what has been heard, then carry on.
            else throw error;
            await this.#prepare(work, mine.signal);
          }).catch((error) => {
            if (!mine.signal.aborted || stop.signal.aborted) throw error;
          });
        }
      } catch (error) {
        this.queue = [];
        if (!stop.signal.aborted) this.problem = error instanceof Error && error.message ? error.message : 'Something unexpected went wrong.';
      } finally {
        this.#stop = null;
        this.work = null;
        keepAwake(false);
        this.#idle = setTimeout(() => this.voicebox.release(), KEEP_LOADED_MS);
        this.onchange();
      }
    })();
    return this.#running;
  }

  async #prepare(work: Work, signal: AbortSignal): Promise<void> {
    const { book, chapter, start } = work;
    const started = performance.now();
    const blocks = await (await openBook(book)).text(book.chapters[chapter]);
    const words = loadWords();
    const plan = (voices: Voices) => planChapter(blocks, { twoVoices: !!voices.dialogue, words });

    let saved = (await listTracks(book.id)).find((t) => t.chapter === chapter);
    signal.throwIfAborted();
    if (saved && start !== undefined && (saved.start ?? 0) !== start && timeOf(saved, start) === undefined) saved = undefined;
    if (saved?.state === 'done') return;
    // A half-made chapter keeps the voices it began with. If its words have changed, it has to start again.
    let voices = saved?.voices ?? currentVoices();
    let units = plan(voices);
    let track = saved;
    if (!track || track.plan !== fingerprint(units)) {
      await removeTrack(book.id, chapter);
      voices = currentVoices();
      units = plan(voices);
      track = {
        chapter, state: 'part', plan: fingerprint(units), voices, codec: 'aac', rate: 0,
        units: units.length, next: 0, pieces: 0, seconds: 0, bytes: 0, spent: 0, firstSound: 0, doubts: 0,
      };
      if (start && units.length) {
        const wanted = units.findIndex((u) => u.block >= start);
        const next = wanted < 0 ? units.findIndex((u) => u.block === units[units.length - 1].block) : wanted;
        const letters = (list: typeof units) => list.reduce((sum, u) => sum + u.text.length, 0);
        const skip = letters(units.slice(0, next)) / letters(units);
        if (next) Object.assign(track, { start, next, skip, offset: (skip * book.chapters[chapter].words) / 3 });
      }
    }
    const update = (change: Partial<Work>) => {
      Object.assign(work, change);
      this.onchange();
    };

    if (track.next < units.length) {
      await this.voicebox.ready(signal, (stage, fraction) => update({ stage: fraction === undefined ? stage : `${stage}: ${Math.round(fraction * 100)}%` }));
      const { rate } = this.voicebox;
      track.rate ||= rate;
      if (track.rate !== rate) throw new Error('This chapter was begun with a different voice model. Delete its audio and make it again.');
      const finisher = async (settings: typeof voices.narrator) => {
        update({ stage: 'Tuning the volume' });
        return new Finisher(rate, settings, await this.voicebox.level(settings, signal));
      };
      const narrator = await finisher(voices.narrator);
      const dialogue = voices.dialogue ? await finisher(voices.dialogue) : narrator;

      const letters = units.reduce<number[]>((sums, u) => [...sums, (sums[sums.length - 1] ?? 0) + u.text.length], []);
      const total = letters[letters.length - 1];
      const from = track.next ? letters[track.next - 1] : 0;
      const start = performance.now();
      let made = 0;
      update({ stage: 'Reading aloud', fraction: from / total });
      await narrate({
        units, track, signal,
        encoder: new CheckedEncoder(track.pieces ? track.codec : undefined),
        speak: async (unit) => {
          const inDialogue = unit.dialogue && voices.dialogue;
          const { pcm, doubtful } = await this.voicebox.speak(unit.text, inDialogue ? voices.dialogue! : voices.narrator, signal);
          const finished = (inDialogue ? dialogue : narrator).finish(pcm, unit.pause);
          made += finished.length / rate;
          return { pcm: finished, doubtful };
        },
        save: async (next, frames) => {
          next.firstSound ||= performance.now() - started;
          next.share = letters[next.next - 1] / total;
          await savePiece(book.id, next, frames);
          this.ontrack(book.id, { ...next });
        },
        onProgress: (spoken) => {
          const passed = (performance.now() - start) / 1000;
          const now = letters[spoken - 1];
          update({ fraction: now / total, speed: made / passed, left: now > from ? (passed / (now - from)) * (total - now) : null });
        },
      });
    }
    signal.throwIfAborted();
    if (units.length) {
      update({ stage: 'Saving the chapter', fraction: 1, left: null });
      this.ontrack(book.id, await finishTrack(book.id, track));
    } else {
      const empty: Track = { ...track, state: 'done' };
      await saveEmpty(book.id, empty);
      this.ontrack(book.id, empty);
    }
  }
}
