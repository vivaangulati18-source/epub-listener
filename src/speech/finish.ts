/** Cleans up each piece of speech so the joins cannot be heard. */
import { ToneFilter } from '../voice/tone';
import type { VoiceSettings } from '../voice/settings';
import type { Pause } from './plan';

const FRAME = 0.005;
/** Seconds of near-silence kept around the words, so soft first and last sounds survive. */
const LEAD = 0.03;
const TRAIL = 0.07;
const LONGEST_INNER = 0.8;
/** The level all voices are brought to. */
export const TARGET_LEVEL = 0.11;
const PEAK = 0.95;

/** Silence between pieces, measured from the last sound to the next. The voice's own sentence pause is about 0.3. */
const PAUSES: Record<Pause, number> = { join: 0.2, sentence: 0.36, paragraph: 0.8, heading: 1.1, scene: 1.8 };

export const pauseSeconds = (pause: Pause, factor: number): number =>
  Math.max(0.05, PAUSES[pause] * (pause === 'join' ? 1 : factor) - LEAD - TRAIL);

function levels(pcm: Float32Array, size: number): number[] {
  return Array.from({ length: Math.ceil(pcm.length / size) }, (_, f) => {
    let sum = 0;
    const end = Math.min(pcm.length, (f + 1) * size);
    for (let i = f * size; i < end; i++) sum += pcm[i] * pcm[i];
    return Math.sqrt(sum / (end - f * size));
  });
}
const rms = (xs: number[]): number => (xs.length ? Math.sqrt(xs.reduce((s, x) => s + x * x, 0) / xs.length) : 0);

/** How loud the words themselves are, leaving out the gaps between them. */
export function speechLevel(pcm: Float32Array, rate: number): number {
  const all = levels(pcm, Math.round(rate * FRAME));
  return rms(all.filter((l) => l > rms(all) * 0.3));
}

/** Remove the silence around the words, and shorten any long hole inside them. */
export function trimSilence(pcm: Float32Array, rate: number, longest = LONGEST_INNER): Float32Array {
  const size = Math.round(rate * FRAME);
  const all = levels(pcm, size);
  const quiet = Math.max(1e-4, rms(all) * 0.04);
  const first = all.findIndex((l) => l > quiet);
  if (first < 0) return new Float32Array(0);
  let last = all.length - 1;
  while (all[last] <= quiet) last--;
  const cuts: [number, number][] = []; // What to keep, in samples.
  let from = Math.max(0, first * size - Math.round(LEAD * rate));
  const end = Math.min(pcm.length, (last + 1) * size + Math.round(TRAIL * rate));
  const limit = Math.round(longest / FRAME);
  for (let f = first; f <= last; f++) {
    if (all[f] > quiet) continue;
    let to = f;
    while (all[to] <= quiet) to++;
    if (to - f > limit) {
      cuts.push([from, (f + (limit >> 1)) * size]);
      from = (to - (limit >> 1)) * size;
    }
    f = to;
  }
  cuts.push([from, end]);
  const out = new Float32Array(cuts.reduce((sum, [a, b]) => sum + b - a, 0));
  const fade = Math.round(rate * 0.005);
  let at = 0;
  for (const [a, b] of cuts) {
    const piece = pcm.slice(a, b);
    for (let i = 0; i < Math.min(fade, piece.length); i++) {
      piece[i] *= i / fade;
      piece[piece.length - 1 - i] *= i / fade;
    }
    out.set(piece, at);
    at += piece.length;
  }
  return out;
}

/** One per voice. Keeps the tone filter's state, and holds the voice at a steady volume. */
export class Finisher {
  readonly #tone: ToneFilter;

  /** `level` is how loud this voice normally is; see `speechLevel`. */
  constructor(private readonly rate: number, private readonly settings: VoiceSettings, private readonly level: number) {
    this.#tone = new ToneFilter(rate, settings.warmth);
  }

  /** The finished piece, including the silence that follows it. */
  finish(speech: Float32Array, pause: Pause): Float32Array {
    const { rate, settings } = this;
    const pcm = this.#tone.process(trimSilence(speech, rate, LONGEST_INNER * Math.max(1, settings.pause)));
    let gain = TARGET_LEVEL / Math.max(this.level, 1e-3);
    // Even out half of what this piece differs by, so a soft remark stays softer without being lost.
    const own = speechLevel(pcm, rate);
    if (own > 0) gain *= Math.min(1.3, Math.max(0.77, Math.sqrt(this.level / own)));
    let peak = 0;
    for (const x of pcm) peak = Math.max(peak, Math.abs(x));
    if (peak * gain > PEAK) gain = PEAK / peak;
    const out = new Float32Array(pcm.length + Math.round(pauseSeconds(pause, settings.pause) * rate));
    for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * gain;
    return out;
  }
}
