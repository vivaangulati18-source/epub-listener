import { describe, expect, it, vi } from 'vitest';
import { PreviewMaker } from '../src/voice/preview';
import { PLAIN } from '../src/voice/settings';

const tone = () => Float32Array.from({ length: 24000 }, (_, i) => 0.2 * Math.sin(i * 0.05));

describe('samples', () => {
  it('use the shared voice, and are not spoken twice', async () => {
    const speak = vi.fn(async () => ({ pcm: tone(), doubtful: false }));
    const maker = new PreviewMaker({ rate: 24000, ready: async () => null as never, speak });
    const { signal } = new AbortController();
    const blob = await maker.make('One.\nTwo.', PLAIN, signal, () => {});
    expect(blob.size).toBeGreaterThan(2 * 2 * 24000);
    await maker.make('One.\nTwo.', { ...PLAIN, warmth: 1 }, signal, () => {});
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it('can be stopped without stopping the voice from loading', async () => {
    let given: AbortSignal | undefined;
    const maker = new PreviewMaker({ rate: 24000, ready: (s) => ((given = s), new Promise(() => {})), speak: vi.fn() });
    const stop = new AbortController();
    const made = maker.make('One.', PLAIN, stop.signal, () => {});
    await Promise.resolve().then(() => {}).then(() => {});
    stop.abort();
    await expect(made).rejects.toThrow();
    expect(given!.aborted).toBe(false);
  });
});
