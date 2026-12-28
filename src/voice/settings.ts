/** What makes up a narrator, and the ready-made starting points. */
import type { SpeakOptions } from '../engine/types';

export interface VoiceSettings {
  voice: string;
  /** A second voice mixed into the first, or null for none. */
  blend: string | null;
  /** How much of the second voice, from 0 to 1. */
  mix: number;
  /** 1 is the model's own pace. */
  pace: number;
  /** Multiplies the pauses between sentences and paragraphs. */
  pause: number;
  /** -1 is bright, 0 leaves the sound alone, 1 is warm. */
  warmth: number;
}

/** The voice model chosen in phase 1. */
export const MODEL_ID = 'kitten-2-nano';

/** Every English voice in the model. The descriptions are its makers' own, shortened. */
export const VOICES: { id: string; name: string; about: string }[] = [
  { id: 'vincent', name: 'Vincent', about: 'hushed museum guide' },
  { id: 'otis', name: 'Otis', about: 'rumbling blues musician' },
  { id: 'danny', name: 'Danny', about: 'cheerful podcast host' },
  { id: 'max', name: 'Max', about: 'energetic sports announcer' },
  { id: 'grace', name: 'Grace', about: 'soothing nurse' },
  { id: 'iris', name: 'Iris', about: 'hushed museum guide' },
  { id: 'serena', name: 'Serena', about: 'gentle yoga instructor' },
  { id: 'eleanor', name: 'Eleanor', about: 'somber historian' },
  { id: 'martha', name: 'Martha', about: 'weathered radio journalist' },
  { id: 'edith', name: 'Edith', about: 'soft, elderly grandmother' },
];

export const LIMITS = {
  mix: { min: 0, max: 1, step: 0.05 },
  pace: { min: 0.75, max: 1.25, step: 0.05 },
  pause: { min: 0.5, max: 2, step: 0.1 },
  warmth: { min: -1, max: 1, step: 0.1 },
} as const;

export const PLAIN: VoiceSettings = { voice: 'vincent', blend: null, mix: 0.3, pace: 1, pause: 1, warmth: 0 };

/** All built on Vincent, the voice rated best in phase 1. */
export const PRESETS: { name: string; settings: VoiceSettings }[] = [
  { name: 'Warm and calm', settings: { ...PLAIN, pace: 0.95, pause: 1.3, warmth: 0.6 } },
  { name: 'Clear and neutral', settings: PLAIN },
  { name: 'Deep and slow', settings: { ...PLAIN, blend: 'otis', mix: 0.4, pace: 0.85, pause: 1.4, warmth: 0.4 } },
  { name: 'Bright and lively', settings: { ...PLAIN, blend: 'danny', mix: 0.4, pace: 1.1, pause: 0.8, warmth: -0.5 } },
];

const clamp = (value: unknown, { min, max }: { min: number; max: number }, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

const known = (id: unknown): id is string => VOICES.some((v) => v.id === id);

/** Make settings read from storage safe to use, whatever an older version saved. */
export function clean(raw: Partial<VoiceSettings> | null | undefined): VoiceSettings {
  const voice = known(raw?.voice) ? raw.voice : PLAIN.voice;
  return {
    voice,
    blend: known(raw?.blend) && raw.blend !== voice ? raw.blend : null,
    mix: clamp(raw?.mix, LIMITS.mix, PLAIN.mix),
    pace: clamp(raw?.pace, LIMITS.pace, 1),
    pause: clamp(raw?.pause, LIMITS.pause, 1),
    warmth: clamp(raw?.warmth, LIMITS.warmth, 0),
  };
}

export const voiceLabel = (id: string): string => VOICES.find((v) => v.id === id)?.name ?? id;

/** "Vincent 60%, Otis 40%" */
export function describeVoice(s: VoiceSettings): string {
  if (!s.blend || s.mix <= 0) return voiceLabel(s.voice);
  const second = Math.round(s.mix * 100);
  return second >= 100 ? voiceLabel(s.blend) : `${voiceLabel(s.voice)} ${100 - second}%, ${voiceLabel(s.blend)} ${second}%`;
}

export const describePace = (pace: number): string => (Math.abs(pace - 1) < 0.01 ? 'Normal' : `${pace.toFixed(2)}×`);
export const describePause = (pause: number): string => (Math.abs(pause - 1) < 0.01 ? 'Normal' : `${pause.toFixed(1)}×`);
export function describeWarmth(warmth: number): string {
  const n = Math.round(warmth * 10);
  return n === 0 ? 'Neutral' : n > 0 ? `Warmer ${n}` : `Brighter ${-n}`;
}

export const sameSettings = (a: VoiceSettings, b: VoiceSettings): boolean => {
  const key = (s: VoiceSettings) => [describeVoice(s), describePace(s.pace), describePause(s.pause), describeWarmth(s.warmth)].join();
  return key(a) === key(b);
};

/** The part of the settings the model itself handles. Warmth is applied to its output. */
export const speakOptions = (s: VoiceSettings): SpeakOptions => ({
  blend: s.blend && s.mix > 0 ? { voiceId: s.blend, amount: s.mix } : undefined,
  pace: s.pace,
  pause: s.pause,
});
