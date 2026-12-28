/** The audio made for each chapter: pieces while it is being made, then a single file. */
import { type Codec, type Frames, framesToSeconds, mp4File } from '../audio/mp4';
import { store } from '../lib/store';
import { type VoiceSettings, sameSettings } from '../voice/settings';

export interface Voices {
  narrator: VoiceSettings;
  /** Null when the narrator reads the dialogue too. */
  dialogue: VoiceSettings | null;
}

export const sameVoices = (a: Voices, b: Voices): boolean =>
  sameSettings(a.narrator, b.narrator) && (a.dialogue && b.dialogue ? sameSettings(a.dialogue, b.dialogue) : a.dialogue === b.dialogue);

export interface Track {
  chapter: number;
  state: 'part' | 'done';
  /** Which plan the audio belongs to; see `fingerprint`. */
  plan: string;
  voices: Voices;
  codec: Codec;
  rate: number;
  /** How many things to say there are, and how many are safely saved. */
  units: number;
  next: number;
  /** How much of the text that is, from 0 to 1. */
  share?: number;
  /** The paragraph its audio starts from, when that is not the first. */
  start?: number;
  /** How much of the chapter comes before that: as a share of the text, and roughly in seconds. */
  skip?: number;
  offset?: number;
  /** When each paragraph starts, in seconds from the start of the audio. Missing in older audio. */
  marks?: [block: number, seconds: number][];
  pieces: number;
  seconds: number;
  bytes: number;
  /** Time spent making it, and how long the first sound took, in ms. */
  spent: number;
  firstSound: number;
  /** Pieces where words may be missing. */
  doubts: number;
}

/** iOS cleared audio that should be here. It can simply be made again. */
export class LostAudio extends Error {
  override message = 'The audio of this chapter is missing. iOS may have cleared it.';
}

const number = (n: number): string => String(n).padStart(6, '0');
const trackKey = (book: string, chapter: number) => `${book}/track/${number(chapter)}`;
const folder = (book: string, chapter: number) => `${book}/audio/${number(chapter)}`;
const pieceKey = (book: string, chapter: number, piece: number) => `${folder(book, chapter)}/piece/${number(piece)}`;
const fileKey = (book: string, chapter: number) => `${folder(book, chapter)}/file`;
const within = (path: string) => IDBKeyRange.bound(`${path}/`, `${path}/\uffff`);

export const listTracks = (book: string): Promise<Track[]> => store.all<Track>('files', within(`${book}/track`));

/** Save a piece and the record of it together: after a crash there are always both, or neither. */
export const savePiece = (book: string, track: Track, frames: Frames): Promise<void> =>
  store.write('files', [[pieceKey(book, track.chapter, track.pieces - 1), frames], [trackKey(book, track.chapter), track]]);

async function pieces(book: string, track: Track): Promise<Frames[]> {
  const found: Frames[] = [];
  for (let i = 0; i < track.pieces; i++) {
    const frames = await store.get<Frames>('files', pieceKey(book, track.chapter, i));
    if (!frames) throw new LostAudio();
    found.push(frames);
  }
  return found;
}

/** Note that a chapter has nothing in it to say, so that it is passed over. */
export const saveEmpty = (book: string, track: Track): Promise<unknown> => store.set('files', trackKey(book, track.chapter), track);

/** Join the pieces into one file, check that it was saved, and only then let go of the pieces. */
export async function finishTrack(book: string, track: Track): Promise<Track> {
  const file = mp4File(await pieces(book, track), track.codec, track.rate);
  await store.set('files', fileKey(book, track.chapter), file);
  const saved = await store.get<Blob>('files', fileKey(book, track.chapter));
  if (saved?.size !== file.size) throw new Error('The finished chapter was not saved properly.');
  const done: Track = { ...track, state: 'done', bytes: file.size };
  await store.write('files', [[trackKey(book, track.chapter), done]], [within(`${folder(book, track.chapter)}/piece`)]);
  return done;
}

/** The finished file, or as much as has been made so far. `ends` is where its pieces end, in seconds. */
export async function audioOf(book: string, track: Track): Promise<{ file: Blob; ends: number[] }> {
  if (track.state === 'part') {
    const made = await pieces(book, track);
    let frames = 0;
    const ends = made.map((p) => framesToSeconds((frames += p.sizes.length), track.codec, track.rate));
    return { file: mp4File(made, track.codec, track.rate), ends };
  }
  const file = await store.get<Blob>('files', fileKey(book, track.chapter));
  if (!file) throw new LostAudio();
  return { file, ends: [] };
}

/** Delete the audio of a whole book. */
export const removeTracks = (book: string): Promise<void> => store.write('files', [], [within(`${book}/track`), within(`${book}/audio`)]);

export const removeTrack = (book: string, chapter: number): Promise<void> =>
  store.write('files', [], [trackKey(book, chapter), within(folder(book, chapter))]);

