import type { Model, ModelFile } from './models';
import { MODELS, filesFor, modelById } from './models';
import { resumable } from '../lib/resume';

/** Phonon's own library looks for its files in a cache of this name, so all models share it. */
export const MODEL_CACHE = 'phonon-tts-v1';

export interface DownloadResult {
  bytes: number;
  ms: number;
  /** True when nothing had to be fetched. */
  cached: boolean;
}

/**
 * Fetch whatever is missing. This runs in the page, never in a worker: Safari throws away
 * files a worker saved once that worker is closed. Bytes stream to disk, so a 90 MB model is
 * not held in memory while it downloads.
 */
export async function downloadModel(
  model: Model,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<DownloadResult> {
  const files = filesFor(model);
  const total = files.reduce((sum, f) => sum + f.bytes, 0);
  const cache = await caches.open(MODEL_CACHE);
  const start = performance.now();
  let done = 0;
  let bytes = 0;
  let cached = true;
  for (const file of files) {
    if (await cache.match(file.url)) {
      bytes += file.bytes;
    } else {
      cached = false;
      bytes += await fetchToCache(cache, file, (n) => onProgress(Math.min(1, (done + n) / total)), signal);
    }
    done += file.bytes;
    onProgress(Math.min(1, done / total));
  }
  return { bytes, ms: performance.now() - start, cached };
}

async function fetchToCache(
  cache: Cache,
  file: ModelFile,
  onBytes: (n: number) => void,
  signal?: AbortSignal,
): Promise<number> {
  let received = 0;
  let failure: unknown;
  const bytes = resumable(file.url, file.bytes, { signal });
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await bytes.next();
        if (done) return controller.close();
        received += value.byteLength;
        onBytes(received);
        controller.enqueue(value);
      } catch (error) {
        failure = error; // Safari replaces it with a bare "Load failed".
        controller.error(error);
      }
    },
    cancel: async () => void (await bytes.return(undefined)),
  });
  try {
    await cache.put(file.url, new Response(body, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch (error) {
    await cache.delete(file.url);
    if (signal?.aborted) throw signal.reason;
    if (failure) throw failure;
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error('There is not enough free space on this phone to save the voice model.');
    }
    throw new Error(`The voice model could not be saved after ${(received / 1e6).toFixed(1)} MB: ${error instanceof Error ? error.message : error}`);
  }
  return received;
}

/** Whether every file of a model is already on this phone. */
export async function isDownloaded(model: Model): Promise<boolean> {
  if (!(await caches.has(MODEL_CACHE))) return false;
  const cache = await caches.open(MODEL_CACHE);
  for (const file of filesFor(model)) if (!(await cache.match(file.url))) return false;
  return true;
}

export const deleteModels = (): Promise<boolean> => caches.delete(MODEL_CACHE);

/** Models other than `keepId` that are taking up space. */
export async function leftoverModels(keepId: string): Promise<{ count: number; bytes: number }> {
  if (!(await caches.has(MODEL_CACHE))) return { count: 0, bytes: 0 };
  const saved = new Set((await (await caches.open(MODEL_CACHE)).keys()).map((request) => request.url));
  const sizes = MODELS.filter((m) => m.id !== keepId)
    .map((m) => filesFor(m).filter((f) => saved.has(f.url)).reduce((sum, f) => sum + f.bytes, 0))
    .filter((bytes) => bytes > 0);
  return { count: sizes.length, bytes: sizes.reduce((a, b) => a + b, 0) };
}

export async function deleteModelsExcept(keepId: string): Promise<void> {
  const keep = new Set(filesFor(modelById(keepId)).map((f) => f.url));
  const cache = await caches.open(MODEL_CACHE);
  for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
}
