export type Backend = 'webgpu' | 'wasm';

export interface SpeakOptions {
  signal?: AbortSignal;
  /** Send the first sentence on its own, so playback can begin sooner. */
  fastStart?: boolean;
  /** Mix in this much (0 to 1) of a second voice. */
  blend?: { voiceId: string; amount: number };
  /** Speaking pace; 1 is the model's own. */
  pace?: number;
  /** Multiplies the pauses between sentences. */
  pause?: number;
}

/**
 * The one seam between the app and whatever makes the speech. Swapping the voice model means
 * writing another one of these; nothing else in the app knows which model is running.
 */
/** For a phone that is short of memory. */
export interface Limits {
  /** The most memory the runtime may use, in WebAssembly pages of 64 KB. */
  pages: number;
  threads: number;
}

export interface TTSEngine {
  readonly backend: Backend;
  /** Known after `load`. */
  readonly sampleRate: number;
  readonly threads: number;
  /** Prepare the model. Its files must already be downloaded (see download.ts). */
  load(): Promise<void>;
  /** Speak one paragraph, yielding mono samples as they are made. */
  speak(text: string, voiceId: string, options?: SpeakOptions): AsyncIterable<Float32Array>;
  /** Stop, and hand all the memory back. The engine cannot be used afterwards. */
  dispose(): void;
}
