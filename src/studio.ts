/** The Voices screen. It is built once and kept, so that samples and choices last while the app is open. */
import { keep } from './lib/local';
import { preparer } from './audio-ui';
import { silentWav } from './lib/audio';
import { SHORT_PASSAGE } from './passages';
import { binIcon, pauseIcon, playIcon, stopIcon } from './ui/icons';
import { card, h } from './ui/dom';
import {
  type Library, type Role, type SavedVoice, assign, findByName, keepVoice, loadLibrary, removeVoice, storeLibrary,
} from './voice/library';
import { PreviewMaker } from './voice/preview';
import {
  LIMITS, PLAIN, PRESETS, VOICES, type VoiceSettings, clean, describePace, describePause, describeVoice,
  describeWarmth, sameSettings, voiceLabel,
} from './voice/settings';

type Slot = 'A' | 'B';
const SLOTS: Slot[] = ['A', 'B'];

const PASSAGES = {
  story: { label: 'Story', text: [SHORT_PASSAGE[0], SHORT_PASSAGE[8]].join('\n') },
  talk: { label: 'Dialogue', text: SHORT_PASSAGE.slice(1, 5).join('\n') },
  own: { label: 'My text', text: '' },
};
const MAX_TEXT = 1200;

interface Draft {
  A: VoiceSettings;
  B: VoiceSettings;
  editing: Slot;
  passage: keyof typeof PASSAGES;
  text: string;
}

// ---------------------------------------------------------------- what is on screen

const DRAFT_KEY = 'epub-listener.studio';
const draft: Draft = loadDraft();
let library: Library = loadLibrary();
let message = '';

function loadDraft(): Draft {
  let raw: Partial<Draft> = {};
  try {
    raw = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}');
  } catch { /* Damaged: use the defaults. */ }
  return {
    A: clean(raw.A),
    B: raw.B ? clean(raw.B) : { ...PRESETS[0].settings },
    editing: raw.editing === 'B' ? 'B' : 'A',
    passage: raw.passage && raw.passage in PASSAGES ? raw.passage : 'story',
    text: typeof raw.text === 'string' ? raw.text.slice(0, MAX_TEXT) : '',
  };
}
const saveDraft = () => keep(DRAFT_KEY, JSON.stringify(draft));

function setLibrary(next: Library): void {
  library = next;
  storeLibrary(library);
}

const currentText = () => (draft.passage === 'own' ? draft.text.trim() : PASSAGES[draft.passage].text);

/** The name a set of settings goes by, if it matches a saved voice or a preset exactly. */
const nameOf = (s: VoiceSettings): string =>
  library.voices.find((v) => sameSettings(v.settings, s))?.name ?? PRESETS.find((p) => sameSettings(p.settings, s))?.name ?? 'New voice';

// ---------------------------------------------------------------- playing A and B

const maker = new PreviewMaker(preparer.voicebox);
/** Called just before a sample is heard, so that the book can make way. */
let onsample: () => void = () => {};
const player = h('audio', { preload: 'auto' });
const status = h('p', { className: 'status', role: 'status' });
const bar = h('progress', { max: 1, 'aria-label': 'Progress' });
const slots = h('div', { className: 'options', role: 'group', 'aria-label': 'Version' }, ...SLOTS.map((slot) =>
  h('button', { id: `slot-${slot}`, 'aria-label': `Version ${slot}`, onclick: () => show(slot) }, slot)));
const playButton = h('button', { className: 'small-play', onclick: () => void press(draft.editing) });
export const compareBar = h('div', { className: 'compare', hidden: true, role: 'region', 'aria-label': 'Listen' }, slots, status, playButton, bar);

/** Work on the other version. If one is playing, carry on from the same place with the other. */
function show(slot: Slot): void {
  if (draft.editing === slot) return;
  const listening = !!making || !player.paused;
  draft.editing = slot;
  saveDraft();
  render();
  if (listening) void press(slot);
  else updateBar();
}

/** What the player holds: which slot, and exactly what it sounded like. */
let loaded: { slot: Slot; sound: string; text: string; url: string } | null = null;
let making: { slot: Slot; controller: AbortController } | null = null;

const soundOf = (slot: Slot) => `${PreviewMaker.key(currentText(), draft[slot])}|${describeWarmth(draft[slot].warmth)}`;
const isLoaded = (slot: Slot) => loaded?.slot === slot && loaded.sound === soundOf(slot);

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
async function press(slot: Slot): Promise<void> {
  message = '';
  if (making) {
    const same = making.slot === slot;
    making.controller.abort();
    making = null;
    if (same) return updateBar(); // A second tap means "stop".
  }
  if (isLoaded(slot)) {
    if (player.paused) await start();
    else player.pause();
    return updateBar();
  }
  const text = currentText();
  if (!text) {
    message = 'Paste some text first.';
    return updateBar();
  }
  unlock();
  const sound = soundOf(slot);
  const controller = new AbortController();
  making = { slot, controller };
  updateBar();
  try {
    const blob = await maker.make(text, draft[slot], controller.signal, (stage, fraction) => {
      if (making?.controller !== controller) return;
      status.textContent = `${stage}…`;
      bar.value = fraction;
    });
    if (controller.signal.aborted) return;
    void preparer.warm(); // Lets go of the voice's memory after a while.
    // Another version of the same words carries on from the same place.
    const place = loaded?.text === text && !player.ended && player.duration ? player.currentTime / player.duration : 0;
    const old = loaded?.url;
    const url = URL.createObjectURL(blob);
    loaded = { slot, sound, text, url };
    player.src = url;
    if (old) URL.revokeObjectURL(old);
    if (place > 0) {
      await new Promise((resolve) => player.addEventListener('loadedmetadata', resolve, { once: true }));
      player.currentTime = place * player.duration;
    }
    if (making?.controller === controller) making = null;
    await start();
  } catch (error) {
    if (!controller.signal.aborted) message = error instanceof Error ? error.message : String(error);
  } finally {
    if (making?.controller === controller) making = null;
    updateBar();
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
function updateBar(): void {
  const slot = draft.editing;
  const busy = !!making;
  const sounding = isLoaded(slot) && !player.paused;
  for (const button of slots.children) button.setAttribute('aria-pressed', String(button.id === `slot-${slot}`));
  const state = busy ? 'Stop' : sounding ? 'Pause' : 'Play';
  if (state !== drawn) {
    drawn = state;
    playButton.replaceChildren(busy ? stopIcon() : sounding ? pauseIcon() : playIcon());
    playButton.setAttribute('aria-label', state);
  }
  orb.className = busy ? 'orb making' : sounding ? 'orb sounding' : 'orb';
  bar.hidden = !busy && !loaded;
  if (busy) return;
  status.textContent = message || nameOf(draft[slot]);
  followPlayer();
}
function followPlayer(): void {
  if (!making) bar.value = player.duration ? player.currentTime / player.duration : 0;
}
for (const event of ['play', 'pause', 'ended']) player.addEventListener(event, updateBar);
player.addEventListener('timeupdate', followPlayer);

// ---------------------------------------------------------------- sections

/** Two colours for each voice, so that a blend can be seen as well as heard. */
const COLORS: Record<string, [string, string]> = {
  vincent: ['#f2a66f', '#8c2f1b'], otis: ['#d9603f', '#4a1020'], danny: ['#ffd07a', '#c25a1e'], max: ['#ff8a5c', '#b3202a'], grace: ['#f7c9b4', '#b5615a'],
  iris: ['#e6a4b8', '#74284f'], serena: ['#e9d3a6', '#8d6a3a'], eleanor: ['#b88aa6', '#3f1c3a'], martha: ['#d8a27c', '#5c3a28'], edith: ['#f3ddd0', '#a1766a'],
};
const orb = h('div', { className: 'orb', 'aria-hidden': 'true' });
const heroName = h('h2', {});
const heroAbout = h('p', { className: 'quiet' });
function updateHero(): void {
  const s = draft[draft.editing];
  const second = s.blend && s.mix > 0 ? s.blend : s.voice;
  const set = (name: string, value: string) => orb.style.setProperty(name, value);
  set('--a', COLORS[s.voice][0]);
  set('--b', COLORS[s.voice][1]);
  set('--c', COLORS[second][0]);
  set('--d', COLORS[second][1]);
  set('--mix', `${Math.round((s.blend ? 1 - s.mix : 0.5) * 100)}%`);
  heroName.textContent = nameOf(s);
  const made = describeVoice(s);
  heroAbout.textContent = made === heroName.textContent ? (VOICES.find((v) => v.id === s.voice)?.about ?? '') : made;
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

function presetRow(): HTMLElement {
  const settings = draft[draft.editing];
  return h('div', { id: 'presets', className: 'strip', role: 'group', 'aria-label': 'Presets' }, ...PRESETS.map((p, i) =>
    h('button', { id: `preset-${i}`, 'aria-pressed': String(sameSettings(p.settings, settings)), onclick: () => {
      draft[draft.editing] = { ...p.settings };
      changed(true);
    } }, p.name)));
}

function voiceRow(): HTMLElement {
  const settings = draft[draft.editing];
  return h('div', { id: 'voices', className: 'strip people', role: 'group', 'aria-label': 'Voice' }, ...VOICES.map((v) => {
    const dot = h('span', { className: 'dot', 'aria-hidden': 'true' });
    dot.style.background = `radial-gradient(circle at 35% 28%, ${COLORS[v.id][0]}, ${COLORS[v.id][1]})`;
    return h('button', { id: `voice-${v.id}`, 'aria-pressed': String(settings.voice === v.id), onclick: () => {
      settings.voice = v.id;
      if (settings.blend === v.id) settings.blend = null;
      changed(true);
    } }, dot, v.name);
  }));
}

type Dial = 'mix' | 'pace' | 'pause' | 'warmth';

function slider(name: Dial, label: string, describe: (value: number) => string): HTMLElement {
  const settings = draft[draft.editing];
  const value = h('output', { htmlFor: name }, describe(settings[name]));
  const input = h('input', { type: 'range', id: name, ...LIMITS[name], 'aria-valuetext': describe(settings[name]) });
  const fill = () => input.style.setProperty('--done', `${((input.valueAsNumber - LIMITS[name].min) / (LIMITS[name].max - LIMITS[name].min)) * 100}%`);
  // Set last: a range input rounds its value to the limits it has at that moment.
  input.value = String(settings[name]);
  fill();
  input.addEventListener('input', () => {
    draft[draft.editing][name] = Math.round(Number(input.value) * 100) / 100;
    value.textContent = describe(draft[draft.editing][name]);
    input.setAttribute('aria-valuetext', value.textContent);
    fill();
    changed();
  });
  return h('div', { className: 'slider' }, h('div', { className: 'row' }, h('label', { htmlFor: name }, label), value), input);
}

function adjustCard(): HTMLElement {
  const settings = draft[draft.editing];
  const blend = h('select', { id: 'blend', onchange: () => {
    settings.blend = blend.value || null;
    if (settings.blend && settings.mix === 0) settings.mix = PLAIN.mix;
    changed(true);
  } }, h('option', { value: '' }, 'None'), ...VOICES.filter((v) => v.id !== settings.voice).map((v) => h('option', { value: v.id }, v.name)));
  blend.value = settings.blend ?? '';
  return h('section', { 'aria-label': 'Adjust' },
    h('label', { className: 'choice' }, h('span', {}, 'Blend'), blend),
    settings.blend && slider('mix', voiceLabel(settings.blend), (mix) => `${Math.round(mix * 100)}%`),
    slider('pace', 'Pace', describePace), slider('pause', 'Pauses', describePause), slider('warmth', 'Warmth', describeWarmth),
    saveForm(settings));
}

function saveForm(settings: VoiceSettings): HTMLElement {
  const name = h('input', { type: 'text', id: 'save-name', maxLength: 30, autocomplete: 'off', placeholder: 'Name this voice', 'aria-label': 'Name this voice', enterKeyHint: 'done' });
  return h('form', { className: 'save', onsubmit: (e: Event) => {
    e.preventDefault();
    const wanted = name.value.trim();
    if (!wanted) return name.focus();
    if (findByName(library, wanted) && !confirm(`Replace “${wanted}”?`)) return;
    setLibrary(keepVoice(library, wanted, settings, crypto.randomUUID()));
    name.blur();
    changed(true);
    document.querySelector('#saved')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } }, name, h('button', { type: 'submit' }, 'Save'));
}

function savedCard(): HTMLElement {
  const role = (kind: Role, label: string) => {
    const select = h('select', { id: kind, onchange: () => {
      setLibrary(select.value ? assign(library, kind, select.value) : { ...library, [kind]: null });
      changed(true);
    } }, kind === 'dialogue' && h('option', { value: '' }, 'Same as narrator'), ...library.voices.map((v) => h('option', { value: v.id }, v.name)));
    select.value = library[kind] ?? '';
    return h('label', { className: 'choice' }, h('span', {}, label), select);
  };
  const el = card('My voices',
    library.voices.length > 0 && role('narrator', 'Narrator'), library.voices.length > 0 && role('dialogue', 'Dialogue'),
    h('ul', { className: 'saved' }, ...library.voices.map((voice: SavedVoice) => h('li', {},
      h('button', { id: `open-${voice.id}`, className: 'row', onclick: () => {
        draft[draft.editing] = { ...voice.settings };
        changed(true);
        scrollTo({ top: 0, behavior: 'smooth' });
      } }, h('span', {}, voice.name), h('small', {}, describeVoice(voice.settings))),
      h('button', { id: `delete-${voice.id}`, className: 'bin', 'aria-label': `Delete ${voice.name}`, onclick: () => {
        if (!confirm(`Delete “${voice.name}”?`)) return;
        setLibrary(removeVoice(library, voice.id));
        changed(true);
      } }, binIcon())))));
  el.id = 'saved';
  return el;
}

const root = h('div', { className: 'studio' });

/** Save, then refresh what depends on the settings. `whole` also rebuilds the controls. */
function changed(whole = false): void {
  saveDraft();
  message = '';
  // What is playing no longer matches. Play then carries on from the same place with the new sound.
  if (loaded && !player.paused && !isLoaded(draft.editing)) player.pause();
  if (whole) render();
  else updateHero();
  updateBar();
}

function render(): void {
  const focus = document.activeElement?.id;
  const scrolled = [...root.querySelectorAll('.strip')].map((el) => [el.id, el.scrollLeft] as const);
  updateHero();
  root.replaceChildren(
    h('header', { className: 'unseen' }, h('h1', { tabIndex: -1 }, 'Voices')),
    h('div', { className: 'hero' }, h('div', { className: 'ring' }, orb), heroName, heroAbout),
    voiceRow(), presetRow(), adjustCard(), passageCard(), savedCard());
  for (const [id, left] of scrolled) document.getElementById(id)!.scrollLeft = left;
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

/** The screen, with the voices as they are now: a book's page can change who reads. */
export function studioScreen(beforeSample: () => void): HTMLElement {
  onsample = beforeSample;
  library = loadLibrary();
  if (!self.crossOriginIsolated && import.meta.env.PROD) message = 'Samples will be slow. Close the app fully and open it again.';
  render();
  updateBar();
  return root;
}

/** Call once it is on the screen. */
export function showChosen(): void {
  const chosen = root.querySelector<HTMLElement>('.people [aria-pressed="true"]');
  if (chosen) chosen.parentElement!.scrollLeft = chosen.offsetLeft - chosen.parentElement!.clientWidth / 2 + chosen.offsetWidth / 2;
}

/** Stop any sample: the user has left, or the book is playing again. */
export function hushStudio(): void {
  making?.controller.abort();
  making = null;
  player.pause();
  updateBar();
}
export const sampleSounding = (): boolean => !!loaded && !player.paused;
