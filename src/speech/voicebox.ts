/** The voice model, loaded when first needed, shared by everything that speaks, and restarted if it gets stuck. */
import { keep } from '../lib/local';
import { createEngine } from '../engine';
import { downloadModel } from '../engine/download';
import { modelById } from '../engine/models';
import type { Limits, TTSEngine } from '../engine/types';
import { tooShort } from '../lib/text';
import { MODEL_ID, type VoiceSettings, speakOptions } from '../voice/settings';
import { ToneFilter } from '../voice/tone';
import { speechLevel, trimSilence } from './finish';

export type OnProgress = (text: string, fraction?: number) => void;

/** Seconds without a sound before the model counts as stuck. It normally answers within three. */
const STUCK_AFTER = 45;
const LEVELS_KEY = 'epub-listener.levels';
/** Spoken once by each new voice, to learn how loud it is. */
const SAMPLE = 'The lamp was still burning when they reached the house. Nobody spoke, and the rain had almost stopped.';

/**
 * What to ask the phone for, and what to settle for if it refuses. The voice uses just under 200 MB however long the text.
 * iPhones set the whole amount aside at once, and are slow to take back what an earlier voice, or the app before a reload, had.
 * Two threads, because a third makes speech a quarter faster for a fifth more work, and it is fast enough without.
 */
const MB = 16; // In pages of 64 KB.
const LIMITS: Limits[] = [{ pages: 512 * MB, threads: 2 }, { pages: 320 * MB, threads: 2 }, { pages: 256 * MB, threads: 1 }];
/** How long to wait before each of those, so that memory can be handed back. */
const WAITS = [0, 1500, 4000];
/** After closing a voice, before loading another. */
const SETTLE = 700;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The phone would not give the voice the memory it needs. */
export class MemoryError extends Error {
  override message = 'Your phone is short of memory. Close this app fully by swiping it away, then open it again. Closing other apps helps too.';
}
const shortOfMemory = (error: unknown): boolean => /out of memory|bad_alloc|allocat|RangeError/i.test(String(error));

export interface Speech {
  pcm: Float32Array;
  /** True when words may be missing even after a second try. */
  doubtful: boolean;
}

export class Voicebox {
  #engine: Promise<TTSEngine> | null = null;
  #last: Promise<unknown> = Promise.resolve();
  rate = 24000;

  constructor(private readonly create: (limits: Limits) => TTSEngine = (limits) => createEngine(modelById(MODEL_ID), 'wasm', limits)) {}
  #closed = -Infinity;

  /** Download if needed, and load. */
  ready(signal: AbortSignal, onProgress: OnProgress = () => {}): Promise<TTSEngine> {
    if (!this.#engine) {
      const loading = (async () => {
        await downloadModel(modelById(MODEL_ID), (f) => f < 1 && onProgress('Downloading the voice', f), signal);
        onProgress('Loading the voice');
        const wait = this.#closed + SETTLE - performance.now();
        if (wait > 0) await pause(wait);
        for (const [i, limits] of LIMITS.entries()) {
          if (WAITS[i]) await pause(WAITS[i]);
          const engine = this.create(limits);
          try {
            await engine.load();
            this.rate = engine.sampleRate;
            return engine;
          } catch (error) {
            engine.dispose();
            if (!shortOfMemory(error)) throw new Error(`The voice model could not start. ${error instanceof Error ? error.message : error}`);
          }
        }
        throw new MemoryError();
      })();
      this.#engine = loading;
      loading.catch(() => {
        if (this.#engine === loading) this.#engine = null;
      });
    }
    return this.#engine;
  }

  /** Say something. Requests are answered one at a time, in order. */
  speak(text: string, settings: VoiceSettings, signal: AbortSignal): Promise<Speech> {
    const run = this.#last.then(() => this.#speak(text, settings, signal));
    this.#last = run.catch(() => {});
    return run;
  }

  async #speak(text: string, settings: VoiceSettings, signal: AbortSignal): Promise<Speech> {
    const letters = text.replace(/[^\p{L}\p{N}]/gu, '');
    let best = new Float32Array(0);
    let failure: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      signal.throwIfAborted();
      try {
        const pcm = await this.#once(await this.ready(signal), text, settings, signal);
        if (!pcm.every(Number.isFinite)) throw new Error('It made noise instead of speech.');
        if (!tooShort(letters, pcm.length / this.rate)) return { pcm, doubtful: false };
        if (pcm.length > best.length) best = pcm as Float32Array<ArrayBuffer>;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof MemoryError) throw error; // It has been tried enough already.
        failure = error;
      }
      this.release(); // A fresh start clears whatever went wrong.
    }
    if (best.length) return { pcm: best, doubtful: true };
    throw new Error(`The voice model failed twice in a row. ${failure instanceof Error ? failure.message : ''}`.trim());
  }

  async #once(engine: TTSEngine, text: string, settings: VoiceSettings, signal: AbortSignal): Promise<Float32Array> {
    const parts: Float32Array[] = [];
    let quiet = 0;
    // Counting ticks, not time: iOS pauses the app in the background, and that is not a fault.
    const watch = setInterval(() => ++quiet >= STUCK_AFTER && engine.dispose(), 1000);
    try {
      for await (const pcm of engine.speak(text, settings.voice, { ...speakOptions(settings), signal })) {
        parts.push(pcm);
        quiet = 0;
      }
    } finally {
      clearInterval(watch);
    }
    if (parts.length === 1) return parts[0];
    const out = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0));
    let at = 0;
    for (const part of parts) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  /** How loud a voice normally is. Measured once, then remembered. */
  async level(settings: VoiceSettings, signal: AbortSignal): Promise<number> {
    const key = JSON.stringify([settings.voice, settings.blend && settings.mix > 0 ? [settings.blend, settings.mix] : null, settings.warmth]);
    let known: Record<string, number> = {};
    try {
      known = JSON.parse(localStorage.getItem(LEVELS_KEY) ?? '{}') ?? {};
    } catch { /* Damaged: measure again. */ }
    if (known[key] > 0) return known[key];
    const { pcm } = await this.speak(SAMPLE, { ...settings, pace: 1, pause: 1 }, signal);
    const level = speechLevel(new ToneFilter(this.rate, settings.warmth).process(trimSilence(pcm, this.rate)), this.rate);
    keep(LEVELS_KEY, JSON.stringify({ ...known, [key]: level }));
    return level;
  }

  /** Hand the model's memory back. It loads again when next needed. */
  release(): void {
    if (this.#engine) this.#closed = performance.now();
    void this.#engine?.then((engine) => engine.dispose(), () => {});
    this.#engine = null;
  }
}
