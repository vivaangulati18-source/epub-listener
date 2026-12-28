/** Download a file that survives a dropped connection by carrying on from where it stopped. */

const MAX_FAILURES = 6;
const STALL_MS = 30_000;

class Fatal extends Error {}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(signal!.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

/** iOS cuts connections while the app is off the screen, so do not waste attempts there. */
async function untilVisible(signal?: AbortSignal): Promise<void> {
  while (globalThis.document?.hidden) await sleep(500, signal);
}

export interface ResumeOptions {
  signal?: AbortSignal;
  /** Wait before the first retry. It doubles each time. */
  retryMs?: number;
}

/** The bytes of `url`, in order and exactly `size` of them, or an error that says how far it got. */
export async function* resumable(url: string, size: number, { signal, retryMs = 1000 }: ResumeOptions = {}): AsyncGenerator<Uint8Array> {
  let received = 0;
  let failures = 0;
  while (received < size) {
    await untilVisible(signal);
    const attempt = new AbortController();
    const both = signal ? AbortSignal.any([signal, attempt.signal]) : attempt.signal;
    let stall = setTimeout(() => attempt.abort(), STALL_MS);
    try {
      const response = await fetch(url, {
        signal: both,
        cache: 'no-store', // The app keeps its own copy; a second one would waste space.
        headers: received ? { Range: `bytes=${received}-` } : {},
      });
      if (!response.ok || !response.body) {
        const problem = `HTTP ${response.status}`;
        throw response.status >= 500 || response.status === 429 || response.status === 408 ? new Error(problem) : new Fatal(problem);
      }
      // A server may ignore the request to resume and send everything again.
      let skip = received && response.status !== 206 ? received : 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        clearTimeout(stall);
        if (done) break;
        const fresh = value.subarray(Math.min(skip, value.length));
        skip -= value.length - fresh.length;
        if (fresh.length) {
          received += fresh.length;
          if (received > size) throw new Fatal(`the file is larger than expected (${size} bytes)`);
          failures = 0;
          yield fresh;
        }
        stall = setTimeout(() => attempt.abort(), STALL_MS);
      }
      if (received < size) throw new Error('the connection closed early');
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      const reason = attempt.signal.aborted ? 'no data for 30 seconds' : error instanceof Error ? error.message : String(error);
      if (error instanceof Fatal || ++failures >= MAX_FAILURES) {
        throw new Error(`Download stopped at ${(received / 1e6).toFixed(1)} of ${(size / 1e6).toFixed(1)} MB: ${reason}`);
      }
      await sleep(Math.min(retryMs * 2 ** (failures - 1), 15_000), signal);
    } finally {
      clearTimeout(stall);
      attempt.abort();
    }
  }
}
