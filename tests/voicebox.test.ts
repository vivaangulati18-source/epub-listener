import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TTSEngine } from '../src/engine/types';
import { PLAIN } from '../src/voice/settings';

vi.mock('../src/engine/download', () => ({ downloadModel: async () => ({}) }));
const { MemoryError, Voicebox } = await import('../src/speech/voicebox');

type Act = 'speak' | 'crash' | 'short' | 'stuck' | 'noise';
/** An engine that follows a script, one act per request. */
function box(...acts: Act[]) {
  const log = { loads: 0, disposed: 0 };
  const create = (): TTSEngine => {
    let fail: (e: Error) => void = () => {};
    return {
      backend: 'wasm', sampleRate: 24000, threads: 1,
      load: async () => void log.loads++,
      dispose: () => (log.disposed++, fail(new Error('closed'))),
      async *speak(_text, _voice, { signal } = {}) {
        const act = acts.shift() ?? 'speak';
        if (act === 'crash') throw new Error('out of memory');
        if (act === 'stuck') await new Promise((_, reject) => (fail = reject));
        signal?.throwIfAborted();
        yield act === 'noise' ? new Float32Array([NaN]) : new Float32Array(act === 'short' ? 100 : 48000).fill(0.1);
      },
    };
  };
  return { voice: new Voicebox(create), log };
}
const say = (voice: InstanceType<typeof Voicebox>, signal = new AbortController().signal) => voice.speak('The lamp was still burning.', PLAIN, signal);

describe('the voice', () => {
  afterEach(() => void vi.useRealTimers());

  it('loads once, however much it says', async () => {
    const { voice, log } = box();
    await Promise.all([say(voice), say(voice), say(voice)]);
    expect(log.loads).toBe(1);
  });

  it.each<Act>(['crash', 'short', 'noise'])('starts afresh after a problem: %s', async (act) => {
    const { voice, log } = box(act);
    const { pcm, doubtful } = await say(voice);
    expect([pcm.length, doubtful, log.loads]).toEqual([48000, false, 2]);
  });

  it('restarts a model that has stopped answering', async () => {
    vi.useFakeTimers();
    const { voice, log } = box('stuck');
    const speech = say(voice);
    await vi.advanceTimersByTimeAsync(46_000);
    expect((await speech).pcm.length).toBe(48000);
    expect(log.loads).toBe(2);
  });

  it('says why when it fails twice, and flags words that may be missing', async () => {
    await expect(say(box('crash', 'crash').voice)).rejects.toThrow(/twice.*out of memory/);
    expect(await say(box('short', 'short').voice)).toMatchObject({ doubtful: true });
  });

  it('settles for less memory when the phone refuses, and says what to do when it always does', async () => {
    vi.useFakeTimers();
    const refusing = (times: number) => {
      const asked: number[] = [];
      const { voice } = box();
      const good = (voice as unknown as { create: () => TTSEngine }).create;
      return { asked, voice: new Voicebox(({ pages }) => {
        asked.push(pages / 16);
        return { ...good(), load: async () => {
          if (asked.length <= times) throw new Error('no available backend found. ERR: [wasm] RangeError: Out of memory');
        } };
      }) };
    };
    const twice = refusing(2);
    const speech = say(twice.voice);
    await vi.advanceTimersByTimeAsync(6000);
    expect((await speech).pcm.length).toBe(48000);
    expect(twice.asked).toEqual([512, 320, 256]);

    const always = refusing(99);
    const failed = expect(say(always.voice)).rejects.toThrow(MemoryError);
    await vi.advanceTimersByTimeAsync(30_000);
    await failed;
    expect(always.asked.length).toBe(3);
  });

  it('stops when asked, without trying again', async () => {
    const { voice, log } = box();
    const stop = new AbortController();
    stop.abort();
    await expect(say(voice, stop.signal)).rejects.toThrow();
    expect(log.loads).toBe(0);
    expect((await say(voice)).pcm.length).toBe(48000);
  });
});
