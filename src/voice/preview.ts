/** Makes short samples for the studio, one at a time. */
import { createEngine } from '../engine';
import { downloadModel } from '../engine/download';
import { modelById } from '../engine/models';
import type { TTSEngine } from '../engine/types';
import { LoudnessMeter, toInt16, wavHeader } from '../lib/audio';
import { tooShort } from '../lib/text';
import { MODEL_ID, type VoiceSettings, speakOptions } from './settings';
import { ToneFilter } from './tone';

const PARAGRAPH_PAUSE_SECONDS = 0.6;
const KEEP = 6;

export type Progress = (text: string, fraction: number) => void;

export class PreviewMaker {
  #engine: Promise<TTSEngine> | null = null;
  #last: Promise<unknown> = Promise.resolve();
  /** Speech before the warmth control, so that moving that control is instant. */
  readonly #raw = new Map<string, Float32Array>();
  #rate = 24000;

  /** Settings that sound the same share a key. */
  static key(text: string, settings: VoiceSettings): string {
    return JSON.stringify([text, settings.voice, speakOptions(settings)]);
  }

  /** Make a sample. Call `signal`'s abort to give way to a newer one. */
  make(text: string, settings: VoiceSettings, signal: AbortSignal, onProgress: Progress): Promise<Blob> {
    const run = this.#last.then(async () => {
      signal.throwIfAborted();
      return this.#finish(await this.#speech(text, settings, signal, onProgress), settings);
    });
    this.#last = run.catch(() => {});
    return run;
  }

  async #speech(text: string, settings: VoiceSettings, signal: AbortSignal, onProgress: Progress): Promise<Float32Array> {
    const key = PreviewMaker.key(text, settings);
    const known = this.#raw.get(key);
    if (known) return known;
    const engine = await this.#load(signal, onProgress);
    const paragraphs = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    if (!paragraphs.length) throw new Error('There is no text to read.');
    const gap = new Float32Array(Math.round(PARAGRAPH_PAUSE_SECONDS * settings.pause * engine.sampleRate));
    const pieces: Float32Array[] = [];
    for (const [i, paragraph] of paragraphs.entries()) {
      onProgress('Making the sample', i / paragraphs.length);
      let samples = 0;
      for await (const pcm of engine.speak(paragraph, settings.voice, { ...speakOptions(settings), signal })) {
        pieces.push(pcm);
        samples += pcm.length;
      }
      // Only judge real sentences: "***" is rightly silent.
      const letters = paragraph.replace(/[^\p{L}\p{N}]/gu, '');
      if (tooShort(letters, samples / engine.sampleRate)) {
        this.release();
        throw new Error('The voice left out some of the words. Please try again.');
      }
      if (i < paragraphs.length - 1) pieces.push(gap);
    }
    const speech = new Float32Array(pieces.reduce((sum, p) => sum + p.length, 0));
    let offset = 0;
    for (const piece of pieces) {
      speech.set(piece, offset);
      offset += piece.length;
    }
    this.#raw.set(key, speech);
    for (const old of this.#raw.keys()) if (this.#raw.size > KEEP) this.#raw.delete(old);
    return speech;
  }

  /** Warmth, then the same loudness for every sample: a louder one always seems better. */
  #finish(speech: Float32Array, settings: VoiceSettings): Blob {
    const pcm = new ToneFilter(this.#rate, settings.warmth).process(speech);
    const meter = new LoudnessMeter(this.#rate);
    meter.add(pcm);
    if (meter.broken) throw new Error('The voice made noise instead of speech. Please try again.');
    return new Blob([wavHeader(pcm.length, this.#rate), toInt16(pcm, meter.gain())], { type: 'audio/wav' });
  }

  async #load(signal: AbortSignal, onProgress: Progress): Promise<TTSEngine> {
    const model = modelById(MODEL_ID);
    // iOS may have cleared the files while the app was closed. This is quick when they are there.
    await downloadModel(model, (f) => f < 1 && onProgress('Downloading the voice model', f), signal);
    if (!this.#engine) {
      onProgress('Loading the voice model', 0);
      const engine = createEngine(model, 'wasm');
      this.#engine = engine.load().then(() => {
        this.#rate = engine.sampleRate;
        return engine;
      });
      this.#engine.catch(() => {
        engine.dispose();
        this.#engine = null;
      });
    }
    return this.#engine;
  }

  /** Hand the model's memory back. It loads again when next needed. */
  release(): void {
    void this.#engine?.then((engine) => engine.dispose(), () => {});
    this.#engine = null;
  }
}
