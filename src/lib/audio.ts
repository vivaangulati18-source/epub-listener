/** Convert to 16-bit, applying a volume change on the way. */
export function toInt16(pcm: Float32Array, gain = 1): Int16Array<ArrayBuffer> {
  const out = new Int16Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = Math.max(-1, Math.min(1, pcm[i] * gain)) * 32767;
  return out;
}

/** The 44 bytes that go in front of raw 16-bit mono samples to make a .wav file. */
export function wavHeader(samples: number, sampleRate: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(44));
  const tag = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples * 2, true);
  return view.buffer as ArrayBuffer;
}

/**
 * Measures speech loudness as it streams past, ignoring pauses. Louder voices sound "better"
 * in listening tests, so every clip is brought to the same level before it is judged.
 */
export class LoudnessMeter {
  readonly #block: number;
  readonly #powers: number[] = [];
  #sum = 0;
  #count = 0;
  peak = 0;
  /** True if any sample was not a real number: a sign that the model misbehaved. */
  broken = false;

  constructor(sampleRate: number) {
    this.#block = Math.round(sampleRate * 0.4);
  }

  add(pcm: Float32Array): void {
    for (const x of pcm) {
      if (!Number.isFinite(x)) {
        this.broken = true;
        continue;
      }
      this.peak = Math.max(this.peak, Math.abs(x));
      this.#sum += x * x;
      if (++this.#count === this.#block) {
        this.#powers.push(this.#sum / this.#count);
        this.#sum = this.#count = 0;
      }
    }
  }

  /** Average speech level, 0 when there is only silence. */
  get level(): number {
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const audible = this.#powers.filter((p) => p > 1e-5);
    const threshold = mean(audible) / 10;
    return Math.sqrt(mean(audible.filter((p) => p > threshold)));
  }

  /** The volume change that brings this audio to `target` without clipping. */
  gain(target = 0.09): number {
    return this.level > 0 ? Math.min(target / this.level, 0.97 / this.peak) : 1;
  }
}

/** A tenth of a second of nothing. Playing it in response to a tap lets iOS play real sound later. */
export function silentWav(seconds = 0.1): ArrayBuffer {
  const size = Math.round(seconds * 8000) * 2;
  const bytes = new Uint8Array(44 + size);
  const view = new DataView(bytes.buffer);
  [0x46464952, 36 + size, 0x45564157, 0x20746d66, 16, 0x00010001, 8000, 16000, 0x00100002, 0x61746164, size]
    .forEach((word, i) => view.setUint32(i * 4, word, true));
  return bytes.buffer;
}
