/** Makes short samples for the studio, one at a time. */
import { LoudnessMeter, toInt16, wavHeader } from '../lib/audio';
import type { Voicebox } from '../speech/voicebox';
import { type VoiceSettings, speakOptions } from './settings';
import { ToneFilter } from './tone';

const PARAGRAPH_PAUSE_SECONDS = 0.6;
const KEEP = 6;

export type Progress = (text: string, fraction: number) => void;

export class PreviewMaker {
  #last: Promise<unknown> = Promise.resolve();
  /** Speech before the warmth control, so that moving that control is instant. */
  readonly #raw = new Map<string, Float32Array>();

  /** The voice is shared with the chapters being made: they take turns, a sentence at a time. */
  constructor(private readonly voicebox: Pick<Voicebox, 'ready' | 'speak' | 'rate'>) {}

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
    // Stopping a sample must not stop the voice from loading, as a chapter may be waiting for it too.
    const stopped = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    await Promise.race([stopped, this.voicebox.ready(new AbortController().signal, (stage, fraction = 0) => onProgress(stage, fraction))]);
    const { rate } = this.voicebox;
    const paragraphs = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    if (!paragraphs.length) throw new Error('There is no text to read.');
    const gap = new Float32Array(Math.round(PARAGRAPH_PAUSE_SECONDS * settings.pause * rate));
    const pieces: Float32Array[] = [];
    for (const [i, paragraph] of paragraphs.entries()) {
      onProgress('Making the sample', i / paragraphs.length);
      const { pcm, doubtful } = await this.voicebox.speak(paragraph, settings, signal);
      signal.throwIfAborted();
      if (doubtful) throw new Error('The voice left out some of the words. Please try again.');
      pieces.push(pcm);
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
    const pcm = new ToneFilter(this.voicebox.rate, settings.warmth).process(speech);
    const meter = new LoudnessMeter(this.voicebox.rate);
    meter.add(pcm);
    if (meter.broken) throw new Error('The voice made noise instead of speech. Please try again.');
    return new Blob([wavHeader(pcm.length, this.voicebox.rate), toInt16(pcm, meter.gain())], { type: 'audio/wav' });
  }
}
