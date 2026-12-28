import { afterEach, expect, it, vi } from 'vitest';
import { resumable } from '../src/lib/resume';

const file = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** A server that sends `sizes[n]` bytes on request n, then drops the connection. */
function flaky(sizes: number[], { ranges = true, status = 0 } = {}) {
  const asked: (string | null)[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const range = new Headers(init.headers).get('range');
    const size = sizes[asked.length] ?? Infinity;
    asked.push(range);
    if (status) return new Response('no', { status });
    if (size === 0) throw new TypeError('Load failed');
    const from = ranges && range ? Number(range.match(/\d+/)![0]) : 0;
    const part = file.slice(from, from + size);
    let sent = false;
    return new Response(new ReadableStream({
      pull(c) {
        if (!sent) { sent = true; c.enqueue(part); }
        else if (from + part.length < file.length) c.error(new TypeError('Load failed'));
        else c.close();
      },
    }), { status: from ? 206 : 200 });
  });
  return asked;
}

async function collect(signal?: AbortSignal) {
  const out: number[] = [];
  for await (const part of resumable('https://x/y', file.length, { signal, retryMs: 1 })) out.push(...part);
  return Uint8Array.from(out);
}

afterEach(() => vi.unstubAllGlobals());

it('carries on from where a dropped connection stopped', async () => {
  const asked = flaky([300, 0, 200]);
  expect(await collect()).toEqual(file);
  expect(asked).toEqual([null, 'bytes=300-', 'bytes=300-', 'bytes=500-']);
});

it('copes with a server that starts again from the beginning', async () => {
  flaky([300, 600], { ranges: false });
  expect(await collect()).toEqual(file);
});

it('gives up in the end, and says how far it got', async () => {
  const asked = flaky([300, 0, 0, 0, 0, 0, 0, 0, 0]);
  await expect(collect()).rejects.toThrow(/Download stopped at .* MB: Load failed/);
  expect(asked).toHaveLength(6);
});

it('does not retry a missing file', async () => {
  const asked = flaky([], { status: 404 });
  await expect(collect()).rejects.toThrow('HTTP 404');
  expect(asked).toHaveLength(1);
});

it('stops at once when told to', async () => {
  flaky([300]);
  const stop = new AbortController();
  stop.abort(new Error('stopped'));
  await expect(collect(stop.signal)).rejects.toThrow('stopped');
});
