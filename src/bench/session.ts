/** What one listening test consists of, how it is scored, and how it survives a restart. */
import type { Backend } from '../engine/types';
import { MODELS, modelById } from '../engine/models';
import type { Clip } from '../lib/clip';

export const TARGET_SPEED = 2;
export const TARGET_START_MS = 5000;

export interface Trial {
  backend: Backend;
  ok: boolean;
  loadMs?: number;
  firstAudioMs?: number;
  /** Seconds of speech made per second of work. */
  speed?: number;
  threads?: number;
  error?: string;
}

export interface VoiceResult {
  voiceId: string;
  clip: Clip;
  speed: number;
  firstAudioMs: number;
}

export interface ModelResult {
  modelId: string;
  downloadBytes: number;
  downloadMs: number;
  /** True if it was already on the phone, so the download time means nothing. */
  cached: boolean;
  trials: Trial[];
  webgpuSkipped?: string;
  chosen?: Backend;
  voices: VoiceResult[];
  error?: string;
  finished: boolean;
}

export type HourAnswer = 'yes' | 'maybe' | 'no';
export interface Rating {
  naturalness?: number;
  hour?: HourAnswer;
}

export interface LongResult {
  modelId: string;
  voiceId: string;
  backend: Backend;
  clip: Clip;
  /** Speed during each minute of finished audio, in order. */
  speeds: number[];
  wentToBackground: boolean;
  verdict?: HourAnswer;
  /** Set when the faster setting failed and another one made this sample. */
  note?: string;
}

export interface Session {
  startedAt: number;
  /** Order in which models are prepared, so nothing can be guessed from it. */
  order: string[];
  /** Order in which clips are listened to, unrelated to `order`. Entries are "model/voice". */
  listening: string[];
  models: Record<string, ModelResult>;
  ratings: Record<string, Rating>;
  revealed: boolean;
  /** The test left the screen at some point, so its timings may be too slow. */
  wentToBackground: boolean;
  long: LongResult[];
}

/** Models worth another attempt: they failed for a reason other than being unable to run, or too slow. */
export const retryable = (session: Session): string[] =>
  session.order.filter((id) => {
    const m = session.models[id];
    return !!m?.error && !m.voices.length && (!m.trials.length || m.trials.some((t) => t.ok && t.speed! >= GIVE_UP_SPEED));
  });

/** Hide the names again and put the voices still to be made first in the list. Ratings are kept. */
export function retryFailed(session: Session): void {
  const again = retryable(session);
  for (const id of again) {
    session.models[id].error = undefined;
    session.models[id].finished = false;
  }
  const isNew = (key: string) => again.includes(key.split('/')[0]);
  session.listening = [...session.listening.filter(isNew), ...session.listening.filter((k) => !isNew(k))];
  session.revealed = false;
}

/** People speak at 12 to 20 letters a second. Far less audio than that means words are missing. */
export const tooShort = (text: string, seconds: number): boolean => seconds < text.length / 50;

/** Slower than this is hopeless, so the full recordings are not made. */
export const GIVE_UP_SPEED = 0.5;

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function newSession(random: () => number = Math.random): Session {
  return {
    startedAt: Date.now(),
    order: shuffle(MODELS.map((m) => m.id), random),
    listening: shuffle(MODELS.flatMap((m) => m.voices.map((v) => `${m.id}/${v.id}`)), random),
    models: {},
    ratings: {},
    revealed: false,
    wentToBackground: false,
    long: [],
  };
}

export interface Entry {
  key: string;
  /** "Voice A": all that is shown until the reveal. */
  label: string;
  model: ModelResult;
  voice: VoiceResult;
}

/** The clips that were made, in listening order, under neutral labels. */
export function entries(session: Session): Entry[] {
  const found: Entry[] = [];
  for (const key of session.listening) {
    const [modelId, voiceId] = key.split('/');
    const model = session.models[modelId];
    const voice = model?.voices.find((v) => v.voiceId === voiceId);
    if (model && voice) found.push({ key, label: `Voice ${String.fromCharCode(65 + found.length)}`, model, voice });
  }
  return found;
}

export const preparationDone = (s: Session): boolean => s.order.every((id) => s.models[id]?.finished);
/** The user's own answers, small enough to save instantly on every tap. */
export interface Answers {
  startedAt: number;
  ratings: Record<string, Rating>;
  verdicts: Record<string, HourAnswer>;
}

export const answersOf = (session: Session): Answers => ({
  startedAt: session.startedAt,
  ratings: session.ratings,
  verdicts: Object.fromEntries(session.long.flatMap((l) => (l.verdict ? [[l.modelId, l.verdict]] : []))),
});

/** Put back answers that the slower full save may have missed. Answers from another test are ignored. */
export function restoreAnswers(session: Session, answers: Answers | null): void {
  if (answers?.startedAt !== session.startedAt) return;
  session.ratings = answers.ratings;
  for (const l of session.long) l.verdict = answers.verdicts[l.modelId] ?? l.verdict;
}

export const isRated = (r?: Rating): boolean => r?.naturalness !== undefined && r.hour !== undefined;

const HOUR_POINTS: Record<HourAnswer, number> = { yes: 5, maybe: 2.5, no: 0 };

/** Out of 10. Listening for an hour is the whole purpose, so it counts as much as naturalness. */
export const score = (r: Rating): number => (r.naturalness ?? 0) + (r.hour ? HOUR_POINTS[r.hour] : 0);

export interface Ranked extends Entry {
  score: number;
  /** Loading the saved model, plus the first sentence: what pressing play would cost. */
  startMs: number;
  fastEnough: boolean;
}

/** Best first. Naturalness decides; speed only breaks ties. */
export function rank(session: Session): Ranked[] {
  return entries(session)
    .map((entry) => {
      const trial = entry.model.trials.find((t) => t.ok && t.backend === entry.model.chosen);
      const startMs = (trial?.loadMs ?? 0) + entry.voice.firstAudioMs;
      return {
        ...entry,
        score: score(session.ratings[entry.key] ?? {}),
        startMs,
        fastEnough: entry.voice.speed >= TARGET_SPEED && startMs <= TARGET_START_MS,
      };
    })
    .sort((a, b) => b.score - a.score || b.voice.speed - a.voice.speed);
}

/** The best voice from each of the two best models. */
export function topTwo(session: Session): Ranked[] {
  const ranked = rank(session);
  const best = [...ranked.filter((r) => r.fastEnough), ...ranked.filter((r) => !r.fastEnough)].filter(
    (r, i, all) => all.findIndex((x) => x.model.modelId === r.model.modelId) === i,
  );
  return best.slice(0, 2).sort((a, b) => b.score - a.score);
}

const NATURAL_ENOUGH = 6; // For example 3.5 of 5 with "maybe", or 1 of 5 with "yes".

export function recommend(session: Session): { pick: Ranked | null; text: string } {
  const ranked = rank(session);
  if (!ranked.length) return { pick: null, text: 'No model produced any audio on this phone. The errors below say why.' };
  const name = (r: Ranked) => `${modelById(r.model.modelId).name} (${voiceName(r.model.modelId, r.voice.voiceId)})`;
  const best = ranked[0];
  const usable = ranked.find((r) => r.fastEnough && r.score >= NATURAL_ENOUGH);
  if (usable === best) return { pick: best, text: `${name(best)} was your favourite, and it meets both speed targets.` };
  if (usable) {
    return {
      pick: usable,
      text: `You liked ${name(best)} most, but it missed a speed target. ${name(usable)} is the best one that is fast enough.`,
    };
  }
  if (best.score < NATURAL_ENOUGH) {
    return { pick: null, text: 'None of these voices scored well enough for long listening. Send the report below, and we can look at alternatives.' };
  }
  return { pick: null, text: `You liked ${name(best)} most, but no voice you liked met both speed targets. You could prepare chapters ahead of time, or accept a lower-rated but faster voice.` };
}

export const voiceName = (modelId: string, voiceId: string): string =>
  modelById(modelId).voices.find((v) => v.id === voiceId)?.name ?? voiceId;

/** Compare the last three minutes with the first three: heat slows a phone down gradually. */
export function slowdown(speeds: number[]): { first: number; last: number; percent: number } | null {
  if (speeds.length < 6) return null;
  const mean = (xs: number[]) => xs.length / xs.reduce((sum, x) => sum + 1 / x, 0);
  const first = mean(speeds.slice(0, 3));
  const last = mean(speeds.slice(-3));
  return { first, last, percent: Math.round((1 - last / first) * 100) };
}

/**
 * Record that the page died while a model was running, so that the next attempt skips the
 * setting that killed it instead of crashing in the same place forever.
 */
export function applyCrash(session: Session, entry: { modelId: string; backend: Backend | null; stage: string }): void {
  const model = session.models[entry.modelId];
  if (!entry.backend || !model || entry.stage === 'long') return;
  const failed: Trial = {
    backend: entry.backend,
    ok: false,
    error: `iOS closed the page while this was ${entry.stage}. It probably ran out of memory.`,
  };
  model.trials = [...model.trials.filter((t) => t.backend !== entry.backend), failed];
}
