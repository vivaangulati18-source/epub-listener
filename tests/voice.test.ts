import { describe, expect, it } from 'vitest';
import { assign, keepVoice, parseLibrary, removeVoice, starter } from '../src/voice/library';
import { stretchPauses } from '../src/voice/pauses';
import { PLAIN, PRESETS, clean, describeVoice, sameSettings } from '../src/voice/settings';
import { ToneFilter } from '../src/voice/tone';

const RATE = 24000;
const tone = (hz: number, seconds: number, level = 0.3) =>
  Float32Array.from({ length: Math.round(RATE * seconds) }, (_, i) => level * Math.sin((2 * Math.PI * hz * i) / RATE));
const join = (...parts: Float32Array[]) => Float32Array.from(parts.flatMap((p) => [...p]));
const level = (pcm: Float32Array) => Math.sqrt(pcm.reduce((s, x) => s + x * x, 0) / pcm.length);
const db = (a: Float32Array, b: Float32Array) => 20 * Math.log10(level(a.subarray(2400)) / level(b.subarray(2400)));

describe('pauses', () => {
  const said = join(tone(200, 1), new Float32Array(0.3 * RATE), tone(200, 1));
  const at = [1.1 * RATE];
  const seconds = (factor: number) => stretchPauses(said, at, factor, RATE).length / RATE;

  it('makes them longer or shorter by the amount asked', () => {
    expect(stretchPauses(said, at, 1, RATE)).toBe(said);
    expect(seconds(2)).toBeCloseTo(2.3 + 0.35, 1);
    expect(seconds(0.5)).toBeCloseTo(2.3 - 0.15, 1);
  });

  it('keeps every bit of speech', () => {
    for (const factor of [0.5, 1.5, 2]) {
      const loud = stretchPauses(said, at, factor, RATE).filter((x) => Math.abs(x) > 0.01).length;
      expect(loud).toBeGreaterThan(said.filter((x) => Math.abs(x) > 0.01).length * 0.995);
    }
  });

  it('never cuts where the voice did not pause', () => {
    const solid = tone(200, 2);
    expect(stretchPauses(solid, [RATE], 0.5, RATE)).toBe(solid);
    expect(stretchPauses(solid, [RATE], 2, RATE)).toBe(solid);
  });

  it('handles pauses next to each other without repeating sound', () => {
    const out = stretchPauses(said, [1.05 * RATE, 1.2 * RATE], 0.5, RATE);
    expect(out.length).toBeLessThanOrEqual(said.length);
  });
});

describe('tone', () => {
  const change = (warmth: number, hz: number) => db(new ToneFilter(RATE, warmth).process(tone(hz, 1)), tone(hz, 1));

  it('leaves the sound alone in the middle', () => {
    const pcm = tone(1000, 0.1);
    expect(new ToneFilter(RATE, 0).process(pcm)).toBe(pcm);
  });

  it('is gentle: lows up and highs down when warm, the reverse when bright', () => {
    expect(change(1, 100)).toBeGreaterThan(1.5);
    expect(change(1, 100)).toBeLessThan(3.5);
    expect(change(1, 9000)).toBeLessThan(-5);
    expect(Math.abs(change(1, 1000))).toBeLessThan(1);
    expect(change(-1, 100)).toBeLessThan(-0.5);
    expect(change(-1, 4500)).toBeGreaterThan(1);
  });

  it('softens an "s" more than the same pitch inside a full sound', () => {
    const s = tone(7000, 1, 0.1);
    const vowel = join(Float32Array.from(tone(300, 1, 0.4), (x, i) => x + s[i]));
    const high = (pcm: Float32Array) => { // The 7 kHz part alone.
      let re = 0, im = 0;
      pcm.forEach((x, i) => { re += x * Math.cos((2 * Math.PI * 7000 * i) / RATE); im += x * Math.sin((2 * Math.PI * 7000 * i) / RATE); });
      return Math.hypot(re, im);
    };
    const warm = (pcm: Float32Array) => high(new ToneFilter(RATE, 1).process(pcm)) / high(pcm);
    expect(warm(s)).toBeLessThan(warm(vowel) * 0.8);
  });

  it('sounds the same however the audio is cut up', () => {
    const pcm = tone(500, 0.2);
    const whole = new ToneFilter(RATE, 0.7).process(pcm);
    const filter = new ToneFilter(RATE, 0.7);
    expect(join(filter.process(pcm.slice(0, 1000)), filter.process(pcm.slice(1000)))).toEqual(whole);
  });
});

describe('settings', () => {
  it('repairs anything unusable that was saved', () => {
    expect(clean(null)).toEqual(PLAIN);
    expect(clean({ voice: 'nobody', blend: 'vincent', pace: 99, pause: NaN, warmth: -9 })).toMatchObject({ voice: 'vincent', blend: null, pace: 1.25, pause: 1, warmth: -1 });
  });

  it('describes blends plainly', () => {
    expect(describeVoice({ ...PLAIN, blend: 'otis', mix: 0.4 })).toBe('Vincent 60%, Otis 40%');
    expect(describeVoice({ ...PLAIN, blend: 'otis', mix: 0 })).toBe('Vincent');
    expect(describeVoice({ ...PLAIN, blend: 'otis', mix: 1 })).toBe('Otis');
  });

  it('has presets that differ from each other and are already valid', () => {
    for (const p of PRESETS) {
      expect(clean(p.settings)).toEqual(p.settings);
      expect(PRESETS.filter((q) => sameSettings(p.settings, q.settings))).toHaveLength(1);
    }
  });
});

describe('saved voices', () => {
  const warm = PRESETS[0].settings;
  const one = () => ({ voices: [{ id: 'vincent', name: 'Vincent', settings: PLAIN }], narrator: 'vincent', dialogue: null });

  it('starts with the chosen voice as narrator, and survives damaged data', () => {
    expect(starter().narrator).toBe('vincent-otis');
    expect(describeVoice(starter().voices[0].settings)).toBe('Vincent 60%, Otis 40%');
    expect(parseLibrary('{oops')).toEqual(starter());
    expect(parseLibrary('{"voices":[{"id":"a","name":"A"}],"narrator":"gone"}')).toEqual({ voices: [{ id: 'a', name: 'A', settings: PLAIN }], narrator: null, dialogue: null });
  });

  it('moves an untouched older library to the chosen narrator, but leaves a changed one alone', () => {
    const old = { voices: [{ id: 'vincent', name: 'Vincent', settings: PLAIN }], narrator: 'vincent', dialogue: null };
    expect(parseLibrary(JSON.stringify(old))).toEqual(starter());
    const second = { ...starter(), dialogue: null };
    expect(parseLibrary(JSON.stringify(second))).toEqual(starter());
    // Saved by this version, so “the narrator reads everything” was the user's own choice.
    expect(parseLibrary(JSON.stringify({ ...second, version: 3 }))).toEqual(second);
    const changed = { ...old, dialogue: 'vincent' };
    expect(parseLibrary(JSON.stringify(changed))).toEqual(changed);
  });

  it('saves, replaces by name, and keeps its own copy', () => {
    const settings = { ...warm };
    let library = keepVoice(one(), ' Evening ', settings, 'x');
    settings.pace = 1.2;
    expect(library.voices[1]).toEqual({ id: 'x', name: 'Evening', settings: warm });
    library = keepVoice(library, 'evening', PLAIN, 'y');
    expect(library.voices).toHaveLength(2);
    expect(library.voices[1]).toMatchObject({ id: 'x', settings: PLAIN });
    expect(parseLibrary(JSON.stringify(library))).toEqual(library);
  });

  it('gives out roles and takes them back', () => {
    let library = assign(keepVoice(one(), 'Evening', warm, 'x'), 'dialogue', 'x');
    expect(library).toMatchObject({ narrator: 'vincent', dialogue: 'x' });
    expect(assign(library, 'dialogue', 'x').dialogue).toBeNull();
    library = removeVoice(removeVoice(library, 'vincent'), 'x');
    expect(library).toEqual({ voices: [], narrator: null, dialogue: null });
    expect(keepVoice(library, 'New', warm, 'z').narrator).toBe('z');
  });
});
