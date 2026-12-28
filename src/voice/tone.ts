/** Warmth: a gentle equaliser and "s" softener, applied while the audio is made. */

/** One second-order filter, from the widely used Audio EQ Cookbook (R. Bristow-Johnson). */
class Biquad {
  #x1 = 0; #x2 = 0; #y1 = 0; #y2 = 0;
  private constructor(private readonly c: number[]) {}

  static shelf(type: 'low' | 'high', rate: number, hz: number, db: number): Biquad {
    const A = 10 ** (db / 40);
    const w = (2 * Math.PI * hz) / rate;
    const cos = Math.cos(w) * (type === 'low' ? 1 : -1);
    const alpha = (Math.sin(w) / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    const flip = type === 'low' ? 1 : -1;
    const a0 = A + 1 + (A - 1) * cos + k;
    return new Biquad([
      (A * (A + 1 - (A - 1) * cos + k)) / a0,
      (flip * 2 * A * (A - 1 - (A + 1) * cos)) / a0,
      (A * (A + 1 - (A - 1) * cos - k)) / a0,
      (flip * -2 * (A - 1 + (A + 1) * cos)) / a0,
      (A + 1 + (A - 1) * cos - k) / a0,
    ]);
  }

  static highPass(rate: number, hz: number): Biquad {
    const w = (2 * Math.PI * hz) / rate;
    const alpha = Math.sin(w) / Math.SQRT2;
    const a0 = 1 + alpha;
    const b = (1 + Math.cos(w)) / 2 / a0;
    return new Biquad([b, -2 * b, b, (-2 * Math.cos(w)) / a0, (1 - alpha) / a0]);
  }

  step(x: number): number {
    const [b0, b1, b2, a1, a2] = this.c;
    const y = b0 * x + b1 * this.#x1 + b2 * this.#x2 - a1 * this.#y1 - a2 * this.#y2;
    this.#x2 = this.#x1;
    this.#x1 = x;
    this.#y2 = this.#y1;
    this.#y1 = y;
    return y;
  }
}

/** Remembers its state between pieces, so joins between them stay smooth. */
export class ToneFilter {
  readonly #low: Biquad;
  readonly #high: Biquad;
  readonly #hiss: Biquad;
  readonly #soften: number;
  readonly #fast: number;
  readonly #slow: number;
  #hissLevel = 0;
  #level = 0;

  constructor(rate: number, private readonly warmth: number) {
    const w = Math.max(-1, Math.min(1, warmth));
    this.#low = Biquad.shelf('low', rate, 220, w > 0 ? 3 * w : 1.5 * w);
    this.#high = Biquad.shelf('high', rate, 4500, w > 0 ? -6 * w : -4 * w);
    this.#hiss = Biquad.highPass(rate, 5000);
    // Brightening lifts "s" sounds too, so they are held back a little there as well.
    this.#soften = w > 0 ? w : -0.5 * w;
    this.#fast = 1 - Math.exp(-1 / (rate * 0.002));
    this.#slow = 1 - Math.exp(-1 / (rate * 0.03));
  }

  process(pcm: Float32Array): Float32Array {
    if (this.warmth === 0) return pcm;
    const out = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) {
      const x = this.#high.step(this.#low.step(pcm[i]));
      const hiss = this.#hiss.step(x);
      const h = Math.abs(hiss);
      this.#hissLevel += (h - this.#hissLevel) * (h > this.#hissLevel ? this.#fast : this.#slow);
      this.#level += (Math.abs(x) - this.#level) * this.#slow;
      // An "s" is a moment when most of the sound is high-pitched hiss.
      const share = this.#hissLevel / (this.#level + 1e-4);
      const keep = share > 0.6 ? (0.6 / share) ** this.#soften : 1;
      out[i] = x + (keep - 1) * hiss;
    }
    return out;
  }
}
