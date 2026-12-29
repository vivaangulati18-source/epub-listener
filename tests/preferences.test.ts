import { describe, expect, it } from 'vitest';
import { DEFAULTS, FONTS, INKS, RANGES, SHADES, parsePreferences } from '../src/preferences';

/** How bright a colour is, as WCAG counts it. */
const light = (rgb: number[]) => {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const contrast = (a: number[], b: number[]) => {
  const [low, high] = [light(a), light(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

describe('reading and listening preferences', () => {
  it('uses the defaults for anything missing or damaged', () => {
    for (const bad of [null, 'x', 'null', '7', '[]', '{"size":"big","view":1,"font":"toString","shade":4,"indent":"yes","back":7}']) expect(parsePreferences(bad)).toEqual(DEFAULTS);
  });

  it('keeps good choices, and holds sliders to their limits', () => {
    const chosen = { ...DEFAULTS, size: 26, view: 'scroll', font: 'dyslexic', shade: 'black', tint: 'warm', scroll: 'slow', indent: true, follow: false, back: 30 };
    expect(parsePreferences(JSON.stringify(chosen))).toEqual(chosen);
    expect(parsePreferences('{"size":900,"line":0}')).toMatchObject({ size: RANGES.size.max, line: RANGES.line.min });
  });

  it('starts from choices that exist', () => {
    expect(DEFAULTS.font in FONTS && DEFAULTS.shade in SHADES && DEFAULTS.tint in INKS).toBe(true);
    for (const [name, { min, max }] of Object.entries(RANGES)) {
      const value = DEFAULTS[name as keyof typeof RANGES];
      expect(value >= min && value <= max).toBe(true);
    }
  });

  it('never lets text get too dim to read', () => {
    for (const shade of Object.values(SHADES)) for (const ink of Object.values(INKS)) {
      const page = rgb(shade.css);
      const dimmest = rgb(ink.css).map((v, i) => page[i] + (v - page[i]) * (RANGES.ink.min / 100));
      expect(contrast(dimmest, page)).toBeGreaterThan(4.5);
    }
  });
});
