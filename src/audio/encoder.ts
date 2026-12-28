/** Compresses speech with the encoder built into the phone. */
import { type Codec, type Frames, mp4File } from './mp4';

export const BITRATE = 48_000;
/** Safari's AAC encoder throws away the first 1,024 samples it is given (WebKit bug 328491), so it is given silence. */
const LEAD_IN = 1024;
/** Pushes the last real sound out of the encoder, which works a little behind. */
const LEAD_OUT = 2112;
/** What those add to the silence between two pieces, in seconds. */
export const overlap = (rate: number): number => (LEAD_IN + LEAD_OUT) / rate;

const CODECS: Record<Codec, string> = { aac: 'mp4a.40.2', opus: 'opus' };

export interface PieceEncoder {
  readonly codec: Codec;
  encode(pcm: Float32Array[], rate: number): Promise<Frames>;
}

const config = (codec: Codec, rate: number): AudioEncoderConfig => ({ codec: CODECS[codec], sampleRate: rate, numberOfChannels: 1, bitrate: BITRATE });

/** AAC first, because every iPhone plays it with the screen locked. */
export async function availableCodecs(rate: number): Promise<Codec[]> {
  if (!('AudioEncoder' in self)) return [];
  const found: Codec[] = [];
  for (const codec of ['aac', 'opus'] as const) {
    if ((await AudioEncoder.isConfigSupported(config(codec, rate)).catch(() => null))?.supported) found.push(codec);
  }
  return found;
}

/** Each piece is encoded on its own, so a saved piece is complete whatever happens next. */
export async function encodePiece(codec: Codec, pcm: Float32Array[], rate: number): Promise<Frames> {
  const packets: Uint8Array[] = [];
  let failure: unknown;
  const encoder = new AudioEncoder({
    output: (chunk) => {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      // Some encoders wrap every AAC frame in a small header that does not belong in this kind of file.
      const wrapped = codec === 'aac' && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0;
      packets.push(wrapped ? bytes.subarray(bytes[1] & 1 ? 7 : 9) : bytes);
    },
    error: (error) => (failure = error),
  });
  try {
    encoder.configure(config(codec, rate));
    let samples = 0;
    for (const part of [new Float32Array(LEAD_IN), ...pcm, new Float32Array(LEAD_OUT)]) {
      if (!part.length) continue;
      const audio = new AudioData({
        format: 'f32-planar', sampleRate: rate, numberOfFrames: part.length, numberOfChannels: 1,
        timestamp: Math.round((samples / rate) * 1e6), data: part as Float32Array<ArrayBuffer>,
      });
      encoder.encode(audio);
      audio.close();
      samples += part.length;
    }
    await encoder.flush();
  } catch (error) {
    throw failure ?? error;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failure) throw failure;
  if (!packets.length) throw new Error('The audio encoder produced nothing.');
  const data = new Uint8Array(packets.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of packets) {
    data.set(p, at);
    at += p.length;
  }
  return { data, sizes: Uint16Array.from(packets, (p) => p.length) };
}

const power = (parts: Float32Array[]): number => Math.sqrt(parts.reduce((sum, p) => sum + p.reduce((s, x) => s + x * x, 0), 0) / Math.max(1, parts.reduce((n, p) => n + p.length, 0)));

/** Play the piece back, without sound, and compare. Returns what is wrong, or null. */
export async function checkPiece(frames: Frames, codec: Codec, pcm: Float32Array[], rate: number): Promise<string | null> {
  try {
    const bytes = await mp4File([frames], codec, rate).arrayBuffer();
    const heard = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
    const expected = pcm.reduce((n, p) => n + p.length, 0) / rate;
    if (heard.duration < expected - 0.1 || heard.duration > expected + 0.5) return `it came out ${heard.duration.toFixed(1)} s long instead of ${expected.toFixed(1)} s`;
    const ratio = power([heard.getChannelData(0)]) / power(pcm);
    return ratio > 0.6 && ratio < 1.5 ? null : `its volume came out ${ratio.toFixed(2)} times what it should be`;
  } catch (error) {
    return `it could not be played back (${error instanceof Error ? error.message : error})`;
  }
}

/** Chooses an encoder by trying it on the first real piece. */
export class CheckedEncoder implements PieceEncoder {
  #codec: Codec | null = null;

  /** `only` keeps to the format of a chapter that is already half made. */
  constructor(private readonly only?: Codec) {}

  get codec(): Codec {
    return this.#codec ?? this.only ?? 'aac';
  }

  async encode(pcm: Float32Array[], rate: number): Promise<Frames> {
    if (this.#codec) return encodePiece(this.#codec, pcm, rate);
    const problems: string[] = [];
    for (const codec of (await availableCodecs(rate)).filter((c) => !this.only || c === this.only)) {
      try {
        const frames = await encodePiece(codec, pcm, rate);
        const problem = await checkPiece(frames, codec, pcm, rate);
        if (!problem) {
          this.#codec = codec;
          return frames;
        }
        problems.push(`${codec.toUpperCase()}: ${problem}`);
      } catch (error) {
        problems.push(`${codec.toUpperCase()}: ${error instanceof Error ? error.message : error}`);
      }
    }
    throw new Error(`This browser could not compress the audio properly. ${problems.join('. ') || 'It has no suitable encoder; iOS 26 or later is needed.'}`);
  }
}
