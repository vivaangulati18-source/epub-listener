import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blockAt, forgetReading, parseReading, readingOf, saveReading } from '../src/books/reading';

describe('the reading place', () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) });
  });

  it('is kept for each book by itself', () => {
    saveReading('a', { chapter: 2, block: 7, part: 0.4 });
    saveReading('b', { chapter: 0, block: 1, part: 0 });
    expect(readingOf('a')).toEqual({ chapter: 2, block: 7, part: 0.4 });
    forgetReading('a');
    expect([readingOf('a'), readingOf('b')?.block]).toEqual([null, 1]);
  });

  it('ignores damaged places', () => {
    const good = { chapter: 1, block: 2, part: 0.5 };
    expect(parseReading('nonsense')).toEqual({});
    expect(parseReading('null')).toEqual({});
    expect(parseReading(JSON.stringify({ a: good, b: { chapter: -1, block: 0, part: 0 }, c: null, d: { ...good, part: 'x' } }))).toEqual({ a: good });
  });

  it('finds the paragraph at the top of the screen', () => {
    const blocks = [{ top: -300, bottom: -100 }, { top: -80, bottom: 120 }, { top: 140, bottom: 300 }];
    expect(blockAt(blocks, 20)).toEqual({ block: 1, part: 0.5 });
    expect(blockAt(blocks, 130)).toEqual({ block: 1, part: 1 });
    expect(blockAt(blocks, -400)).toBeNull();
  });
});
