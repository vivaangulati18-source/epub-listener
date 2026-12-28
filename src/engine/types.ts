export type Backend = 'webgpu' | 'wasm';

export interface SpeakOptions {
  signal?: AbortSignal;
  /** Send the first sentence on its own, so playback can begin sooner. */
  fastStart?: boolean;
}

/**
 * The one seam between the app and whatever makes the speech. Swapping the voice model means
 * writing another one of these; nothing else in the app knows which model is running.
 */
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
