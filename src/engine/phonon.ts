import { PhononTTS } from 'phonon-tts';
import type { Model } from './models';
import { filesFor } from './models';
import type { Backend, SpeakOptions, TTSEngine } from './types';

/** Phonon, through its makers' own WebAssembly/WebGPU library. It streams 80 ms at a time. */
export class PhononEngine implements TTSEngine {
  sampleRate = 24000;
  threads = 1;
  #tts: PhononTTS | null = null;

  constructor(
    private readonly model: Model,
    readonly backend: Backend,
  ) {}

  async load(): Promise<void> {
    const urls = Object.fromEntries(filesFor(this.model).map((f) => [f.key, f.url]));
    const voices = Object.fromEntries(this.model.voices.map((v) => [v.id, urls[`voice:${v.id}`]]));
    this.#tts = await PhononTTS.load({
      lang: 'en',
      device: this.backend === 'webgpu' ? 'webgpu' : 'cpu',
      model: {
        weights: { q8: urls.weights },
        tokenizer: urls.tokenizer,
        config: urls.config,
        voices,
        defaultVoice: this.model.voices[0].id,
      },
      voices: Object.keys(voices),
    });
    this.sampleRate = this.#tts.sampleRate;
    this.threads = this.backend === 'wasm' ? this.#tts.threads : 1;
  }

  async *speak(text: string, voiceId: string, { signal, blend, pace = 1, pause = 1 }: SpeakOptions = {}): AsyncIterable<Float32Array> {
    if (blend || pace !== 1 || pause !== 1) throw new Error('Phonon cannot blend voices or change its pace.');
    if (!this.#tts) throw new Error('The voice model is not loaded.');
    yield* this.#tts.stream(text, { voice: voiceId, signal });
  }

  dispose(): void {
    this.#tts?.dispose();
    this.#tts = null;
  }
}
