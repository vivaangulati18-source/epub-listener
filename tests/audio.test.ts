import { describe, expect, it } from 'vitest';
import { LoudnessMeter, toInt16, wavHeader } from '../src/lib/audio';
import { readNpz } from '../src/lib/npz';

const tone = (level: number, seconds: number, rate = 24000) =>
  Float32Array.from({ length: seconds * rate }, (_, i) => Math.sin(i / 10) * level * Math.SQRT2);

describe('LoudnessMeter', () => {
  it('brings quiet and loud voices to the same level', () => {
    for (const level of [0.03, 0.2]) {
      const meter = new LoudnessMeter(24000);
      meter.add(tone(level, 4));
      expect(meter.level * meter.gain()).toBeCloseTo(0.09, 3);
    }
  });
  it('ignores pauses', () => {
    const meter = new LoudnessMeter(24000);
    meter.add(tone(0.1, 4));
    meter.add(new Float32Array(24000 * 8));
    expect(meter.level).toBeCloseTo(0.1, 2);
  });
  it('notices broken audio and handles silence', () => {
    const meter = new LoudnessMeter(24000);
    meter.add(new Float32Array([0, NaN]));
    expect(meter.broken).toBe(true);
    expect(meter.gain()).toBe(1);
  });
});

it('clips instead of wrapping round', () => expect([...toInt16(new Float32Array([2, -2, 0]))]).toEqual([32767, -32767, 0]));

it('writes a valid wav header', () => {
  const view = new DataView(wavHeader(100, 44100));
  expect([view.getUint32(4, true), view.getUint32(24, true), view.getUint32(40, true)]).toEqual([236, 44100, 200]);
});

describe('readNpz', () => {
  const build = (): ArrayBuffer => {
    const header = "{'descr': '<f4', 'fortran_order': False, 'shape': (1, 3), }".padEnd(117) + '\n';
    const npy = new Uint8Array(10 + 118 + 12);
    npy.set([0x93, 78, 85, 77, 80, 89, 1, 0, 118, 0]);
    npy.set(new TextEncoder().encode(header), 10);
    npy.set(new Uint8Array(new Float32Array([1, 2, 3]).buffer), 128);
    const name = new TextEncoder().encode('ada.npy');
    const out = new Uint8Array(30 + 7 + npy.length + 46 + 7 + 22);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(26, 7, true); out.set(name, 30); out.set(npy, 37);
    const central = 37 + npy.length;
    v.setUint32(central, 0x02014b50, true); v.setUint16(central + 28, 7, true); out.set(name, central + 46);
    const end = central + 53;
    v.setUint32(end, 0x06054b50, true); v.setUint16(end + 10, 1, true); v.setUint32(end + 16, central, true);
    return out.buffer;
  };
  it('finds a voice', () => expect(readNpz(build(), 'ada')).toEqual({ data: new Float32Array([1, 2, 3]), shape: [1, 3] }));
  it('explains a missing voice', () => expect(() => readNpz(build(), 'bob')).toThrow('no voice called bob'));
  it('explains a damaged file', () => expect(() => readNpz(new ArrayBuffer(64), 'ada')).toThrow('damaged'));
});
