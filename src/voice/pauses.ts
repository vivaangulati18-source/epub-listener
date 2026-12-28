/** Change the length of the pauses between sentences without touching the words. */

const FRAME_SECONDS = 0.005;
/** What a sentence pause counts as when the voice hardly made one, so "longer" still does something. */
const TYPICAL_PAUSE = 0.35;
const SHORTEST_PAUSE = 0.08;

/** `breaks` are the places, in samples, where one sentence ends and the next begins. */
export function stretchPauses(pcm: Float32Array, breaks: number[], factor: number, rate: number): Float32Array {
  if (factor === 1 || !breaks.length || !pcm.length) return pcm;
  const size = Math.round(rate * FRAME_SECONDS);
  const levels = Array.from({ length: Math.ceil(pcm.length / size) }, (_, f) => {
    let sum = 0;
    const end = Math.min(pcm.length, (f + 1) * size);
    for (let i = f * size; i < end; i++) sum += pcm[i] * pcm[i];
    return Math.sqrt(sum / (end - f * size));
  });
  const quiet = 0.06 * Math.sqrt(levels.reduce((s, l) => s + l * l, 0) / levels.length);

  const pieces: Float32Array[] = [];
  let from = 0;
  for (const at of breaks) {
    const pause = longestQuiet(levels, quiet, Math.floor((at - 0.25 * rate) / size), Math.ceil((at + 0.35 * rate) / size));
    if (!pause) continue; // The voice ran straight on; cutting here would clip a word.
    const start = pause[0] * size;
    const length = Math.min(pcm.length, pause[1] * size) - start;
    if (start < from) continue;
    const middle = start + (length >> 1);
    if (factor > 1) {
      pieces.push(faded(pcm.subarray(from, middle), rate, false, true));
      pieces.push(new Float32Array(Math.round((factor - 1) * Math.max(length, TYPICAL_PAUSE * rate))));
      from = middle;
    } else {
      const cut = Math.min(Math.round((1 - factor) * length), length - Math.round(SHORTEST_PAUSE * rate));
      if (cut <= 0) continue;
      pieces.push(faded(pcm.subarray(from, middle - (cut >> 1)), rate, false, true));
      from = middle - (cut >> 1) + cut;
    }
  }
  if (!pieces.length) return pcm;
  pieces.push(faded(pcm.subarray(from), rate, true, false));
  const out = new Float32Array(pieces.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const piece of pieces) {
    out.set(piece, offset);
    offset += piece.length;
  }
  return out;
}

function longestQuiet(levels: number[], quiet: number, from: number, to: number): [number, number] | null {
  let best: [number, number] | null = null;
  let f = Math.max(0, from);
  while (f < Math.min(levels.length, to)) {
    if (levels[f] > quiet) {
      f++;
      continue;
    }
    let start = f;
    while (start > 0 && levels[start - 1] <= quiet) start--;
    while (f < levels.length && levels[f] <= quiet) f++;
    if (f - start >= 6 && (!best || f - start > best[1] - best[0])) best = [start, f];
  }
  return best;
}

/** A 3 ms fade, so background hiss does not start or stop with a click. */
function faded(pcm: Float32Array, rate: number, start: boolean, end: boolean): Float32Array {
  const out = pcm.slice();
  const n = Math.min(Math.round(rate * 0.003), out.length);
  for (let i = 0; i < n; i++) {
    if (start) out[i] *= i / n;
    if (end) out[out.length - 1 - i] *= i / n;
  }
  return out;
}
