/**
 * Matches moments in a chapter's audio to paragraphs of its text. Times are counted from the start of the
 * chapter, even when its audio begins part-way: then `offset` stands in for the part that was not made.
 */
import type { Track } from './tracks';

type Timed = Pick<Track, 'state' | 'seconds'> & Partial<Pick<Track, 'marks' | 'offset' | 'start'>>;

export const offsetOf = (track: Timed | undefined): number => track?.offset ?? 0;
export const endOf = (track: Timed): number => offsetOf(track) + track.seconds;

/** When a paragraph starts, or undefined if there is no sound for it (yet), or it is not known. */
export function timeOf(track: Timed | undefined, block: number): number | undefined {
  if (!track?.marks?.length || block < (track.start ?? 0)) return undefined;
  const mark = track.marks.find(([b]) => b >= block) ?? (track.state === 'done' ? track.marks[track.marks.length - 1] : undefined);
  return mark && offsetOf(track) + mark[1];
}

/** The paragraph being spoken at a moment, and how far through it, from 0 to 1. */
export function blockOf(track: Timed | undefined, seconds: number): { block: number; part: number } | undefined {
  if (!track?.marks?.length) return undefined;
  const at = seconds - offsetOf(track);
  if (at < -0.05 || at > track.seconds + 0.5) return undefined;
  const i = Math.max(0, track.marks.findLastIndex(([, from]) => from <= at + 0.05));
  const [block, from] = track.marks[i];
  const to = track.marks[i + 1]?.[1] ?? track.seconds;
  return { block, part: Math.min(1, Math.max(0, (at - from) / Math.max(0.1, to - from))) };
}

/** How far into a chapter each paragraph starts, from 0 to 1, going by the number of letters. */
export function sharesOf(lengths: number[]): number[] {
  const total = Math.max(1, lengths.reduce((a, b) => a + b, 0));
  let sum = 0;
  return lengths.map((n) => {
    const share = sum / total;
    sum += n;
    return share;
  });
}

/** The same as `blockOf`, estimated from the text alone. */
export function blockNear(shares: number[], fraction: number): { block: number; part: number } {
  const block = Math.max(0, shares.findLastIndex((s) => s <= fraction + 1e-6));
  const to = shares[block + 1] ?? 1;
  return { block, part: Math.min(1, Math.max(0, (fraction - shares[block]) / Math.max(1e-6, to - shares[block]))) };
}

/** Audio this close ahead is waited for. Anything further is started afresh from the paragraph wanted. */
const NEAR = 12;

/** Whether audio has to be made from this paragraph on, because what there is does not reach it soon. */
export function mustStartAt(track: Timed | undefined, block: number, seconds: number): boolean {
  if (timeOf(track, block) !== undefined) return false;
  if (track && block < (track.start ?? 0)) return true;
  if (track?.state === 'done') return false;
  const made = track ? endOf(track) : 0;
  return seconds - made > NEAR;
}
