import type { DeviceFacts } from './device';
import { deviceRows } from './device';
import { modelById } from './engine/models';
import { clipSeconds } from './lib/clip';
import type { ModelResult, Session } from './bench/session';
import { rank, recommend, slowdown, voiceName } from './bench/session';

export const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
export const megabytes = (bytes: number): string => `${Math.round(bytes / 1e6)} MB`;
export const times = (speed: number): string => `${speed.toFixed(1)}×`;

export const trialLines = (model: ModelResult): string[] => [
  ...model.trials.map((t) =>
    t.ok
      ? `${t.backend === 'webgpu' ? 'WebGPU' : `WASM, ${t.threads} thread${t.threads === 1 ? '' : 's'}`}: ${times(t.speed!)} real time, loads in ${seconds(t.loadMs!)}, first sentence ${seconds(t.firstAudioMs!)}${t.backend === model.chosen ? ' (used)' : ''}`
      : `${t.backend === 'webgpu' ? 'WebGPU' : 'WASM'} failed: ${t.error}`,
  ),
  ...(model.webgpuSkipped ? [`WebGPU not tried: ${model.webgpuSkipped}`] : []),
];

export interface LockAnswers {
  [question: string]: string;
}

/** Plain text to paste into the chat. It holds test results only, nothing personal. */
export function buildReport(
  session: Session | null, facts: DeviceFacts | null, lock: Record<string, LockAnswers>, choice: string | null,
): string {
  const out = [`EPUB Listener, phase 1 report (build ${__BUILD__})`, ''];
  if (facts) out.push(...deviceRows(facts).map(([k, v]) => `${k}: ${v}`), '');
  if (session?.revealed) {
    out.push('VOICES, best first');
    for (const r of rank(session)) {
      const rating = session.ratings[r.key] ?? {};
      out.push(
        `${r.score.toFixed(1)}/10  ${modelById(r.model.modelId).name}, ${voiceName(r.model.modelId, r.voice.voiceId)}: natural ${rating.naturalness ?? '-'}/5, hour ${rating.hour ?? '-'}, ${times(r.voice.speed)}, start ${seconds(r.startMs)}, clip ${Math.round(clipSeconds(r.voice.clip))} s`,
      );
    }
    out.push('', 'MODELS');
    for (const id of session.order) {
      const m = session.models[id];
      if (!m) continue;
      out.push(`${modelById(id).name}: ${megabytes(m.downloadBytes)}${m.cached ? '' : ` in ${seconds(m.downloadMs)}`}`);
      out.push(...trialLines(m).map((l) => `  ${l}`));
      if (m.error) out.push(`  Error: ${m.error}`);
    }
    if (session.wentToBackground) out.push('', 'Note: the app left the screen during the test, so some speeds may be too low.');
    for (const l of session.long) {
      const slow = slowdown(l.speeds);
      out.push(
        '', `15 MINUTES, ${modelById(l.modelId).name}, ${voiceName(l.modelId, l.voiceId)} (${l.backend})`,
        `Speed about once a minute: ${l.speeds.map((s) => s.toFixed(1)).join(' ')}`,
        ...(l.note ? [l.note] : []),
        slow ? `Slowdown: ${slow.percent}% (${times(slow.first)} to ${times(slow.last)})` : 'Too short to judge slowdown',
        `Could listen for an hour: ${l.verdict ?? 'not answered'}${l.wentToBackground ? '; the app left the screen' : ''}`,
      );
    }
    out.push('', `App's suggestion: ${recommend(session).text}`, `My choice: ${choice ?? 'not chosen yet'}`);
  } else out.push('The voice test is not finished.');
  for (const [where, answers] of Object.entries(lock)) {
    out.push('', `LOCK SCREEN, ${where}`, ...Object.entries(answers).map(([q, a]) => `${q}: ${a}`));
  }
  return out.join('\n');
}
