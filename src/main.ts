import './style.css';
import { Journal, explainEnding } from './bench/journal';
import type { HourAnswer, LongResult, Session } from './bench/session';
import {
  TARGET_SPEED, TARGET_START_MS, answersOf, applyCrash, entries, isRated, newSession, preparationDone, rank, recommend, restoreAnswers, retryFailed, retryable, slowdown, topTwo, voiceName,
} from './bench/session';
import { runLong, runModel, type RunHooks } from './bench/runner';
import { MODELS, filesFor, modelById } from './engine/models';
import { deleteModels } from './engine/download';
import { type DeviceFacts, deviceFacts, deviceRows, isHomeScreen } from './device';
import { type Clip, clipToWav } from './lib/clip';
import { store } from './lib/store';
import { SHORT_PASSAGE } from './passages';
import { type LockAnswers, buildReport, megabytes, seconds, times, trialLines } from './report';

type Child = Node | string | false | null | undefined;
type Props = Record<string, unknown>;

/** Create an element. Text always goes in as text, never as HTML. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el) (el as unknown as Props)[key] = value;
    else if (value !== false && value != null) el.setAttribute(key, String(value));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

const LOCK_KEY = 'epub-listener.lock';
const CHOICE_KEY = 'epub-listener.choice';
const ANSWERS_KEY = 'epub-listener.answers';
const journal = new Journal();
const where = isHomeScreen() ? 'Home Screen app' : 'Safari';

let session: Session | null = null;
let facts: DeviceFacts | null = null;
let notice: { title: string; text: string } | null = null;
let failure: string | null = null;
let running: { controller: AbortController; title: string; stage: string; fraction: number } | null = null;
let lock: Record<string, LockAnswers> = JSON.parse(localStorage.getItem(LOCK_KEY) ?? '{}');
let choice: string | null = localStorage.getItem(CHOICE_KEY);

const save = async () => {
  if (!session) return;
  // The full save finishes a moment later, and closing the page can cancel it. This one is instant.
  localStorage.setItem(ANSWERS_KEY, JSON.stringify(answersOf(session)));
  await store.set('state', 'session', session);
};

// ---------------------------------------------------------------- running tests

/** Screen on, one run at a time, and a note kept up to date in case iOS closes the page. */
async function run(title: string, work: (hooks: RunHooks) => Promise<void>): Promise<void> {
  if (running) return;
  const controller = new AbortController();
  running = { controller, title, stage: 'Starting', fraction: 0 };
  failure = notice = null;
  player.pause();
  let wakeLock: WakeLockSentinel | null = null;
  const keepAwake = async () => {
    if (!document.hidden) wakeLock = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null;
  };
  const onVisibility = () => {
    journal.update({ hiddenAt: document.hidden ? Date.now() : null });
    if (document.hidden && session) session.wentToBackground = true;
    void keepAwake();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const heartbeat = setInterval(() => journal.update({ aliveAt: Date.now() }), 2000);
  await keepAwake();
  render();
  try {
    await work({
      journal,
      signal: controller.signal,
      save,
      onStage: (stage, fraction) => {
        if (!running) return;
        Object.assign(running, { stage, fraction });
        updateProgress();
      },
    });
  } catch (error) {
    if (!controller.signal.aborted) failure = error instanceof Error ? error.message : String(error);
  } finally {
    clearInterval(heartbeat);
    document.removeEventListener('visibilitychange', onVisibility);
    await (wakeLock as WakeLockSentinel | null)?.release().catch(() => {});
    journal.end();
    facts = await deviceFacts(); // Storage has changed.
    running = null;
    render();
  }
}

async function prepare(): Promise<void> {
  if (!session) {
    session = newSession();
    void navigator.storage?.persist?.().catch(() => false);
  }
  const current = session;
  await run('Making the recordings', async (hooks) => {
    for (const [i, id] of current.order.entries()) {
      if (current.models[id]?.finished) continue;
      hooks.signal.throwIfAborted();
      await runModel(current, id, {
        ...hooks,
        // Names stay hidden: only the position is shown.
        onStage: (stage, f) => hooks.onStage(`Model ${i + 1} of ${current.order.length}: ${stage.toLowerCase()}`, (i + f) / current.order.length),
      });
    }
  });
}

async function makeLong(): Promise<void> {
  const current = session!;
  await run('Making the 15-minute samples', async (hooks) => {
    const picks = topTwo(current).filter((p) => !current.long.some((l) => l.modelId === p.model.modelId));
    for (const [i, pick] of picks.entries()) {
      await runLong(current, pick.model.modelId, pick.voice.voiceId, {
        ...hooks,
        onStage: (stage, f) => hooks.onStage(`Sample ${i + 1} of ${picks.length}: ${stage}`, (i + f) / picks.length),
      });
    }
  });
}

async function tryAgain(): Promise<void> {
  stopPlayer();
  retryFailed(session!);
  await save();
  await prepare();
  window.scrollTo(0, 0);
}

async function startOver(): Promise<void> {
  if (!confirm('Delete these recordings and ratings, and start a new blind test?')) return;
  stopPlayer();
  await store.clear('audio');
  await store.delete('state', 'session');
  localStorage.removeItem(CHOICE_KEY);
  session = choice = null;
  render();
}

async function removeModels(): Promise<void> {
  if (!confirm('Delete the downloaded voice models? Your recordings and ratings stay.')) return;
  await deleteModels();
  facts = await deviceFacts();
  render();
}

// ---------------------------------------------------------------- player

const player = h('audio', { controls: true, preload: 'auto' });
const playerTitle = h('strong');
const playerBar = h('div', { className: 'player', hidden: true, role: 'region', 'aria-label': 'Player' }, playerTitle, player);
let playing: string | null = null;
let playerUrl: string | null = null;

function stopPlayer(): void {
  player.pause();
  player.removeAttribute('src');
  if (playerUrl) URL.revokeObjectURL(playerUrl);
  playerUrl = playing = null;
  playerBar.hidden = true;
}

async function play(id: string, title: string, load: () => Promise<Blob>): Promise<void> {
  if (playing === id) return player.paused ? player.play() : player.pause();
  stopPlayer();
  try {
    const url = URL.createObjectURL(await load());
    playerUrl = url;
    playing = id;
    player.src = url;
    playerTitle.textContent = title;
    playerBar.hidden = false;
    setMediaSession(title);
    await player.play();
  } catch (error) {
    // Safari may want a second tap when loading took a while; the player is on screen for that.
    if (!(error instanceof DOMException && ['NotAllowedError', 'AbortError'].includes(error.name))) {
      failure = error instanceof Error ? error.message : String(error);
      render();
    }
  }
  updatePlayButtons();
}

function setMediaSession(title: string): void {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title,
    artist: 'EPUB Listener',
    artwork: [{ src: new URL('icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }],
  });
  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => void player.play()],
    ['pause', () => player.pause()],
    ['seekbackward', () => (player.currentTime = Math.max(0, player.currentTime - 15))],
    ['seekforward', () => (player.currentTime = Math.min(player.duration, player.currentTime + 30))],
    ['seekto', (d) => d.seekTime !== undefined && (player.currentTime = d.seekTime)],
  ];
  for (const [action, handler] of handlers) navigator.mediaSession.setActionHandler(action, handler);
}

const playButton = (id: string, title: string, load: () => Promise<Blob>) =>
  h('button', { className: 'play', 'data-play': id, 'data-title': title, onclick: () => void play(id, title, load) }, 'Play');

function updatePlayButtons(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-play]')) {
    const active = button.dataset.play === playing && !player.paused;
    button.textContent = active ? 'Pause' : 'Play';
    button.setAttribute('aria-label', `${active ? 'Pause' : 'Play'} ${button.dataset.title}`);
  }
}
for (const event of ['play', 'pause', 'ended']) player.addEventListener(event, updatePlayButtons);

const clipButton = (id: string, title: string, clip: Clip) => playButton(id, title, () => clipToWav(clip));

// ---------------------------------------------------------------- sections

const card = (title: string, ...children: Child[]) => h('section', {}, h('h2', {}, title), ...children);
const button = (label: string, onclick: () => void, className = '') => h('button', { onclick, className, disabled: !!running }, label);

function choices<T extends string | number>(
  legend: string, name: string, options: [T, string][], value: T | undefined, onPick: (value: T) => void, disabled = false,
): HTMLElement {
  return h('fieldset', { disabled }, h('legend', {}, legend), h('div', { className: 'options' },
    ...options.map(([option, label]) =>
      h('label', {}, h('input', { type: 'radio', name, checked: option === value, onchange: () => onPick(option) }), h('span', {}, label)),
    )));
}

const HOUR: [HourAnswer, string][] = [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No']];

const progressText = h('p', { 'aria-live': 'polite' });
const progressBar = h('progress', { max: 1 });
function updateProgress(): void {
  if (!running) return;
  if (progressText.textContent !== running.stage) progressText.textContent = running.stage;
  progressBar.value = running.fraction;
}

function progressCard(): HTMLElement {
  updateProgress();
  return card(running!.title, progressText, progressBar,
    h('p', { className: 'quiet' }, 'Keep this page open. The screen stays on by itself, because iOS stops the work when the phone locks or you switch apps.'),
    h('button', { onclick: () => running?.controller.abort() }, 'Stop'));
}

function prepareCard(): HTMLElement {
  const total = MODELS.reduce((sum, m) => sum + filesFor(m).reduce((s, f) => s + f.bytes, 0), 0);
  const started = session && Object.keys(session.models).length > 0;
  const made = session?.order.filter((id) => session!.models[id]?.finished).length ?? 0;
  return card('1. Make the recordings',
    h('p', {}, `${MODELS.length} voice models each read the same two-minute passage in two voices. You will not see which is which until you have rated them all.`),
    h('p', { className: 'quiet' }, `Downloads about ${megabytes(total)}, so use Wi-Fi. Charge the phone first, or keep it plugged in.`),
    !!started && h('p', {}, `${made} of ${session!.order.length} models are finished.`),
    button(started ? 'Continue' : 'Start the test', () => void prepare(), 'primary'));
}

function listenCard(current: Session): HTMLElement {
  const list = entries(current);
  const rated = list.filter((e) => isRated(current.ratings[e.key])).length;
  const reveal = h('button', { className: 'primary', disabled: rated < list.length || !!running, onclick: () => {
    current.revealed = true;
    void save();
    stopPlayer();
    render();
    window.scrollTo(0, 0);
  } }, 'Reveal the results');
  const count = h('p', { 'aria-live': 'polite' }, `${rated} of ${list.length} rated.`);
  const rate = (key: string, change: object) => {
    current.ratings[key] = { ...current.ratings[key], ...change };
    void save();
    const now = list.filter((e) => isRated(current.ratings[e.key])).length;
    count.textContent = `${now} of ${list.length} rated.`;
    reveal.disabled = now < list.length;
  };
  return card('2. Listen and rate',
    h('p', {}, 'Use the headphones or speaker you would use for a book. You do not have to finish a clip to rate it.'),
    h('details', {}, h('summary', {}, 'Read the passage'), ...SHORT_PASSAGE.map((p) => h('p', {}, p))),
    ...list.map((e) => h('article', {},
      h('div', { className: 'row' }, h('h3', {}, e.label), clipButton(`short:${e.key}`, e.label, e.voice.clip)),
      choices('How natural is it?', `natural-${e.label}`, [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']], current.ratings[e.key]?.naturalness, (naturalness) => rate(e.key, { naturalness })),
      choices('Could you listen for an hour?', `hour-${e.label}`, HOUR, current.ratings[e.key]?.hour, (hour) => rate(e.key, { hour })),
    )),
    !list.length && h('p', {}, 'No model managed to make a recording. Reveal the results to see the errors.'),
    count, reveal);
}

function resultsCard(current: Session): HTMLElement {
  const ranked = rank(current);
  const { text } = recommend(current);
  const failed = retryable(current);
  const pick = (label: string) => {
    choice = label;
    localStorage.setItem(CHOICE_KEY, label);
    render();
  };
  const verdict = (ok: boolean, s: string) => h('span', { className: ok ? 'good' : 'bad' }, `${s} ${ok ? '(meets target)' : '(misses target)'}`);
  return card('3. Results',
    h('p', { className: 'lead' }, text),
    failed.length > 0 && h('div', { className: 'callout' },
      h('h3', {}, `${failed.length} ${failed.length === 1 ? 'model' : 'models'} could not be tested`),
      h('p', {}, `${failed.map((id) => modelById(id).name).join(' and ')} did not finish, so you have not heard ${failed.length === 1 ? 'it' : 'them'} yet. Your other recordings and ratings are kept, and the names are hidden again until you have rated the new voices.`),
      button('Try again', () => void tryAgain(), 'primary')),
    h('p', { className: 'quiet' }, `The final choice is yours. Targets: at least ${TARGET_SPEED}× real time, and sound within ${TARGET_START_MS / 1000} seconds of pressing play, including loading the model.`),
    current.wentToBackground && h('p', { className: 'quiet' }, 'The app left the screen during the test, so some speeds may be lower than they should be.'),
    ...ranked.map((r) => {
      const label = `${modelById(r.model.modelId).name}, ${voiceName(r.model.modelId, r.voice.voiceId)}`;
      const rating = current.ratings[r.key] ?? {};
      return h('article', {},
        h('div', { className: 'row' }, h('div', {}, h('h3', {}, label), h('p', { className: 'quiet' }, `You knew it as ${r.label}`)), clipButton(`short:${r.key}`, label, r.voice.clip)),
        h('dl', {},
          h('dt', {}, 'Your score'), h('dd', {}, `${r.score.toFixed(1)} of 10 (natural ${rating.naturalness ?? '–'} of 5, an hour: ${rating.hour ?? '–'})`),
          h('dt', {}, 'Speed'), h('dd', {}, verdict(r.voice.speed >= TARGET_SPEED, `${times(r.voice.speed)} real time`)),
          h('dt', {}, 'Play to sound'), h('dd', {}, verdict(r.startMs <= TARGET_START_MS, seconds(r.startMs)))),
        button(choice === label ? 'Chosen' : 'Choose this voice', () => pick(label), choice === label ? 'primary' : ''));
    }),
    h('h3', {}, 'About the models'),
    ...current.order.map((id) => {
      const model = modelById(id);
      const result = current.models[id];
      return h('details', {}, h('summary', {}, model.name, !!result?.error && h('span', { className: 'bad' }, ' failed')),
        h('dl', {},
          h('dt', {}, 'Download'), h('dd', {}, `${megabytes(result?.downloadBytes ?? 0)}${result?.cached ? '' : ` in ${seconds(result?.downloadMs ?? 0)}`}`),
          h('dt', {}, 'License'), h('dd', {}, [model.license, model.licenseNote].filter(Boolean).join('. ')),
          h('dt', {}, 'Upkeep'), h('dd', {}, model.maintenance)),
        ...(result ? trialLines(result).map((line) => h('p', {}, line)) : []),
        !!result?.error && h('p', { className: 'bad' }, result.error));
    }),
    h('div', { className: 'buttons' }, button('Start a new blind test', () => void startOver()), button('Delete voice models', () => void removeModels())));
}

function longCard(current: Session): HTMLElement {
  const picks = topTwo(current);
  const waiting = picks.filter((p) => !current.long.some((l) => l.modelId === p.model.modelId));
  const show = (l: LongResult) => {
    const slow = slowdown(l.speeds);
    const label = `${modelById(l.modelId).name}, ${voiceName(l.modelId, l.voiceId)}`;
    return h('article', {},
      h('div', { className: 'row' }, h('h3', {}, label), clipButton(`long:${l.modelId}`, `15 minutes: ${label}`, l.clip)),
      !!slow && h('p', {}, slow.percent > 5
        ? `It slowed by ${slow.percent}% as the phone warmed up, from ${times(slow.first)} to ${times(slow.last)}.`
        : `No real slowdown: ${times(slow.first)} at the start, ${times(slow.last)} at the end.`),
      h('p', { className: 'quiet' }, `Speed through the recording, about once a minute: ${l.speeds.map((s) => s.toFixed(1)).join(', ')}`),
      !!l.note && h('p', { className: 'bad' }, `${l.note} This sample was made with ${l.backend === 'webgpu' ? 'WebGPU' : 'WASM'} instead.`),
      l.wentToBackground && h('p', { className: 'quiet' }, 'The app left the screen while this was made, so its speeds are not reliable.'),
      choices('Still comfortable? Could you listen for an hour?', `long-${l.modelId}`, HOUR, l.verdict, (verdict) => {
        l.verdict = verdict;
        void save();
      }));
  };
  return card('4. Fifteen minutes',
    h('p', {}, 'Some voices are pleasant for two minutes and tiring after ten. This makes a longer story with your two best models, and checks whether heat slows the phone down.'),
    ...current.long.map(show),
    waiting.length > 0 && button(`Make ${waiting.length === 1 ? 'the other sample' : 'both samples'}`, () => void makeLong(), 'primary'),
    waiting.length > 0 && h('p', { className: 'quiet' }, `Takes about ${Math.ceil(waiting.reduce((sum, p) => sum + 15 / p.voice.speed, 0))} minutes at the speeds measured so far.`));
}

const LOCK_QUESTIONS = [
  'Keeps playing for 2 minutes with the phone locked',
  'Lock screen shows the title and works for play and pause',
  'Lock screen skip buttons work',
  'Keeps playing while you use another app',
  'After closing and reopening the app, Play works again',
];

function lockCard(): HTMLElement {
  const answers = lock[where] ?? {};
  return card('Lock screen test',
    h('p', {}, `A 10-minute recording that announces each minute, to check playback with the phone locked. You have this open in: ${where}. Please test it in both Safari and the Home Screen app; each keeps its own answers.`),
    h('div', { className: 'row' }, h('h3', {}, 'Lock screen recording'), playButton('lock', 'Lock screen recording', async () => {
      const response = await fetch('lockscreen-test.m4a');
      if (!response.ok) throw new Error(`The recording could not be loaded (HTTP ${response.status}).`);
      return new Blob([await response.arrayBuffer()], { type: 'audio/mp4' });
    })),
    ...LOCK_QUESTIONS.map((q, i) => choices(q, `lock-${i}`, [['yes', 'Yes'], ['no', 'No']], answers[q], (answer) => {
      lock = { ...lock, [where]: { ...lock[where], [q]: answer } };
      localStorage.setItem(LOCK_KEY, JSON.stringify(lock));
    })));
}

function reportCard(): HTMLElement {
  const box = h('textarea', { readOnly: true, rows: 8, 'aria-label': 'Report', hidden: true });
  const status = h('p', { 'aria-live': 'polite' });
  return card('Send me the results',
    h('p', {}, 'Copies the numbers, your ratings and your choice as text. Nothing is sent anywhere until you paste it.'),
    h('button', { className: 'primary', onclick: async () => {
      const text = buildReport(session, facts, lock, choice);
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = 'Copied. Paste it into our chat.';
      } catch {
        box.hidden = false;
        box.value = text;
        box.select();
        status.textContent = 'Copying was blocked. Select this text and copy it.';
      }
    } }, 'Copy report'), status, box);
}

function deviceCard(): HTMLElement {
  return h('details', { className: 'device' }, h('summary', {}, 'What this phone supports'),
    h('dl', {}, ...(facts ? deviceRows(facts).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]) : [])),
    h('p', { className: 'quiet' }, `Build ${__BUILD__}`));
}

const app = document.querySelector<HTMLElement>('#app')!;
document.body.append(playerBar);

function render(): void {
  const ready = !!session && preparationDone(session);
  app.replaceChildren(
    h('header', {}, h('h1', {}, 'EPUB Listener'), h('p', {}, 'Phase 1: choose a voice')),
    ...[
      notice && h('section', { className: 'notice', role: 'status' }, h('h2', {}, notice.title), h('p', {}, notice.text)),
      failure && h('section', { className: 'notice', role: 'alert' }, h('h2', {}, 'Something went wrong'), h('p', {}, failure)),
      !!facts && !facts.isolated && h('section', { className: 'notice' }, h('h2', {}, 'Speeds will be too low'), h('p', {}, 'This page could not switch on multi-core processing. Close it fully and open it again before testing.')),
      running && progressCard(),
      !running && !ready && prepareCard(),
      !running && ready && !session!.revealed && listenCard(session!),
      !running && session?.revealed && resultsCard(session),
      !running && session?.revealed && entries(session).length > 0 && longCard(session),
      !running && lockCard(),
      !running && reportCard(),
      deviceCard(),
    ].filter((x): x is HTMLElement => x instanceof HTMLElement),
  );
  updatePlayButtons();
}

// ---------------------------------------------------------------- start

/** Tell the user what happened if the last run never finished, and avoid repeating it. */
async function checkLastRun(): Promise<void> {
  const entry = journal.read();
  if (!entry) return;
  journal.end();
  const ending = explainEnding(entry);
  const position = session ? session.order.indexOf(entry.modelId) + 1 : 0;
  const name = session?.revealed ? modelById(entry.modelId).name : `model ${position} of ${MODELS.length}`;
  const ran = Math.max(1, Math.round((entry.aliveAt - entry.startedAt) / 1000));
  const doing = { downloading: 'downloading', loading: 'loading', speaking: 'recording', long: 'making the 15-minute sample' }[entry.stage];
  if (ending === 'crashed') {
    if (session) {
      applyCrash(session, entry);
      await save();
    }
    notice = {
      title: 'The last test ended unexpectedly',
      text: `iOS closed the page while ${name} was ${doing}, about ${ran} seconds into that step. The usual cause is running out of memory. ${entry.stage === 'long' ? 'You can try that sample again.' : 'Continue, and the test will skip the setting that failed.'}`,
    };
  } else {
    notice = {
      title: 'The last test was interrupted',
      text: ending === 'closed'
        ? `The page was closed or reloaded while ${name} was ${doing}. Everything finished before that is saved.`
        : `The app was in the background when it stopped, while ${name} was ${doing}. iOS often closes apps there, so this does not count against the model. Continue when you are ready.`,
    };
  }
}

/**
 * GitHub Pages cannot send the two headers that unlock multi-core processing, so the service
 * worker adds them. They only apply from the second load, hence one automatic reload.
 */
async function setUpServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register(`sw.js?v=${encodeURIComponent(__BUILD__)}`);
    if (self.crossOriginIsolated || sessionStorage.getItem('reloaded')) return;
    await navigator.serviceWorker.ready;
    sessionStorage.setItem('reloaded', '1');
    location.reload();
    await new Promise(() => {});
  } catch (error) {
    console.warn('Service worker unavailable:', error);
  }
}

addEventListener('pagehide', () => journal.update({ closed: true }));
addEventListener('pageshow', () => journal.update({ closed: false }));

async function start(): Promise<void> {
  try {
    session = (await store.get<Session>('state', 'session')) ?? null;
    if (session) restoreAnswers(session, JSON.parse(localStorage.getItem(ANSWERS_KEY) ?? 'null'));
    if (session?.long.some((l) => !l.speeds.length)) {
      // An earlier version kept samples in which the model had stopped speaking.
      session.long = session.long.filter((l) => l.speeds.length);
      await save();
      notice = { title: 'Please make the 15-minute samples again', text: 'The last one had less than a minute of speech in it: the voice model stopped speaking and the app did not notice. It checks for that now.' };
    }
    await checkLastRun();
  } catch (error) {
    failure = `Saved results could not be opened: ${error instanceof Error ? error.message : error}`;
  }
  render();
  await setUpServiceWorker();
  facts = await deviceFacts();
  if (!running) render();
}

void start();
