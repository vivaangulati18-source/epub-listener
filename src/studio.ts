/** The Voices screen, and the window that opens over it for the voice that is tapped. */
import { keep } from './lib/local';
import { preparer } from './audio-ui';
import { silentWav } from './lib/audio';
import { SHORT_PASSAGE } from './passages';
import { binIcon, closeIcon, pauseIcon, playIcon, stopIcon } from './ui/icons';
import { card, h } from './ui/dom';
import {
  type Library, type Role, type SavedVoice, assign, findByName, keepVoice, loadLibrary, removeVoice, storeLibrary,
} from './voice/library';
import { PreviewMaker } from './voice/preview';
import {
  LIMITS, PLAIN, PRESETS, VOICES, type VoiceSettings, describePace, describePause, describeVoice,
  describeWarmth, voiceLabel,
} from './voice/settings';

const PASSAGES = {
  story: { label: 'Story', text: [SHORT_PASSAGE[0], SHORT_PASSAGE[8]].join('\n') },
  talk: { label: 'Dialogue', text: SHORT_PASSAGE.slice(1, 5).join('\n') },
  own: { label: 'My text', text: '' },
};
const MAX_TEXT = 1200;

interface Draft {
  passage: keyof typeof PASSAGES;
  text: string;
}
/** What the window is open for. */
interface Opened {
  title: string;
  /** The name to save it under again, for one of the user's own. */
  own: string;
  settings: VoiceSettings;
}

// ---------------------------------------------------------------- what is on screen

const DRAFT_KEY = 'epub-listener.studio';
const draft: Draft = loadDraft();
let opened: Opened = { title: '', own: '', settings: { ...PLAIN } };
let library: Library = loadLibrary();
let message = '';

function loadDraft(): Draft {
  let raw: Partial<Draft> = {};
  try {
    raw = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}');
  } catch { /* Damaged: use the defaults. */ }
  return {
    passage: raw.passage && Object.hasOwn(PASSAGES, raw.passage) ? raw.passage : 'story',
    text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT) : '',
  };
}
const saveDraft = () => keep(DRAFT_KEY, JSON.stringify(draft));

function setLibrary(next: Library): void {
  library = next;
  storeLibrary(library);
}

const currentText = () => (draft.passage === 'own' ? draft.text.trim() : PASSAGES[draft.passage].text);

// ---------------------------------------------------------------- the sample

const maker = new PreviewMaker(preparer.voicebox);
/** Called just before a sample is heard, so that the book can make way. */
let onsample: () => void = () => {};
const player = h('audio', { preload: 'auto' });
const status = h('p', { className: 'status', role: 'status' });
const bar = h('progress', { max: 1, 'aria-label': 'Progress' });
const playLabel = h('span', {});
const playButton = h('button', { className: 'primary', onclick: () => void press() }, playIcon(), playLabel);

/** What the player holds: exactly what it sounded like. */
let loaded: { sound: string; text: string; url: string } | null = null;
let making: AbortController | null = null;

const soundNow = () => `${PreviewMaker.key(currentText(), opened.settings)}|${describeWarmth(opened.settings.warmth)}`;
const isLoaded = () => loaded?.sound === soundNow();

/** iOS only lets a player start by itself later if a tap has started it once. */
let unlocked = false;
function unlock(): void {
  if (unlocked) return;
  unlocked = true;
  const silence = new Blob([silentWav()], { type: 'audio/wav' });
  const url = URL.createObjectURL(silence);
  player.src = url;
  player.play().catch(() => {}).finally(() => URL.revokeObjectURL(url));
}
async function press(): Promise<void> {
  message = '';
  if (making) {
    making.abort(); // A second tap means "stop".
    making = null;
    return updateSample();
  }
  if (isLoaded()) {
    if (player.paused) await start();
    else player.pause();
    return updateSample();
  }
  const text = currentText();
  if (!text) {
    message = 'Paste some text first.';
    return updateSample();
  }
  unlock();
  const sound = soundNow();
  const controller = new AbortController();
  making = controller;
  updateSample();
  try {
    const blob = await maker.make(text, opened.settings, controller.signal, (stage, fraction) => {
      if (making !== controller) return;
      status.textContent = `${stage}…`;
      bar.value = fraction;
    });
    if (controller.signal.aborted) return;
    void preparer.warm(); // Lets go of the voice's memory after a while.
    // The same words, adjusted, carry on from the same place.
    const place = loaded?.text === text && !player.ended && player.duration ? player.currentTime / player.duration : 0;
    const old = loaded?.url;
    const url = URL.createObjectURL(blob);
    loaded = { sound, text, url };
    player.src = url;
    if (old) URL.revokeObjectURL(old);
    if (place > 0) {
      await new Promise((resolve) => player.addEventListener('loadedmetadata', resolve, { once: true }));
      player.currentTime = place * player.duration;
    }
    if (making === controller) making = null;
    await start();
  } catch (error) {
    if (!controller.signal.aborted) message = error instanceof Error ? error.message : String(error);
  } finally {
    if (making === controller) making = null;
    updateSample();
  }
}

async function start(): Promise<void> {
  onsample();
  if (player.ended) player.currentTime = 0;
  try {
    await player.play();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') message = 'Tap play again.';
    else if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
  }
}

let drawn = '';
function updateSample(): void {
  const sounding = isLoaded() && !player.paused;
  const state = making ? 'Stop' : sounding ? 'Pause' : 'Play sample';
  if (state !== drawn) {
    drawn = state;
    playButton.firstElementChild!.replaceWith(making ? stopIcon() : sounding ? pauseIcon() : playIcon());
    playLabel.textContent = state;
  }
  orb.className = making ? 'orb making' : sounding ? 'orb sounding' : 'orb';
  bar.hidden = !making && !isLoaded();
  if (making) return;
  status.textContent = message;
  followPlayer();
}
function followPlayer(): void {
  if (!making) bar.value = player.duration ? player.currentTime / player.duration : 0;
}
for (const event of ['play', 'pause', 'ended']) player.addEventListener(event, updateSample);
player.addEventListener('timeupdate', followPlayer);

// ---------------------------------------------------------------- sections

/** Two colours for each voice, so that a blend can be seen as well as heard. */
const COLORS: Record<string, [string, string]> = {
  vincent: ['#8fb3d9', '#3f5c7d'], otis: ['#7f8fb5', '#363f5e'], danny: ['#c9b98a', '#6b5f3f'], max: ['#c99a8c', '#6d4740'], grace: ['#b9a6c9', '#5a4a6b'],
  iris: ['#8fc0c4', '#3c6165'], serena: ['#9dbd9f', '#47634a'], eleanor: ['#a3a8b3', '#484c56'], martha: ['#bfa995', '#5f5044'], edith: ['#c4b3bd', '#655663'],
};
const orb = h('div', { className: 'orb', 'aria-hidden': 'true' });
const heroName = h('h2', { id: 'voice-title', tabIndex: -1, autofocus: true });
const heroMix = h('p', { className: 'quiet' });
function updateHero(): void {
  const s = opened.settings;
  const second = s.blend && s.mix > 0 ? s.blend : s.voice;
  const set = (name: string, value: string) => orb.style.setProperty(name, value);
  set('--a', COLORS[s.voice][0]);
  set('--b', COLORS[s.voice][1]);
  set('--c', COLORS[second][0]);
  set('--d', COLORS[second][1]);
  set('--mix', `${Math.round((s.blend ? 1 - s.mix : 0.5) * 100)}%`);
  heroName.textContent = opened.title;
  const made = describeVoice(s);
  heroMix.textContent = made === heroName.textContent ? '' : made; // Which voices it is made from, unless the name says so already.
}

/** Radio buttons drawn as a segmented control. */
function choices<T extends string>(legend: string, name: string, options: [T, string][], value: T, onPick: (value: T) => void): HTMLElement {
  return h('fieldset', {}, h('legend', { className: 'unseen' }, legend), h('div', { className: 'options' },
    ...options.map(([option, label]) => h('label', {},
      h('input', { type: 'radio', name, id: `${name}-${option}`, checked: option === value, onchange: () => onPick(option) }),
      h('span', {}, label)))));
}

function passageCard(): HTMLElement {
  return card('Sample',
    choices('Sample', 'passage', Object.entries(PASSAGES).map(([id, p]) => [id as Draft['passage'], p.label]), draft.passage, (id) => {
      draft.passage = id;
      changed(true);
    }),
    draft.passage === 'own' && h('textarea', {
      id: 'own-text', className: 'own', rows: 5, maxLength: MAX_TEXT, value: draft.text, placeholder: 'Paste a paragraph', 'aria-label': 'Your text',
      oninput: (e: Event) => {
        draft.text = (e.target as HTMLTextAreaElement).value;
        changed();
      },
    }));
}

type Dial = 'mix' | 'pace' | 'pause' | 'warmth';

function slider(name: Dial, label: string, describe: (value: number) => string): HTMLElement {
  const { settings } = opened;
  const value = h('output', { htmlFor: name }, describe(settings[name]));
  const input = h('input', { type: 'range', id: name, ...LIMITS[name], 'aria-valuetext': describe(settings[name]) });
  const fill = () => input.style.setProperty('--done', `${((input.valueAsNumber - LIMITS[name].min) / (LIMITS[name].max - LIMITS[name].min)) * 100}%`);
  // Set last: a range input rounds its value to the limits it has at that moment.
  input.value = String(settings[name]);
  fill();
  input.addEventListener('input', () => {
    settings[name] = Math.round(Number(input.value) * 100) / 100;
    value.textContent = describe(settings[name]);
    input.setAttribute('aria-valuetext', value.textContent);
    fill();
    changed();
  });
  return h('div', { className: 'slider' }, h('div', { className: 'row' }, h('label', { htmlFor: name }, label), value), input);
}

function adjustCard(): HTMLElement {
  const { settings } = opened;
  const blend = h('select', { id: 'blend', onchange: () => {
    settings.blend = blend.value || null;
    if (settings.blend && settings.mix === 0) settings.mix = PLAIN.mix;
    changed(true);
  } }, h('option', { value: '' }, 'None'), ...VOICES.filter((v) => v.id !== settings.voice).map((v) => h('option', { value: v.id }, v.name)));
  blend.value = settings.blend ?? '';
  return h('section', { 'aria-label': 'Adjust' },
    h('label', { className: 'choice' }, h('span', {}, 'Blend'), blend),
    settings.blend && slider('mix', voiceLabel(settings.blend), (mix) => `${Math.round(mix * 100)}%`),
    slider('pace', 'Pace', describePace), slider('pause', 'Pauses', describePause), slider('warmth', 'Warmth', describeWarmth));
}

function saveCard(): HTMLElement {
  const name = h('input', { type: 'text', id: 'save-name', maxLength: 30, autocomplete: 'off', value: opened.own, placeholder: 'Name this voice', 'aria-label': 'Name this voice', enterKeyHint: 'done' });
  return card('Save to my voices', h('form', { className: 'save', onsubmit: (e: Event) => {
    e.preventDefault();
    const wanted = name.value.trim();
    if (!wanted) return name.focus();
    if (findByName(library, wanted) && !confirm(`Replace “${wanted}”?`)) return;
    setLibrary(keepVoice(library, wanted, opened.settings, crypto.randomUUID()));
    sheet.close();
    document.querySelector('#saved')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } }, name, h('button', { type: 'submit' }, 'Save')));
}

// ---------------------------------------------------------------- the screen behind

function allCard(): HTMLElement {
  return card('All voices', h('div', { className: 'people' }, ...VOICES.map((v) => {
    const dot = h('span', { className: 'dot', 'aria-hidden': 'true' });
    dot.style.background = `radial-gradient(circle at 35% 28%, ${COLORS[v.id][0]}, ${COLORS[v.id][1]})`;
    return h('button', { id: `voice-${v.id}`, 'aria-haspopup': 'dialog', onclick: () => open({ title: v.name, own: '', settings: { ...PLAIN, voice: v.id } }) }, dot, v.name);
  })));
}

function presetCard(): HTMLElement {
  return card('Ready-made', h('ul', { className: 'saved' }, ...PRESETS.map((p, i) => h('li', {},
    h('button', { id: `preset-${i}`, className: 'row', 'aria-haspopup': 'dialog', onclick: () => open({ title: p.name, own: '', settings: { ...p.settings } }) },
      h('span', {}, p.name), h('small', {}, describeVoice(p.settings)))))));
}

function savedCard(): HTMLElement {
  const role = (kind: Role, label: string) => {
    const select = h('select', { id: kind, onchange: () => {
      setLibrary(select.value ? assign(library, kind, select.value) : { ...library, [kind]: null });
      render();
    } }, kind === 'dialogue' && h('option', { value: '' }, 'Same as narrator'), ...library.voices.map((v) => h('option', { value: v.id }, v.name)));
    select.value = library[kind] ?? '';
    return h('label', { className: 'choice' }, h('span', {}, label), select);
  };
  const el = card('My voices',
    library.voices.length > 0 && role('narrator', 'Narrator'), library.voices.length > 0 && role('dialogue', 'Dialogue'),
    h('ul', { className: 'saved' }, ...library.voices.map((voice: SavedVoice) => h('li', {},
      h('button', { id: `open-${voice.id}`, className: 'row', 'aria-haspopup': 'dialog', onclick: () => open({ title: voice.name, own: voice.name, settings: { ...voice.settings } }) }, h('span', {}, voice.name), h('small', {}, describeVoice(voice.settings))),
      h('button', { id: `delete-${voice.id}`, className: 'bin', 'aria-label': `Delete ${voice.name}`, onclick: () => {
        if (!confirm(`Delete “${voice.name}”?`)) return;
        setLibrary(removeVoice(library, voice.id));
        render();
      } }, binIcon())))));
  el.id = 'saved';
  return el;
}

const root = h('div', { className: 'studio' });
function render(): void {
  const focus = document.activeElement?.id;
  root.replaceChildren(h('header', {}, h('h1', { tabIndex: -1 }, 'Voices')), allCard(), presetCard(), savedCard());
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- the window

const controls = h('div', { className: 'studio' });
const body = h('div', { className: 'sheet-body' }, h('div', { className: 'hero' }, orb, heroName, heroMix), controls);
const sheet = h('dialog', { className: 'sheet', 'aria-labelledby': 'voice-title' },
  h('button', { className: 'round close', 'aria-label': 'Close', onclick: () => sheet.close() }, closeIcon()),
  body,
  h('div', { className: 'sheet-foot' }, status, bar, playButton));
// A tap on the dark part around the window.
sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());
sheet.addEventListener('close', () => {
  hushStudio();
  render();
});
document.body.append(sheet);

function open(voice: Opened): void {
  opened = voice;
  message = !self.crossOriginIsolated && import.meta.env.PROD ? 'Samples will be slow. Close the app fully and open it again.' : '';
  // A different voice starts its sample from the beginning.
  if (loaded) URL.revokeObjectURL(loaded.url);
  loaded = null;
  drawControls();
  updateSample();
  sheet.showModal();
  body.scrollTop = 0;
}

function drawControls(): void {
  const focus = document.activeElement?.id;
  const { scrollTop } = body;
  // Kept, because the window is drawn again when a choice adds or removes a control.
  const name = controls.querySelector<HTMLInputElement>('#save-name')?.value;
  updateHero();
  controls.replaceChildren(adjustCard(), passageCard(), saveCard());
  if (sheet.open && name !== undefined) controls.querySelector<HTMLInputElement>('#save-name')!.value = name;
  body.scrollTop = scrollTop;
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

/** Refresh what depends on the settings. `whole` also rebuilds the controls. */
function changed(whole = false): void {
  saveDraft();
  message = '';
  // What is playing no longer matches. Play then carries on from the same place with the new sound.
  if (loaded && !player.paused && !isLoaded()) player.pause();
  if (whole) drawControls();
  else updateHero();
  updateSample();
}

/** The screen, with the voices as they are now: a book's page can change who reads. */
export function studioScreen(beforeSample: () => void): HTMLElement {
  onsample = beforeSample;
  library = loadLibrary();
  render();
  return root;
}

/** Stop any sample: the window has closed, or the book is playing again. */
export function hushStudio(): void {
  making?.abort();
  making = null;
  player.pause();
  updateSample();
}
/** The user has gone to another screen. */
export function leaveStudio(): void {
  if (sheet.open) sheet.close();
}
export const sampleSounding = (): boolean => !!loaded && !player.paused;
