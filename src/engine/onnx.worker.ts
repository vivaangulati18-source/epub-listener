/** Runs the ONNX models. One worker holds one model; closing the worker frees its memory. */
import type * as Ort from 'onnxruntime-web';
import type { EngineKind } from './models';
import type { Backend } from './types';
import { MODEL_CACHE } from './download';
import { group, splitSentences, wrapSentence } from '../lib/split';
import { speakDates, supertonicText } from '../lib/text';
import { readNpz } from '../lib/npz';

export type WorkerRequest =
  | { type: 'load'; kind: EngineKind; backend: Backend; threads: number; urls: Record<string, string>; base: string }
  | { type: 'speak'; text: string; voice: string; fastStart: boolean }
  | { type: 'cancel' };

export type WorkerReply =
  | { type: 'ready'; sampleRate: number; threads: number }
  | { type: 'audio'; pcm: Float32Array }
  | { type: 'done' }
  | { type: 'error'; message: string };

type LoadRequest = Extract<WorkerRequest, { type: 'load' }>;
type Say = (text: string, voice: string, fastStart: boolean) => AsyncGenerator<Float32Array>;

const post = (reply: WorkerReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer });

let ort: typeof Ort;
let say: Say;
let cancelled = false;

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  try {
    if (data.type === 'cancel') cancelled = true;
    else if (data.type === 'load') await load(data);
    else {
      cancelled = false;
      for await (const pcm of say(data.text, data.voice, data.fastStart)) {
        if (cancelled) break;
        post({ type: 'audio', pcm }, [pcm.buffer]);
        // Let a waiting "cancel" in between pieces.
        await new Promise((resolve) => setTimeout(resolve));
        if (cancelled) break;
      }
      post({ type: 'done' });
    }
  } catch (error) {
    post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

async function load(request: LoadRequest): Promise<void> {
  const { kind, backend, threads, urls, base } = request;
  const jspi = backend === 'webgpu';
  ort = (jspi ? await import('onnxruntime-web/jspi') : await import('onnxruntime-web/wasm')) as typeof Ort;
  const file = `${base}${__ORT_DIR__}ort-wasm-simd-threaded${jspi ? '.jspi' : ''}`;
  ort.env.wasm.wasmPaths = { mjs: `${file}.mjs`, wasm: `${file}.wasm` };
  ort.env.wasm.numThreads = threads;
  ort.env.logLevel = 'error';

  const cache = await caches.open(MODEL_CACHE);
  const bytes = async (key: string): Promise<ArrayBuffer> => {
    const hit = await cache.match(urls[key]);
    if (!hit) throw new Error(`A model file is missing from this phone (${key}). Download it again.`);
    return hit.arrayBuffer();
  };
  const json = async (key: string) => JSON.parse(new TextDecoder().decode(await bytes(key)));
  const session = async (key: string) =>
    ort.InferenceSession.create(new Uint8Array(await bytes(key)), {
      executionProviders: [backend],
      graphOptimizationLevel: 'all',
      // Keeps memory from growing with the longest sentence seen so far.
      enableMemPattern: false,
    });

  let sampleRate = 24000;
  if (kind === 'supertonic') ({ say, sampleRate } = await loadSupertonic(bytes, json, session));
  else say = await loadPhonemeModel(kind, bytes, json, session, base);
  post({ type: 'ready', sampleRate, threads: backend === 'wasm' ? threads : 1 });
}

type Bytes = (key: string) => Promise<ArrayBuffer>;
type Json = (key: string) => Promise<any>;
type Session = (key: string) => Promise<Ort.InferenceSession>;

const MAX_PHONEMES = 350; // The longest Kitten was trained on; Kokoro is at ease with it too.

/** Kitten 2 and Kokoro: the same design, fed with phonemes in the same alphabet. */
async function loadPhonemeModel(kind: EngineKind, bytes: Bytes, json: Json, session: Session, base: string): Promise<Say> {
  const { init, phonemize } = await import('uccharan');
  await init({ wasm: `${base}${__UCC_DIR__}uccharan.wasm`, dataBaseUrl: `${base}${__UCC_DIR__}` });
  const kitten = kind === 'kitten';
  const vocab: Record<string, number> = kitten ? await json('vocab') : (await json('vocab')).model.vocab;
  const model = await session('model');
  const styles = new Map<string, Float32Array>();

  const styleOf = async (voice: string): Promise<Float32Array> => {
    let style = styles.get(voice);
    if (!style) {
      style = kitten ? readNpz(await bytes('voices'), voice).data : new Float32Array(await bytes(`voice:${voice}`));
      styles.set(voice, style);
    }
    return style;
  };

  return async function* (text, voice, fastStart) {
    const style = await styleOf(voice);
    const spoken: string[] = [];
    for (const sentence of splitSentences(speakDates(text))) {
      const phonemes = (await phonemize(sentence, { profile: 'kokoro' })).trim();
      if (phonemes) spoken.push(...wrapSentence(phonemes, MAX_PHONEMES));
    }
    const chunks = group(spoken, MAX_PHONEMES, fastStart);
    for (const [i, chunk] of chunks.entries()) {
      if (cancelled) return;
      const ids = [...chunk].map((c) => vocab[c] ?? (kitten && '()'.includes(c) ? vocab[','] : undefined)).filter((id) => id !== undefined);
      const tokens = kitten ? [0, ...ids, 10, 0] : [0, ...ids, 0];
      const row = Math.min(kitten ? tokens.length - 1 : ids.length, style.length / 256 - 1);
      const output = await model.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), [1, tokens.length]),
        style: new ort.Tensor('float32', style.slice(row * 256, (row + 1) * 256), [1, 256]),
        speed: new ort.Tensor('float32', new Float32Array([1]), [1]),
      });
      const wave = output.waveform.data as Float32Array;
      const pcm = kitten ? trim(wave, output.durations.data as BigInt64Array, i === 0) : wave.slice();
      // Kitten's reference implementation joins pieces with 0.15 s of silence. Kokoro's have their own.
      const gap = kitten && i < chunks.length - 1 ? 3600 : 0;
      const out = new Float32Array(pcm.length + gap);
      out.set(pcm);
      yield out;
    }
  };
}

/** The reference implementation's trimming: drop padding frames, then fade the edges by 5 ms. */
function trim(wave: Float32Array, durations: BigInt64Array, keepStart: boolean): Float32Array {
  const frames = durations.reduce((sum, d) => sum + Number(d), 0);
  const perFrame = Math.max(1, Math.round(wave.length / Math.max(frames, 1)));
  const lead = keepStart ? 0 : Math.max(0, Number(durations[0]) - 1) * perFrame;
  const trail = Math.max(0, Number(durations[durations.length - 1]) - 1) * perFrame;
  const pcm = lead + trail + perFrame < wave.length ? wave.slice(lead, wave.length - trail) : wave.slice();
  const fade = Math.min(120, pcm.length >> 3);
  for (let i = 0; i < fade; i++) {
    pcm[i] *= i / fade;
    pcm[pcm.length - 1 - i] *= i / fade;
  }
  return pcm;
}

const SUPERTONIC_STEPS = 8; // Its makers' default. Fewer is faster and rougher.
const SUPERTONIC_SPEED = 1.05; // Also their default.

/** Supertonic 3, following its makers' web example: text goes in as letters, not phonemes. */
async function loadSupertonic(bytes: Bytes, json: Json, session: Session): Promise<{ say: Say; sampleRate: number }> {
  const config = await json('config');
  const indexer: number[] = await json('indexer');
  // One at a time, so only one file's bytes are in memory besides the finished sessions.
  const duration = await session('duration');
  const textEncoder = await session('text');
  const vector = await session('vector');
  const vocoder = await session('vocoder');
  const sampleRate: number = config.ae.sample_rate;
  const frame: number = config.ae.base_chunk_size * config.ttl.chunk_compress_factor;
  const channels: number = config.ttl.latent_dim * config.ttl.chunk_compress_factor;
  const f32 = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);

  const styles = new Map<string, { ttl: Ort.Tensor; dp: Ort.Tensor }>();
  const styleOf = async (voice: string) => {
    let style = styles.get(voice);
    if (!style) {
      const raw = JSON.parse(new TextDecoder().decode(await bytes(`voice:${voice}`)));
      const tensor = (s: { data: unknown[]; dims: number[] }) => f32(Float32Array.from(s.data.flat(Infinity) as number[]), s.dims);
      style = { ttl: tensor(raw.style_ttl), dp: tensor(raw.style_dp) };
      styles.set(voice, style);
    }
    return style;
  };

  const speak: Say = async function* (text, voice, fastStart) {
    const style = await styleOf(voice);
    const chunks = group(splitSentences(text).flatMap((s) => wrapSentence(s, 300)), 300, fastStart);
    for (const [i, chunk] of chunks.entries()) {
      const prepared = supertonicText(chunk);
      const ids = BigInt64Array.from({ length: prepared.length }, (_, j) => BigInt(indexer[prepared.charCodeAt(j)] ?? -1));
      const textIds = new ort.Tensor('int64', ids, [1, ids.length]);
      const textMask = f32(new Float32Array(ids.length).fill(1), [1, 1, ids.length]);
      const predicted = await duration.run({ text_ids: textIds, style_dp: style.dp, text_mask: textMask });
      const seconds = (predicted.duration.data as Float32Array)[0] / SUPERTONIC_SPEED;
      const { text_emb: textEmb } = await textEncoder.run({ text_ids: textIds, style_ttl: style.ttl, text_mask: textMask });

      const samples = Math.floor(seconds * sampleRate);
      const length = Math.ceil(samples / frame);
      const latentMask = f32(new Float32Array(length).fill(1), [1, 1, length]);
      let latent: Ort.Tensor = f32(gaussian(channels * length), [1, channels, length]);
      for (let step = 0; step < SUPERTONIC_STEPS; step++) {
        if (cancelled) return;
        const next = await vector.run({
          noisy_latent: latent,
          text_emb: textEmb,
          style_ttl: style.ttl,
          latent_mask: latentMask,
          text_mask: textMask,
          current_step: f32(new Float32Array([step]), [1]),
          total_step: f32(new Float32Array([SUPERTONIC_STEPS]), [1]),
        });
        latent = next.denoised_latent;
      }
      const { wav_tts: wav } = await vocoder.run({ latent });
      const pcm = (wav.data as Float32Array).subarray(0, samples);
      const gap = i < chunks.length - 1 ? Math.floor(0.3 * sampleRate) : 0;
      const out = new Float32Array(pcm.length + gap);
      out.set(pcm);
      yield out;
    }
  };
  return { say: speak, sampleRate };
}

function gaussian(length: number): Float32Array {
  const noise = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    noise[i] = Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))) * Math.cos(2 * Math.PI * Math.random());
  }
  return noise;
}
