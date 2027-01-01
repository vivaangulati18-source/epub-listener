/** The user's choices about how books read, and how they listen. */
import { keep } from './lib/local';

export const FONTS = {
  serif: { label: 'Book serif', css: 'ui-serif, "New York", Georgia, serif' },
  georgia: { label: 'Georgia', css: 'Georgia, serif' },
  charter: { label: 'Charter', css: 'Charter, "Iowan Old Style", Georgia, serif' },
  palatino: { label: 'Palatino', css: 'Palatino, "Palatino Linotype", Georgia, serif' },
  system: { label: 'Standard', css: '-apple-system, system-ui, sans-serif' },
  rounded: { label: 'Rounded', css: 'ui-rounded, -apple-system, system-ui, sans-serif' },
  dyslexic: { label: 'OpenDyslexic', css: 'OpenDyslexic, sans-serif' },
};
/** Behind the text. All of them are dark. */
export const SHADES = {
  charcoal: { label: 'Charcoal', css: '#17181a' },
  grey: { label: 'Grey', css: '#26282b' },
  black: { label: 'Black', css: '#000000' },
};
export const INKS = {
  neutral: { label: 'Neutral', css: '#ecedef' },
  warm: { label: 'Warm', css: '#f0e6d6' },
  cool: { label: 'Cool', css: '#dce6f2' },
};
/** Lines a second. */
export const SCROLLS = { off: { label: 'Off', lines: 0 }, slow: { label: 'Slow', lines: 0.3 }, medium: { label: 'Medium', lines: 0.45 }, fast: { label: 'Fast', lines: 0.7 } };
export const VIEWS = { pages: { label: 'Pages' }, scroll: { label: 'Scroll' } };
export const SKIPS = [5, 10, 15, 30, 45, 60];

/** The settings that are sliders. */
export const RANGES = {
  /** Pixels. */
  size: { min: 14, max: 34, step: 1 },
  /** Times the size of the text. */
  line: { min: 1.2, max: 2.2, step: 0.1 },
  /** Between paragraphs, in lines of text. */
  gap: { min: 0, max: 2, step: 0.25 },
  /** At each side, in pixels. */
  margin: { min: 8, max: 56, step: 4 },
  /** Per cent. It stops where the words would become hard to make out. */
  ink: { min: 60, max: 100, step: 5 },
} as const;
export type Range = keyof typeof RANGES;

export interface Preferences extends Record<Range, number> {
  /** Pages to turn, or one long page. */
  view: keyof typeof VIEWS;
  font: keyof typeof FONTS;
  shade: keyof typeof SHADES;
  tint: keyof typeof INKS;
  scroll: keyof typeof SCROLLS;
  indent: boolean;
  justify: boolean;
  /** Keep the paragraph being spoken on the screen. */
  follow: boolean;
  /** Turn the page black while chapters are made and the phone is not touched. */
  dim: boolean;
  /** Stay awake for a while after an outside pause, to be able to carry on when asked. */
  resume: boolean;
  back: number;
  forward: number;
}

export const DEFAULTS: Preferences = {
  size: 19, line: 1.6, gap: 1, margin: 24, ink: 90,
  view: 'pages', font: 'serif', shade: 'charcoal', tint: 'neutral', scroll: 'off',
  indent: false, justify: false, follow: true, dim: true, resume: true, back: 15, forward: 30,
};
/** What “Reset” puts back on the Reading screen. The listening choices are not on it. */
const LISTENING = ['follow', 'dim', 'resume', 'back', 'forward'] as const;

/** Make what was read from storage safe to use, whatever it holds. */
export function parsePreferences(json: string | null): Preferences {
  let raw: Record<string, unknown> = {};
  try {
    raw = Object(JSON.parse(json ?? '{}'));
  } catch { /* Damaged: use the defaults. */ }
  const pick = <K extends string>(value: unknown, from: Record<K, unknown>, fallback: K): K =>
    (typeof value === 'string' && Object.hasOwn(from, value) ? value as K : fallback);
  const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
  const skip = (value: unknown, fallback: number) => (SKIPS.includes(value as number) ? value as number : fallback);
  const range = (name: Range) => {
    const { min, max } = RANGES[name];
    const value = raw[name];
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : DEFAULTS[name];
  };
  return {
    size: range('size'), line: range('line'), gap: range('gap'), margin: range('margin'), ink: range('ink'),
    view: pick(raw.view, VIEWS, DEFAULTS.view), font: pick(raw.font, FONTS, DEFAULTS.font), shade: pick(raw.shade, SHADES, DEFAULTS.shade),
    tint: pick(raw.tint, INKS, DEFAULTS.tint), scroll: pick(raw.scroll, SCROLLS, DEFAULTS.scroll),
    indent: flag(raw.indent, DEFAULTS.indent), justify: flag(raw.justify, DEFAULTS.justify), follow: flag(raw.follow, DEFAULTS.follow), dim: flag(raw.dim, DEFAULTS.dim), resume: flag(raw.resume, DEFAULTS.resume),
    back: skip(raw.back, DEFAULTS.back), forward: skip(raw.forward, DEFAULTS.forward),
  };
}

const KEY = 'epub-listener.preferences';
let current: Preferences = parsePreferences(typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY));
export const preferences = (): Preferences => current;

/** Pages of text take their looks from these. */
export function applyPreferences(): void {
  const { style } = document.documentElement;
  const set = (name: string, value: string) => style.setProperty(`--read-${name}`, value);
  set('size', `${current.size / 17}rem`); // The app's rem is 17px, and grows with it.
  set('line', String(current.line));
  set('gap', `${current.gap}em`);
  set('margin', `${current.margin}px`);
  set('font', FONTS[current.font].css);
  set('page', SHADES[current.shade].css);
  set('ink', `color-mix(in srgb, ${INKS[current.tint].css} ${current.ink}%, ${SHADES[current.shade].css})`);
  set('indent', current.indent ? '1.5em' : '0');
  set('align', current.justify ? 'justify' : 'start');
  set('hyphens', current.justify ? 'auto' : 'manual'); // Straight edges need them, or the gaps between words get wide.
}
export function setPreferences(change: Partial<Preferences>): void {
  current = { ...current, ...change };
  keep(KEY, JSON.stringify(current));
  applyPreferences();
}
export function resetReading(): void {
  setPreferences({ ...DEFAULTS, ...Object.fromEntries(LISTENING.map((name) => [name, current[name]])) });
}
