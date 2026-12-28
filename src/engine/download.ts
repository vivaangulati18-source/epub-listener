import type { Model, ModelFile } from './models';
import { filesFor } from './models';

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
  const response = await fetch(file.url, { signal });
  if (!response.ok || !response.body) throw new Error(`Download failed (HTTP ${response.status}): ${file.key}`);
  let received = 0;
  const reader = response.body.getReader();
  const counted = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await reader.read();
      if (done) {
        // Refuse a cut-off file here, before the cache accepts it as complete.
        if (received !== file.bytes) {
          controller.error(new Error(`Download was incomplete: ${file.key} (${received} of ${file.bytes} bytes)`));
        } else controller.close();
        return;
      }
      received += value.byteLength;
      onBytes(received);
      controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  try {
    await cache.put(file.url, new Response(counted, { headers: { 'Content-Type': 'application/octet-stream' } }));
  } catch (error) {
    await cache.delete(file.url);
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error('There is not enough free space on this phone to save the voice model.');
    }
    throw error;
  }
  return received;
}

export const deleteModels = (): Promise<boolean> => caches.delete(MODEL_CACHE);
