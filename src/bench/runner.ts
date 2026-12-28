/** Loads one model at a time, times it, and saves what it says. */
import { backendsFor, createEngine } from '../engine';
import { downloadModel } from '../engine/download';
import type { Model } from '../engine/models';
import { modelById } from '../engine/models';
import type { Backend, TTSEngine } from '../engine/types';
import { LoudnessMeter } from '../lib/audio';
import { ClipWriter, deleteClip } from '../lib/clip';
import { LONG_PASSAGE, SHORT_PASSAGE } from '../passages';
import type { Journal } from './journal';
import type { LongResult, ModelResult, Session, Trial, VoiceResult } from './session';
import { tooShort } from '../lib/text';
import { GIVE_UP_SPEED } from './session';

const WARM_UP = 'The harbour was quiet, and the boats moved a little on the water.';
const TRIAL = 'She opened the window and listened. Somewhere below, a door closed, and then the whole house was still.';
const PARAGRAPH_PAUSE_SECONDS = 0.6;
export const LONG_SECONDS = 15 * 60;

/** Time for Safari to actually hand back the memory of a closed worker. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

export interface RunHooks {
  journal: Journal;
  signal: AbortSignal;
  onStage: (text: string, fraction: number) => void;
  save: () => Promise<void>;
}

/** The model ran without an error but left out words. */
class MissingSpeech extends Error {}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Make both clips for one model. Problems are recorded in the result, not thrown. */
export async function runModel(session: Session, modelId: string, hooks: RunHooks): Promise<void> {
  const model = modelById(modelId);
  const result: ModelResult = (session.models[modelId] ??= {
    modelId, downloadBytes: 0, downloadMs: 0, cached: false, trials: [], voices: [], finished: false,
  });
  const { journal, signal, onStage, save } = hooks;
  let engine: TTSEngine | null = null;
  try {
    journal.begin(modelId, null, 'downloading');
    onStage('Downloading', 0);
    const download = await downloadModel(model, (f) => onStage('Downloading', f * 0.4), signal);
    // After a crash the files are already here; keep the timing of the real download.
    if (!result.downloadBytes) Object.assign(result, { downloadBytes: download.bytes, downloadMs: download.ms, cached: download.cached });

    const { backends, skipped } = backendsFor(model);
    result.webgpuSkipped = skipped;
    for (const backend of backends) {
      if (result.trials.some((t) => t.backend === backend)) continue; // Tried before a crash.
      onStage('Loading and warming up', 0.45);
      result.trials.push(await tryBackend(model, backend, hooks));
      await save();
      await settle();
    }
    for (;;) {
      const best = result.trials.filter((t) => t.ok).sort((a, b) => b.speed! - a.speed!)[0];
      if (!best) throw new Error(result.trials.map((t) => `${t.backend}: ${t.error}`).join(' · ') || 'It could not run.');
      result.chosen = best.backend;
      if (best.speed! < GIVE_UP_SPEED) throw new Error(`Too slow on this phone to be useful: ${best.speed!.toFixed(2)}× real time.`);

      journal.begin(modelId, best.backend, 'loading');
      engine = createEngine(model, best.backend);
      await engine.load();
      await drain(engine, WARM_UP, model.voices[0].id, signal);
      try {
        for (const [i, voice] of model.voices.entries()) {
          if (result.voices.some((v) => v.voiceId === voice.id)) continue;
          journal.begin(modelId, best.backend, 'speaking');
          const share = 0.5 / model.voices.length;
          result.voices.push(
            await speakShort(engine, modelId, voice.id, signal, (f) => onStage('Recording the passage', 0.5 + (i + f) * share)),
          );
          await save();
        }
        break;
      } catch (error) {
        if (!(error instanceof MissingSpeech)) throw error;
        // Note the failure where the results show it, and use the next best setting.
        Object.assign(best, { ok: false, error: error.message });
        result.voices = [];
        engine.dispose();
        engine = null;
        await settle();
      }
    }
    result.finished = true;
  } catch (error) {
    if (signal.aborted) throw error;
    result.error = message(error);
    result.finished = true;
  } finally {
    engine?.dispose();
    journal.end();
    await save();
    await settle();
  }
}

async function drain(engine: TTSEngine, text: string, voice: string, signal: AbortSignal): Promise<void> {
  for await (const _ of engine.speak(text, voice, { signal, fastStart: true }));
}

async function tryBackend(model: Model, backend: Backend, { journal, signal }: RunHooks): Promise<Trial> {
  const engine = createEngine(model, backend);
  journal.begin(model.id, backend, 'loading');
  try {
    const start = performance.now();
    await engine.load();
    const loadMs = performance.now() - start;
    // The first sentence after loading is always slow. It is what a real cold start feels
    // like, so it is what gets reported, but it says nothing about sustained speed.
    const voice = model.voices[0].id;
    const cold = await time(engine, WARM_UP, voice, signal);
    const warm = await time(engine, TRIAL, voice, signal);
    if (warm.meter.broken || warm.meter.level < 0.003) throw new Error('It produced silence or noise instead of speech.');
    return { backend, ok: true, loadMs, firstAudioMs: cold.firstAudioMs, speed: warm.speed, threads: engine.threads };
  } catch (error) {
    if (signal.aborted) throw error;
    return { backend, ok: false, error: message(error) };
  } finally {
    engine.dispose();
  }
}

async function time(engine: TTSEngine, text: string, voice: string, signal: AbortSignal) {
  const meter = new LoudnessMeter(engine.sampleRate);
  const start = performance.now();
  let firstAudioMs = 0;
  let samples = 0;
  for await (const pcm of engine.speak(text, voice, { signal, fastStart: true })) {
    firstAudioMs ||= performance.now() - start;
    samples += pcm.length;
    meter.add(pcm);
  }
  if (tooShort(text, samples / engine.sampleRate)) throw new MissingSpeech('It stopped before the end of a sentence.');
  return { meter, firstAudioMs, speed: samples / engine.sampleRate / ((performance.now() - start) / 1000) };
}

async function speakShort(
  engine: TTSEngine, modelId: string, voiceId: string, signal: AbortSignal, onProgress: (fraction: number) => void,
): Promise<VoiceResult> {
  const key = `short/${modelId}/${voiceId}`;
  await deleteClip(key);
  const writer = new ClipWriter(key, engine.sampleRate);
  const meter = new LoudnessMeter(engine.sampleRate);
  const pause = new Float32Array(Math.round(PARAGRAPH_PAUSE_SECONDS * engine.sampleRate));
  let workMs = 0;
  let spoken = 0;
  let firstAudioMs = 0;
  for (const [i, paragraph] of SHORT_PASSAGE.entries()) {
    let from = performance.now();
    const before = spoken;
    for await (const pcm of engine.speak(paragraph, voiceId, { signal, fastStart: i === 0 })) {
      workMs += performance.now() - from;
      firstAudioMs ||= workMs;
      spoken += pcm.length;
      meter.add(pcm);
      await writer.add(pcm); // Saving is not the model's work, so it is left out of the timing.
      from = performance.now();
    }
    workMs += performance.now() - from;
    if (tooShort(paragraph, (spoken - before) / engine.sampleRate)) throw new MissingSpeech('It left out part of the passage.');
    await writer.add(pause);
    onProgress((i + 1) / SHORT_PASSAGE.length);
  }
  if (meter.broken) throw new Error('The audio contained invalid samples.');
  const clip = { ...(await writer.finish()), gain: meter.gain() };
  return { voiceId, clip, firstAudioMs, speed: spoken / engine.sampleRate / (workMs / 1000) };
}

/** Speak without a break until there are fifteen minutes of audio, noting the speed each minute. */
export async function runLong(
  session: Session, modelId: string, voiceId: string, hooks: RunHooks, targetSeconds = LONG_SECONDS,
): Promise<void> {
  const result = session.models[modelId];
  const others = result.trials.filter((t) => t.ok && t.backend !== result.chosen).map((t) => t.backend);
  let note: string | undefined;
  for (const backend of [result.chosen!, ...others]) {
    try {
      const long = await speakLong(result, voiceId, backend, hooks, targetSeconds);
      session.long = [...session.long.filter((l) => l.modelId !== modelId), { ...long, note }];
      await hooks.save();
      return;
    } catch (error) {
      if (hooks.signal.aborted) throw error;
      note = `${backend === 'webgpu' ? 'WebGPU' : 'WASM'} failed: ${message(error).replace(/\.?$/, '.')}`;
    }
  }
  throw new Error(`${note} No other setting works on this phone.`);
}

async function speakLong(
  result: ModelResult, voiceId: string, backend: Backend, { journal, signal, onStage }: RunHooks, targetSeconds: number,
): Promise<LongResult> {
  const { modelId } = result;
  const model = modelById(modelId);
  const key = `long/${modelId}`;
  await deleteClip(key);
  let wentToBackground = false;
  const onHide = () => (wentToBackground ||= document.hidden);
  document.addEventListener('visibilitychange', onHide);
  journal.begin(modelId, backend, 'long');
  const engine = createEngine(model, backend);
  try {
    onStage('Checking the download', 0);
    await downloadModel(model, () => {}, signal);
    await engine.load();
    await drain(engine, WARM_UP, voiceId, signal);
    const gain = result.voices.find((v) => v.voiceId === voiceId)?.clip.gain ?? 1;
    const writer = new ClipWriter(key, engine.sampleRate, gain);
    const pause = new Float32Array(Math.round(PARAGRAPH_PAUSE_SECONDS * engine.sampleRate));
    const speeds: number[] = [];
    let minuteAudio = 0;
    let minuteWork = 0;
    for (let i = 0; writer.seconds < targetSeconds; i++) {
      const text = LONG_PASSAGE[i % LONG_PASSAGE.length];
      const meter = new LoudnessMeter(engine.sampleRate);
      let spoken = 0;
      let from = performance.now();
      for await (const pcm of engine.speak(text, voiceId, { signal })) {
        minuteWork += (performance.now() - from) / 1000;
        minuteAudio += pcm.length / engine.sampleRate;
        spoken += pcm.length;
        meter.add(pcm);
        await writer.add(pcm);
        from = performance.now();
        if (minuteAudio >= 60) {
          speeds.push(minuteAudio / minuteWork);
          minuteAudio = minuteWork = 0;
        }
      }
      minuteWork += (performance.now() - from) / 1000;
      const seconds = spoken / engine.sampleRate;
      if (tooShort(text, seconds) || meter.broken || (seconds > 1 && meter.level < 0.003)) {
        throw new MissingSpeech(`it stopped speaking ${(writer.seconds / 60).toFixed(1)} minutes in (${seconds.toFixed(1)} s of audio for ${text.length} letters).`);
      }
      await writer.add(pause);
      const latest = speeds.at(-1);
      onStage(
        `${Math.floor(writer.seconds / 60)} of ${Math.round(targetSeconds / 60)} minutes made${latest ? `, now ${latest.toFixed(1)}× real time` : ''}`,
        Math.min(1, writer.seconds / targetSeconds),
      );
    }
    return { modelId, voiceId, backend, clip: await writer.finish(), speeds, wentToBackground };
  } finally {
    document.removeEventListener('visibilitychange', onHide);
    engine.dispose();
    journal.end();
    await settle();
  }
}
