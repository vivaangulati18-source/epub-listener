import { describe, expect, it } from 'vitest';
import { type Frames, framesToSeconds, mp4Header } from '../src/audio/mp4';
import type { Track } from '../src/books/tracks';
import { Finisher, TARGET_LEVEL, pauseSeconds, speechLevel, trimSilence } from '../src/speech/finish';
import { narrate } from '../src/speech/narrate';
import type { Pause, Unit } from '../src/speech/plan';
import { parseWords, setWord } from '../src/speech/words';
import { PLAIN } from '../src/voice/settings';

const RATE = 24000;
const tone = (seconds: number, level = 0.2) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => level * Math.sin(i * 0.05));
const quiet = (seconds: number) => new Float32Array(Math.round(seconds * RATE));
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));
const SPOKEN = join(tone(3), quiet(0.5));
const biggestJump = (pcm: Float32Array) => pcm.reduce((m, x, i) => Math.max(m, Math.abs(x - (pcm[i - 1] ?? 0))), 0);

describe('finishing a piece', () => {
  it('trims silence at the ends, but not the words', () => {
    const out = trimSilence(join(quiet(0.3), tone(1), quiet(0.4)), RATE);
    expect(out.length / RATE).toBeGreaterThan(1.05);
    expect(out.length / RATE).toBeLessThan(1.12);
    expect(trimSilence(quiet(1), RATE).length).toBe(0);
  });

  it('shortens long holes and leaves normal pauses alone, without clicks', () => {
    const length = (hole: number) => trimSilence(join(tone(1), quiet(hole), tone(1)), RATE).length / RATE;
    expect(length(3)).toBeCloseTo(2.8, 1);
    expect(length(0.5)).toBeCloseTo(2.55, 1);
    const offset = Float32Array.from(join(tone(1), quiet(3), tone(1)), (x) => x + 0.003);
    expect(biggestJump(trimSilence(offset, RATE))).toBeLessThanOrEqual(biggestJump(offset));
  });

  it('brings loud and quiet voices to the same level, and never clips', () => {
    for (const level of [0.05, 0.4]) {
      const speech = tone(2, level);
      const out = new Finisher(RATE, PLAIN, speechLevel(speech, RATE)).finish(speech, 'sentence');
      expect(speechLevel(out, RATE)).toBeCloseTo(TARGET_LEVEL, 2);
    }
    const spiky = tone(2, 0.05);
    spiky[RATE] = 0.9;
    expect(Math.max(...new Finisher(RATE, PLAIN, 0.03).finish(spiky, 'sentence'))).toBeLessThanOrEqual(0.951);
  });

  it('waits longer at bigger breaks, and follows the pause setting', () => {
    const order: Pause[] = ['join', 'sentence', 'paragraph', 'heading', 'scene'];
    const waits = order.map((p) => pauseSeconds(p, 1));
    expect(waits).toEqual([...waits].sort((a, b) => a - b));
    expect(pauseSeconds('paragraph', 2)).toBeGreaterThan(waits[2]);
    expect(pauseSeconds('join', 2)).toBe(waits[0]);
  });
});

describe('narrating a chapter', () => {
  const units: Unit[] = Array.from({ length: 40 }, (_, i) => ({ text: `u${i}`, block: Math.floor(i / 4), dialogue: false, pause: i % 4 === 3 ? 'paragraph' : 'sentence' }));
  const blank = (): Track => ({
    chapter: 0, state: 'part', plan: 'x', voices: { narrator: PLAIN, dialogue: null }, codec: 'aac', rate: RATE,
    units: units.length, next: 0, pieces: 0, seconds: 0, bytes: 0, spent: 0, firstSound: 0, doubts: 0,
  });

  /** Pretends to be the phone: what it "saves" survives a crash, and nothing else does. */
  function phone() {
    const disk = { track: blank(), pieces: [] as string[][] };
    let spoken: string[] = [];
    let longest = 0;
    let calls = 0;
    const run = (crashAfter = Infinity, stop = new AbortController()) => {
      spoken = [];
      let count = 0;
      return narrate({
        units, track: { ...disk.track }, signal: stop.signal,
        speak: async (unit) => {
          if (count++ >= crashAfter) throw new Error('crash');
          calls++;
          spoken.push(unit.text);
          return { pcm: SPOKEN, doubtful: unit.text === 'u5' };
        },
        encoder: { codec: 'aac', encode: async (pcm) => {
          const samples = pcm.reduce((n, p) => n + p.length, 0);
          longest = Math.max(longest, samples / RATE);
          return { data: new Uint8Array(100), sizes: new Uint16Array(Math.ceil((samples + 3136) / 1024)) } satisfies Frames;
        } },
        save: async (track) => {
          disk.pieces.push(spoken);
          spoken = [];
          disk.track = { ...track };
        },
      });
    };
    return { disk, run, longest: () => longest, calls: () => calls };
  }

  it('saves short pieces first, then longer ones that end between paragraphs', async () => {
    const p = phone();
    await p.run();
    expect(p.disk.pieces.map((x) => x.length).slice(0, 3)).toEqual([2, 6, 8]);
    for (const piece of p.disk.pieces.slice(1, -1)) expect(Number(piece[piece.length - 1].slice(1)) % 4).toBe(3);
    expect(p.longest()).toBeLessThan(45);
    expect(p.disk.pieces.flat()).toEqual(units.map((u) => u.text));
    expect(p.disk.track).toMatchObject({ next: 40, pieces: p.disk.pieces.length, doubts: 1 });
    expect(p.disk.track.seconds).toBeCloseTo(40 * 3.5, -1);
  });

  it('carries on after a crash at any point, missing nothing and repeating nothing', async () => {
    for (let crash = 0; crash < 40; crash += 3) {
      const p = phone();
      await expect(p.run(crash)).rejects.toThrow('crash');
      expect(p.disk.track.next).toBe(p.disk.pieces.flat().length);
      await p.run();
      expect(p.disk.pieces.flat()).toEqual(units.map((u) => u.text));
      expect(p.calls()).toBeLessThan(40 + 12); // At most one unsaved piece is spoken twice.
    }
  });

  it('does nothing when everything is already saved, and stops when told to', async () => {
    const p = phone();
    await p.run();
    const before = p.calls();
    await p.run();
    expect(p.calls()).toBe(before);
    const stop = new AbortController();
    stop.abort();
    await expect(phone().run(Infinity, stop)).rejects.toThrow();
  });
});

describe('writing .m4a files', () => {
  it('points at the right byte for every second of sound', () => {
    const sizes = Uint16Array.from({ length: 100 }, (_, i) => 50 + i);
    const header = mp4Header([sizes.slice(0, 30), sizes.slice(30)], 'aac', RATE);
    const view = new DataView(header.buffer);
    const at = new TextDecoder('latin1').decode(header).indexOf('stco') + 4;
    const starts = Array.from({ length: view.getUint32(at + 4) }, (_, i) => view.getUint32(at + 8 + i * 4));
    const upTo = (n: number) => sizes.slice(0, n).reduce((a, b) => a + b, 0);
    expect(starts).toEqual([0, 23, 46, 69, 92].map((n) => header.length + upTo(n)));
    expect(view.getUint32(header.length - 8)).toBe(upTo(100) + 8);
    expect(framesToSeconds(100, 'aac', RATE)).toBeCloseTo(4.267, 2);
  });
});

describe('the pronunciation list', () => {
  it('adds, replaces and survives damage', () => {
    const words = setWord(setWord([], ' Siobhan ', 'Shivon'), 'Siobhan', 'Shivawn');
    expect(words).toEqual([{ word: 'Siobhan', say: 'Shivawn' }]);
    expect(parseWords('{oops')).toEqual([]);
    expect(parseWords('[{"word":"A","say":"B"},{"word":5},null]')).toEqual([{ word: 'A', say: 'B' }]);
  });
});
