/** Speaks a chapter from wherever it left off, saving as it goes. */
import { overlap } from '../audio/encoder';
import type { PieceEncoder } from '../audio/encoder';
import { type Frames, framesToSeconds } from '../audio/mp4';
import type { Track } from '../books/tracks';
import type { Unit } from './plan';

/** The first pieces are short, so that listening can begin early. */
const PIECE_SECONDS = [4, 12, 24];
/** Pieces end between paragraphs if they can, but never hold more than this in memory. */
const LONGEST_PIECE = 40;

export interface Narration {
  units: Unit[];
  /** Updated in place as pieces are saved. */
  track: Track;
  /** The finished sound of one unit, with the silence after it. */
  speak(unit: Unit): Promise<{ pcm: Float32Array; doubtful: boolean }>;
  encoder: PieceEncoder;
  save(track: Track, frames: Frames): Promise<void>;
  onProgress?(spokenUnits: number): void;
  signal: AbortSignal;
}

export async function narrate({ units, track, speak, encoder, save, onProgress, signal }: Narration): Promise<void> {
  const { rate } = track;
  let piece: Float32Array[] = [];
  let seconds = 0;
  let started = performance.now();
  // Audio begun before paragraphs were timed stays that way: half a list would mislead.
  const timed = !track.pieces || !!track.marks;
  let marks: [number, number][] = [];
  for (let i = track.next; i < units.length; i++) {
    signal.throwIfAborted();
    const { pcm, doubtful } = await speak(units[i]);
    signal.throwIfAborted();
    if (units[i].block !== units[i - 1]?.block || i === track.next && !track.pieces) marks.push([units[i].block, track.seconds + seconds]);
    piece.push(pcm);
    seconds += pcm.length / rate;
    onProgress?.(i + 1);

    const target = PIECE_SECONDS[Math.min(track.pieces, PIECE_SECONDS.length - 1)];
    const goodPlace = track.pieces === 0 || units[i].pause !== 'join' && units[i].pause !== 'sentence';
    const last = i === units.length - 1;
    if (doubtful) track.doubts++;
    if (!last && !(seconds >= target && goodPlace) && seconds < LONGEST_PIECE) continue;

    // Encoding adds a moment of silence at each join, so take the same out of the pause that ends the piece.
    const end = piece[piece.length - 1];
    let silent = 0;
    while (silent < end.length && end[end.length - 1 - silent] === 0) silent++;
    piece[piece.length - 1] = end.subarray(0, end.length - Math.min(silent, Math.round(overlap(rate) * rate)));

    const frames = await encoder.encode(piece, rate);
    const now = performance.now();
    const saved: Track = {
      ...track,
      codec: encoder.codec,
      next: i + 1,
      ...(timed && { marks: [...(track.marks ?? []), ...marks] }),
      pieces: track.pieces + 1,
      seconds: track.seconds + framesToSeconds(frames.sizes.length, encoder.codec, rate),
      bytes: track.bytes + frames.data.length,
      // If iOS paused the app part-way, that time was not spent working.
      spent: track.spent + Math.min(now - started, seconds * 3000 + 5000),
    };
    await save(saved, frames);
    Object.assign(track, saved);
    started = now;
    piece = [];
    marks = [];
    seconds = 0;
  }
}
