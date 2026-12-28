import { beforeAll, expect, it, vi } from 'vitest';

const RATE = 1000;
let gpuStopsAfter = 3;
const used: string[] = [];
vi.mock('../src/engine/download', () => ({ downloadModel: async () => ({ bytes: 1, ms: 1, cached: true }) }));
vi.mock('../src/lib/store', () => ({ store: { set: async () => {}, delete: async () => {} } }));
vi.mock('../src/engine', () => ({
  createEngine: (_: unknown, backend: string) => {
    let calls = 0;
    used.push(backend);
    return {
      backend, sampleRate: RATE, threads: 1, load: async () => {}, dispose: () => {},
      async *speak(text: string) {
        if (backend === 'webgpu' && ++calls > gpuStopsAfter) return; // No audio and no error.
        yield new Float32Array(Math.round((text.length / 15) * RATE)).fill(0.1);
      },
    };
  },
}));

const { runLong } = await import('../src/bench/runner');
const { newSession } = await import('../src/bench/session');

beforeAll(() => {
  vi.stubGlobal('document', { addEventListener() {}, removeEventListener() {}, hidden: false });
  vi.stubGlobal('IDBKeyRange', { bound: () => null });
});

const session = (backends: ('webgpu' | 'wasm')[]) => {
  const s = newSession();
  s.models['phonon-31m'] = {
    modelId: 'phonon-31m', downloadBytes: 1, downloadMs: 1, cached: false, finished: true, chosen: 'webgpu', voices: [],
    trials: backends.map((backend) => ({ backend, ok: true, speed: 5 })),
  };
  return s;
};
const hooks = {
  journal: { begin() {}, end() {}, update() {} } as never, signal: new AbortController().signal, onStage() {}, save: async () => {},
};

it('notices a model that goes quiet, says so, and uses the next setting', async () => {
  const s = session(['webgpu', 'wasm']);
  await runLong(s, 'phonon-31m', 'Hugh', hooks, 200);
  expect(used).toEqual(['webgpu', 'wasm']);
  expect(s.long).toHaveLength(1);
  expect(s.long[0]).toMatchObject({ backend: 'wasm', note: expect.stringContaining('WebGPU failed: it stopped speaking') });
  expect(s.long[0].speeds.length).toBeGreaterThan(0);
}, 10_000);

it('saves nothing, and says why, when there is no other setting', async () => {
  const s = session(['webgpu']);
  await expect(runLong(s, 'phonon-31m', 'Hugh', hooks, 200)).rejects.toThrow('No other setting works');
  expect(s.long).toEqual([]);
}, 10_000);
