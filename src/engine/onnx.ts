import type { Model } from './models';
import { filesFor } from './models';
import type { Backend, Limits, SpeakOptions, TTSEngine } from './types';
import type { WorkerReply, WorkerRequest } from './onnx.worker';

const THREADS = 3; // The iPhone's two fast cores plus one; more tends to wait on the slow cores.

/** Kitten, Kokoro and Supertonic, run by ONNX Runtime in a worker of their own. */
export class OnnxEngine implements TTSEngine {
  sampleRate = 24000;
  threads = 1;
  #worker: Worker | null = null;
  #listener: ((reply: WorkerReply) => void) | null = null;

  constructor(
    private readonly model: Model,
    readonly backend: Backend,
    private readonly limits?: Limits,
  ) {}

  #send(message: WorkerRequest): void {
    if (!this.#worker) throw new Error('The voice model is not loaded.');
    this.#worker.postMessage(message);
  }

  async load(): Promise<void> {
    this.#worker = new Worker(new URL('./onnx.worker.ts', import.meta.url), { type: 'module' });
    this.#worker.onmessage = (e: MessageEvent<WorkerReply>) => this.#listener?.(e.data);
    this.#worker.onerror = (e) => {
      e.preventDefault();
      this.#listener?.({ type: 'error', message: e.message || 'The speech worker stopped without saying why.' });
    };
    await new Promise<void>((resolve, reject) => {
      this.#listener = (reply) => {
        if (reply.type === 'ready') {
          this.sampleRate = reply.sampleRate;
          this.threads = reply.threads;
          resolve();
        } else if (reply.type === 'error') reject(new Error(reply.message));
      };
      this.#send({
        type: 'load',
        kind: this.model.kind,
        backend: this.backend,
        threads: self.crossOriginIsolated ? Math.min(this.limits?.threads ?? THREADS, navigator.hardwareConcurrency || 1) : 1,
        pages: this.limits?.pages,
        urls: Object.fromEntries(filesFor(this.model).map((f) => [f.key, f.url])),
        base: new URL('./', document.baseURI).href,
      });
    });
  }

  async *speak(text: string, voiceId: string, { signal, fastStart, blend, pace, pause }: SpeakOptions = {}): AsyncIterable<Float32Array> {
    const queue: WorkerReply[] = [];
    let wake: () => void = () => {};
    this.#listener = (reply) => {
      queue.push(reply);
      wake();
    };
    const onAbort = () => this.#send({ type: 'cancel' });
    signal?.addEventListener('abort', onAbort, { once: true });
    let finished = false;
    try {
      this.#send({ type: 'speak', text, voice: voiceId, fastStart: !!fastStart, blend, pace, pause });
      for (;;) {
        const reply = queue.shift();
        if (!reply) {
          await new Promise<void>((resolve) => (wake = resolve));
          continue;
        }
        if (reply.type === 'audio') yield reply.pcm;
        else {
          finished = true;
          if (reply.type === 'error') throw new Error(reply.message);
          signal?.throwIfAborted();
          return;
        }
      }
    } finally {
      signal?.removeEventListener('abort', onAbort);
      if (!finished && this.#worker) this.#send({ type: 'cancel' });
    }
  }

  dispose(): void {
    this.#worker?.terminate();
    this.#worker = null;
    this.#listener?.({ type: 'error', message: 'The voice model was closed.' });
    this.#listener = null;
  }
}
