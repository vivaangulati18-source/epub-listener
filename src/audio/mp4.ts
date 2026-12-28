/**
 * Writes .m4a files. Written by hand rather than with a library because Safari's encoder gives
 * wrong decoder details (WebKit bug 302253), and because it is short.
 */

export type Codec = 'aac' | 'opus';

/** A run of encoded audio: its bytes, and the size of each frame in them. */
export interface Frames {
  data: Uint8Array<ArrayBuffer>;
  sizes: Uint16Array<ArrayBuffer>;
}

const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (n: number) => [n >> 8 & 255, n & 255];
const u32 = (n: number) => [...u16(n >>> 16), ...u16(n & 0xffff)];

function join(parts: ArrayLike<number>[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const box = (type: string, ...parts: ArrayLike<number>[]) => {
  const body = join(parts);
  return join([u32(body.length + 8), text(type), body]);
};
const full = (type: string, flags: number, ...parts: ArrayLike<number>[]) => box(type, u32(flags), ...parts);

/** Samples in every frame, and the clock they are counted on. */
export const FRAME: Record<Codec, { samples: number; clock: (rate: number) => number }> = {
  aac: { samples: 1024, clock: (rate) => rate },
  opus: { samples: 960, clock: () => 48000 },
};
export const framesToSeconds = (frames: number, codec: Codec, rate: number): number => (frames * FRAME[codec].samples) / FRAME[codec].clock(rate);

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

function sampleEntry(codec: Codec, rate: number, bitrate: number): Uint8Array {
  const clock = FRAME[codec].clock(rate);
  const common = [0, 0, 0, 0, 0, 0, ...u16(1), ...u32(0), ...u32(0), ...u16(1), ...u16(16), ...u32(0), ...u16(clock), 0, 0];
  if (codec === 'opus') return box('Opus', common, box('dOps', [0, 1, ...u16(312), ...u32(rate), 0, 0, 0]));
  // AAC-LC, mono.
  const index = AAC_RATES.indexOf(rate);
  const config = [(2 << 3) | (index >> 1), ((index & 1) << 7) | (1 << 3)];
  const tag = (id: number, body: number[]) => [id, body.length, ...body];
  const decoder = tag(4, [0x40, 0x15, 0, 0, 0, ...u32(bitrate * 2), ...u32(bitrate), ...tag(5, config)]);
  return box('mp4a', common, full('esds', 0, tag(3, [0, 0, 0, ...decoder, ...tag(6, [2])])));
}

/** Everything that goes before the audio itself. Put this first, then every run's `data` in order. */
export function mp4Header(runs: Uint16Array[], codec: Codec, rate: number, bitrate = 48000): Uint8Array<ArrayBuffer> {
  const frames = runs.reduce((sum, r) => sum + r.length, 0);
  const clock = FRAME[codec].clock(rate);
  const duration = frames * FRAME[codec].samples;
  const perChunk = Math.round(clock / FRAME[codec].samples); // About a second, so seeking stays quick.
  const chunks = Math.ceil(frames / perChunk);

  const sizes = new Uint8Array(frames * 4);
  const view = new DataView(sizes.buffer);
  const starts: number[] = [];
  let total = 0;
  let i = 0;
  for (const run of runs) for (const size of run) {
    if (i % perChunk === 0) starts.push(total);
    view.setUint32(i++ * 4, size);
    total += size;
  }
  const last = frames - (chunks - 1) * perChunk;
  const runsOfChunks = last === perChunk || chunks === 1
    ? [[1, chunks === 1 ? frames : perChunk]]
    : [[1, perChunk], [chunks, last]];
  const matrix = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000].flatMap(u32);

  const build = (offset: number) => {
    const table = box('stbl',
      full('stsd', 0, u32(1), sampleEntry(codec, rate, bitrate)),
      full('stts', 0, u32(1), u32(frames), u32(FRAME[codec].samples)),
      full('stsc', 0, u32(runsOfChunks.length), runsOfChunks.flatMap(([first, count]) => [...u32(first), ...u32(count), ...u32(1)])),
      full('stsz', 0, u32(0), u32(frames), sizes),
      full('stco', 0, u32(starts.length), starts.flatMap((s) => u32(s + offset))));
    const media = box('mdia',
      full('mdhd', 0, u32(0), u32(0), u32(clock), u32(duration), u16(0x55c4), u16(0)),
      full('hdlr', 0, u32(0), text('soun'), u32(0), u32(0), u32(0), [0]),
      box('minf', full('smhd', 0, u32(0)), box('dinf', full('dref', 0, u32(1), full('url ', 1))), table));
    const movie = box('moov',
      full('mvhd', 0, u32(0), u32(0), u32(clock), u32(duration), u32(0x10000), u16(0x100), u16(0), u32(0), u32(0), matrix, u32(0), u32(0), u32(0), u32(0), u32(0), u32(0), u32(2)),
      box('trak', full('tkhd', 3, u32(0), u32(0), u32(1), u32(0), u32(duration), u32(0), u32(0), u16(0), u16(0), u16(0x100), u16(0), matrix, u32(0), u32(0)), media));
    return join([box('ftyp', text('M4A '), u32(0), text('M4A mp42isom')), movie, u32(total + 8), text('mdat')]);
  };
  return build(build(0).length);
}

export const mimeType = (codec: Codec): string => `audio/mp4; codecs="${codec === 'aac' ? 'mp4a.40.2' : 'opus'}"`;
export const mp4File = (runs: Frames[], codec: Codec, rate: number): Blob =>
  new Blob([mp4Header(runs.map((r) => r.sizes), codec, rate), ...runs.map((r) => r.data)], { type: 'audio/mp4' });
