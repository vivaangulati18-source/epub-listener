import { describe, expect, it } from 'vitest';
import { MODELS } from '../src/engine/models';
import { Journal, explainEnding } from '../src/bench/journal';
import type { HourAnswer, Session } from '../src/bench/session';
import { answersOf, applyCrash, entries, newSession, preparationDone, rank, recommend, restoreAnswers, retryFailed, retryable, slowdown, topTwo } from '../src/bench/session';
import { tooShort } from '../src/lib/text';

const clip = { key: 'k', parts: 1, samples: 24000, sampleRate: 24000, gain: 1 };

/** A finished session in which each model has the given speed and rating. */
function finished(scores: Record<string, { speed: number; natural: number; hour: HourAnswer; loadMs?: number }>): Session {
  const session = newSession(() => 0.5);
  for (const id of session.order) {
    const s = scores[id];
    const model = MODELS.find((m) => m.id === id)!;
    session.models[id] = {
      modelId: id, downloadBytes: 1, downloadMs: 1, cached: false, finished: true,
      trials: s ? [{ backend: 'wasm', ok: true, loadMs: s.loadMs ?? 1000, speed: s.speed, firstAudioMs: 500 }] : [{ backend: 'wasm', ok: false, error: 'x' }],
      chosen: s ? 'wasm' : undefined,
      voices: s ? model.voices.map((v) => ({ voiceId: v.id, clip, speed: s.speed, firstAudioMs: 500 })) : [],
    };
    if (s) for (const v of model.voices) session.ratings[`${id}/${v.id}`] = { naturalness: s.natural, hour: s.hour };
  }
  return session;
}

describe('blind test', () => {
  it('includes each voice once, under labels that say nothing', () => {
    const session = finished(Object.fromEntries(MODELS.map((m) => [m.id, { speed: 3, natural: 3, hour: 'yes' as const }])));
    const list = entries(session);
    expect(new Set(list.map((e) => e.key)).size).toBe(MODELS.length * 2);
    expect(list.map((e) => e.label).slice(0, 3)).toEqual(['Voice A', 'Voice B', 'Voice C']);
    expect(preparationDone(session)).toBe(true);
  });

  it('puts naturalness before speed', () => {
    const session = finished({ 'phonon-31m': { speed: 2.5, natural: 5, hour: 'yes' }, 'kitten-2-nano': { speed: 9, natural: 3, hour: 'maybe' } });
    expect(rank(session)[0].model.modelId).toBe('phonon-31m');
    expect(recommend(session).pick?.model.modelId).toBe('phonon-31m');
  });

  it('passes over a favourite that is too slow, and says so', () => {
    const session = finished({ 'kokoro-82m': { speed: 0.8, natural: 5, hour: 'yes' }, 'phonon-31m': { speed: 4, natural: 4, hour: 'yes' } });
    const { pick, text } = recommend(session);
    expect(pick?.model.modelId).toBe('phonon-31m');
    expect(text).toContain('Kokoro');
  });

  it('counts loading time towards pressing play', () => {
    const session = finished({ 'phonon-31m': { speed: 4, natural: 5, hour: 'yes', loadMs: 9000 } });
    expect(recommend(session).pick).toBeNull();
  });

  it('recommends nothing when nothing is good enough, or nothing ran', () => {
    expect(recommend(finished({ 'phonon-31m': { speed: 4, natural: 2, hour: 'no' } })).pick).toBeNull();
    expect(recommend(finished({})).text).toContain('No model');
  });

  it('takes the 15-minute samples from two different models', () => {
    const session = finished({ 'phonon-31m': { speed: 4, natural: 5, hour: 'yes' }, 'kitten-2-mini': { speed: 3, natural: 4, hour: 'yes' }, 'supertonic-3': { speed: 1, natural: 5, hour: 'yes' } });
    expect(topTwo(session).map((t) => t.model.modelId)).toEqual(['phonon-31m', 'kitten-2-mini']);
  });
});

it('retries only models that never got a fair chance, and keeps ratings', () => {
  const session = finished({ 'kitten-2-nano': { speed: 6, natural: 4, hour: 'maybe' } });
  const lost = session.models['kitten-2-mini'];
  Object.assign(lost, { trials: [], error: 'Download stopped' });
  Object.assign(session.models['supertonic-3'], { error: 'It could not run.' }); // Its only setting failed.
  Object.assign(session.models['kokoro-82m'], { trials: [{ backend: 'wasm', ok: true, speed: 0.3 }], error: 'Too slow' });
  session.revealed = true;
  const ratings = structuredClone(session.ratings);
  expect(retryable(session)).toEqual(['kitten-2-mini']);
  retryFailed(session);
  expect(lost).toMatchObject({ finished: false, error: undefined });
  expect(session.revealed).toBe(false);
  expect(session.ratings).toEqual(ratings);
  expect(session.listening.slice(0, 2).sort()).toEqual(['kitten-2-mini/grace', 'kitten-2-mini/vincent']);
  expect(session.listening).toHaveLength(MODELS.length * 2);
});

it('notices when words are missing', () => {
  const text = 'x'.repeat(200);
  expect(tooShort(text, 11)).toBe(false);
  expect(tooShort(text, 0)).toBe(true);
  expect(tooShort(text, 2)).toBe(true);
});

it('measures slowdown from heat', () => {
  expect(slowdown([4, 4, 4, 3, 3, 2, 2, 2])).toEqual({ first: 4, last: 2, percent: 50 });
  expect(slowdown([4, 4])).toBeNull();
});

describe('unexpected endings', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  };

  it('leaves a note only while something is running', () => {
    const storage = memory();
    const journal = new Journal(storage);
    journal.begin('phonon-31m', 'webgpu', 'loading', 1000);
    journal.update({ aliveAt: 5000 });
    expect(new Journal(storage).read()).toMatchObject({ modelId: 'phonon-31m', startedAt: 1000, aliveAt: 5000 });
    journal.end();
    expect(journal.read()).toBeNull();
    journal.update({ aliveAt: 1 });
    expect(journal.read()).toBeNull();
  });

  it('tells a crash from a reload and from being in the background', () => {
    const entry = { modelId: 'x', backend: null, stage: 'loading' as const, startedAt: 0, aliveAt: 0, hiddenAt: null, closed: false };
    expect(explainEnding(entry)).toBe('crashed');
    expect(explainEnding({ ...entry, hiddenAt: 5 })).toBe('background');
    expect(explainEnding({ ...entry, closed: true })).toBe('closed');
  });

  it('does not try the setting that crashed again', () => {
    const session = finished({ 'phonon-31m': { speed: 4, natural: 5, hour: 'yes' } });
    applyCrash(session, { modelId: 'phonon-31m', backend: 'wasm', stage: 'speaking' });
    expect(session.models['phonon-31m'].trials).toEqual([expect.objectContaining({ backend: 'wasm', ok: false })]);
  });

  it('restores the last tap when the full save was cut off, but never from another test', () => {
    const session = finished({ 'phonon-31m': { speed: 4, natural: 5, hour: 'yes' } });
    const answers = JSON.parse(JSON.stringify(answersOf(session)));
    const stale: Session = { ...session, ratings: {} };
    restoreAnswers(stale, answers);
    expect(stale.ratings).toEqual(session.ratings);
    const other: Session = { ...session, startedAt: session.startedAt + 1, ratings: {} };
    restoreAnswers(other, answers);
    restoreAnswers(other, null);
    expect(other.ratings).toEqual({});
  });
});
