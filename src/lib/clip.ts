import { toInt16, wavHeader } from './audio';
import { store } from './store';

const FLUSH_SECONDS = 10;

/** Saves audio as it arrives, so only about ten seconds is ever held in memory. */
export class ClipWriter {
  #parts = 0;
  #pending: Int16Array<ArrayBuffer>[] = [];
  #pendingSamples = 0;
  samples = 0;

  constructor(
    private readonly key: string,
    private readonly sampleRate: number,
    private readonly gain = 1,
  ) {}

  get seconds(): number {
    return this.samples / this.sampleRate;
  }

  async add(pcm: Float32Array): Promise<void> {
    this.#pending.push(toInt16(pcm, this.gain));
    this.#pendingSamples += pcm.length;
    this.samples += pcm.length;
    if (this.#pendingSamples >= FLUSH_SECONDS * this.sampleRate) await this.#flush();
  }

  async #flush(): Promise<void> {
    if (!this.#pending.length) return;
    const blob = new Blob(this.#pending);
    this.#pending = [];
    this.#pendingSamples = 0;
    await store.set('audio', `${this.key}/${this.#parts++}`, blob);
  }

  async finish(): Promise<Clip> {
    await this.#flush();
    return { key: this.key, parts: this.#parts, samples: this.samples, sampleRate: this.sampleRate, gain: 1 };
  }
}

export interface Clip {
  key: string;
  parts: number;
  samples: number;
  sampleRate: number;
  /** Volume change still to be applied when the clip is played. */
  gain: number;
}

export const clipSeconds = (clip: Clip): number => clip.samples / clip.sampleRate;

/** Assemble a playable file from the saved pieces. */
export async function clipToWav(clip: Clip): Promise<Blob> {
  const parts: BlobPart[] = [wavHeader(clip.samples, clip.sampleRate)];
  for (let i = 0; i < clip.parts; i++) {
    const blob = await store.get<Blob>('audio', `${clip.key}/${i}`);
    if (!blob) throw new Error('Part of this recording is missing. iOS may have cleared it.');
    if (clip.gain === 1) parts.push(blob);
    else {
      const samples = new Int16Array(await blob.arrayBuffer());
      for (let j = 0; j < samples.length; j++) samples[j] = Math.max(-32768, Math.min(32767, samples[j] * clip.gain));
      parts.push(samples);
    }
  }
  return new Blob(parts, { type: 'audio/wav' });
}

export const deleteClip = (key: string) => store.delete('audio', IDBKeyRange.bound(`${key}/`, `${key}/\uffff`));
