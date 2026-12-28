import './style.css';
import { deleteModelsExcept, leftoverModels } from './engine/download';
import { store } from './lib/store';
import { SHORT_PASSAGE } from './passages';
import { setUpServiceWorker } from './ui/service-worker';
import { card, h } from './ui/dom';
import {
  type Library, type Role, type SavedVoice, assign, findByName, keepVoice, loadLibrary, removeVoice, storeLibrary,
} from './voice/library';
import { PreviewMaker } from './voice/preview';
import {
  LIMITS, MODEL_ID, PLAIN, PRESETS, VOICES, type VoiceSettings, clean, describePace, describePause, describeVoice,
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
let leftovers: { count: number; bytes: number } | null = null;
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
const saveDraft = () => localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));

function setLibrary(next: Library): void {
  library = next;
  storeLibrary(library);
}

const currentText = () => (draft.passage === 'own' ? draft.text.trim() : PASSAGES[draft.passage].text);

/** The name a set of settings goes by, if it matches a saved voice or a preset exactly. */
const nameOf = (s: VoiceSettings): string =>
  library.voices.find((v) => sameSettings(v.settings, s))?.name ?? PRESETS.find((p) => sameSettings(p.settings, s))?.name ?? 'Your own mix';

// ---------------------------------------------------------------- playing A and B

const maker = new PreviewMaker();
const player = h('audio', { preload: 'auto' });
const status = h('p', { className: 'status', role: 'status' });
const bar = h('progress', { max: 1, 'aria-label': 'Progress' });
const playButtons: Record<Slot, HTMLButtonElement> = {
  A: h('button', { onclick: () => void press('A') }),
  B: h('button', { onclick: () => void press('B') }),
};
const compareBar = h('div', { className: 'player compare', role: 'region', 'aria-label': 'Compare' },
  status, bar, h('div', { className: 'pair' }, playButtons.A, playButtons.B));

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
function silentWav(): ArrayBuffer {
  const bytes = new Uint8Array(44 + 1600);
  const view = new DataView(bytes.buffer);
  [0x46464952, 36 + 1600, 0x45564157, 0x20746d66, 16, 0x00010001, 8000, 16000, 0x00100002, 0x61746164, 1600]
    .forEach((word, i) => view.setUint32(i * 4, word, true));
  return bytes.buffer;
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
    message = 'Paste some text first, under “My text”.';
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
      status.textContent = `${slot}: ${stage.toLowerCase()}…`;
      bar.value = fraction;
    });
    if (controller.signal.aborted) return;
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
  if (player.ended) player.currentTime = 0;
  try {
    await player.play();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotAllowedError') message = 'Ready. Tap play once more.';
    else if (!(error instanceof DOMException && error.name === 'AbortError')) throw error;
  }
}

function updateBar(): void {
  for (const slot of SLOTS) {
    const button = playButtons[slot];
    const sounding = isLoaded(slot) && !player.paused;
    const busy = making?.slot === slot;
    button.className = sounding || busy ? 'primary' : '';
    button.replaceChildren(h('strong', {}, `${busy ? 'Stop' : sounding ? 'Pause' : 'Play'} ${slot}`), h('small', {}, nameOf(draft[slot])));
  }
  bar.hidden = !making && !loaded;
  if (making) return;
  const sounding = loaded && !player.paused ? loaded.slot : null;
  status.textContent = message || (sounding ? `Playing ${sounding}` : '');
  status.hidden = !status.textContent;
  followPlayer();
}
function followPlayer(): void {
  if (!making) bar.value = player.duration ? player.currentTime / player.duration : 0;
}
for (const event of ['play', 'pause', 'ended']) player.addEventListener(event, updateBar);
player.addEventListener('timeupdate', followPlayer);
new MutationObserver(() => (status.hidden = !status.textContent)).observe(status, { childList: true });

// ---------------------------------------------------------------- sections

/** Radio buttons drawn as a row of large buttons. */
function choices<T extends string>(legend: string, name: string, options: [T, string][], value: T, onPick: (value: T) => void): HTMLElement {
  return h('fieldset', {}, h('legend', {}, legend), h('div', { className: 'options' },
    ...options.map(([option, label]) => h('label', {},
      h('input', { type: 'radio', name, id: `${name}-${option}`, checked: option === value, onchange: () => onPick(option) }),
      h('span', {}, label)))));
}

function passageCard(): HTMLElement {
  const count = h('p', { className: 'quiet' });
  const showCount = () => (count.textContent = `${draft.text.length} of ${MAX_TEXT} letters. It stays on this phone.`);
  showCount();
  return card('What to read',
    choices('Read this in both versions', 'passage', Object.entries(PASSAGES).map(([id, p]) => [id as Draft['passage'], p.label]), draft.passage, (id) => {
      draft.passage = id;
      changed(true);
    }),
    draft.passage === 'own'
      ? h('textarea', {
          id: 'own-text', className: 'own', rows: 6, maxLength: MAX_TEXT, value: draft.text, placeholder: 'Paste a paragraph from a book you like', 'aria-label': 'Your text',
          oninput: (e: Event) => {
            draft.text = (e.target as HTMLTextAreaElement).value;
            showCount();
            changed();
          },
        })
      : h('p', { className: 'quiet passage' }, PASSAGES[draft.passage].text),
    draft.passage === 'own' && count);
}

const facts = (s: VoiceSettings): [string, string][] => [
  ['Voice', describeVoice(s)], ['Pace', describePace(s.pace)], ['Pauses', describePause(s.pause)], ['Tone', describeWarmth(s.warmth)],
];

const tiles: Record<Slot, HTMLElement> = { A: h('dl'), B: h('dl') };
const tileNames: Record<Slot, HTMLElement> = { A: h('span'), B: h('span') };
function updateTiles(): void {
  for (const slot of SLOTS) {
    tileNames[slot].textContent = nameOf(draft[slot]);
    tiles[slot].replaceChildren(...facts(draft[slot]).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
  }
}

function compareCard(): HTMLElement {
  updateTiles();
  const other: Slot = draft.editing === 'A' ? 'B' : 'A';
  return card('Compare two versions',
    h('p', {}, 'Tap a version to change it. Play them with the buttons at the bottom; switching keeps your place.'),
    h('div', { className: 'pair' }, ...SLOTS.map((slot) =>
      h('div', { className: draft.editing === slot ? 'tile chosen' : 'tile' },
        h('button', { id: `edit-${slot}`, 'aria-pressed': String(draft.editing === slot), onclick: () => {
          draft.editing = slot;
          changed(true);
        } }, h('strong', {}, draft.editing === slot ? `Changing ${slot}` : `Change ${slot}`), tileNames[slot]),
        tiles[slot]))),
    h('button', { id: 'copy', onclick: () => {
      draft[other] = { ...draft[draft.editing] };
      changed(true);
    } }, `Copy ${draft.editing} to ${other}`));
}

type Dial = 'mix' | 'pace' | 'pause' | 'warmth';

function slider(name: Dial, label: string, ends: [string, string], describe: (value: number) => string): HTMLElement {
  const settings = draft[draft.editing];
  const value = h('output', { htmlFor: name }, describe(settings[name]));
  const input = h('input', { type: 'range', id: name, ...LIMITS[name], 'aria-valuetext': describe(settings[name]) });
  // Set last: a range input rounds its value to the limits it has at that moment.
  input.value = String(settings[name]);
  input.addEventListener('input', () => {
    draft[draft.editing][name] = Math.round(Number(input.value) * 100) / 100;
    value.textContent = describe(draft[draft.editing][name]);
    input.setAttribute('aria-valuetext', value.textContent);
    changed();
  });
  return h('div', { className: 'slider' },
    h('div', { className: 'row' }, h('label', { htmlFor: name }, label), value), input,
    h('div', { className: 'row quiet', 'aria-hidden': 'true' }, h('span', {}, ends[0]), h('span', {}, ends[1])));
}

function voicePicker(id: string, label: string, value: string, options: [string, string][], onPick: (id: string) => void): HTMLElement {
  const select = h('select', { id, onchange: () => onPick(select.value) },
    ...options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  return h('div', { className: 'field' }, h('label', { htmlFor: id }, label), select);
}

function adjustCard(): HTMLElement {
  const slot = draft.editing;
  const settings = draft[slot];
  const list = VOICES.map((v): [string, string] => [v.id, `${v.name}, ${v.about}`]);
  return card(`Change version ${slot}`,
    h('div', { className: 'presets', role: 'group', 'aria-label': 'Presets' }, ...PRESETS.map((p, i) =>
      h('button', { id: `preset-${i}`, className: sameSettings(p.settings, settings) ? 'primary' : '', 'aria-pressed': String(sameSettings(p.settings, settings)), onclick: () => {
        draft[slot] = { ...p.settings };
        changed(true);
      } }, p.name))),
    voicePicker('voice', 'Voice', settings.voice, list, (id) => {
      settings.voice = id;
      if (settings.blend === id) settings.blend = null;
      changed(true);
    }),
    voicePicker('blend', 'Blend with', settings.blend ?? '', [['', 'Nothing'], ...list.filter(([id]) => id !== settings.voice)], (id) => {
      settings.blend = id || null;
      if (id && settings.mix === 0) settings.mix = PLAIN.mix;
      changed(true);
    }),
    settings.blend && slider('mix', 'Blend', [voiceLabel(settings.voice), voiceLabel(settings.blend)], () => describeVoice(settings)),
    slider('pace', 'Pace', ['Slower', 'Faster'], describePace),
    slider('pause', 'Pauses between sentences', ['Shorter', 'Longer'], describePause),
    slider('warmth', 'Tone', ['Brighter', 'Warmer, softer “s”'], describeWarmth),
    saveForm(settings));
}

function saveForm(settings: VoiceSettings): HTMLElement {
  const name = h('input', { type: 'text', id: 'save-name', maxLength: 30, autocomplete: 'off', placeholder: 'For example, Evening voice', enterKeyHint: 'done' });
  const note = h('p', { role: 'status', className: 'quiet' });
  return h('form', { className: 'field', onsubmit: (e: Event) => {
    e.preventDefault();
    const wanted = name.value.trim();
    if (!wanted) {
      note.textContent = 'Type a name first.';
      return name.focus();
    }
    if (findByName(library, wanted) && !confirm(`Replace your saved voice “${wanted}”?`)) return;
    setLibrary(keepVoice(library, wanted, settings, crypto.randomUUID()));
    name.blur();
    changed(true);
    document.querySelector('#saved')?.scrollIntoView({ block: 'start' });
  } }, h('label', { htmlFor: 'save-name' }, `Save version ${draft.editing} as`), name, h('button', { type: 'submit' }, 'Save voice'), note);
}

function savedCard(): HTMLElement {
  const role = (voice: SavedVoice, kind: Role, label: string) =>
    h('button', { id: `${kind}-${voice.id}`, className: library[kind] === voice.id ? 'primary' : '', 'aria-pressed': String(library[kind] === voice.id), 'aria-label': `${label}: ${voice.name}`, onclick: () => {
      setLibrary(assign(library, kind, voice.id));
      changed(true);
    } }, label);
  const name = (id: string | null) => library.voices.find((v) => v.id === id)?.name;
  const el = card('Your saved voices',
    h('p', { className: 'lead' }, name(library.narrator)
      ? `${name(library.narrator)} narrates. ${name(library.dialogue) ? `${name(library.dialogue)} reads the dialogue.` : 'The narrator also reads the dialogue.'}`
      : 'Save a voice to use as your narrator.'),
    ...library.voices.map((voice) => h('article', {},
      h('div', {}, h('h3', {}, voice.name), h('p', { className: 'quiet' }, facts(voice.settings).map(([k, v]) => (k === 'Voice' ? v : `${k.toLowerCase()} ${v.toLowerCase()}`)).join(' · '))),
      h('div', { className: 'pair' }, role(voice, 'narrator', 'Narrator'), role(voice, 'dialogue', 'Dialogue')),
      h('div', { className: 'pair' },
        h('button', { id: `open-${voice.id}`, 'aria-label': `Open ${voice.name} in version ${draft.editing}`, onclick: () => {
          draft[draft.editing] = { ...voice.settings };
          changed(true);
        } }, `Open in ${draft.editing}`),
        h('button', { id: `delete-${voice.id}`, className: 'danger', 'aria-label': `Delete ${voice.name}`, onclick: () => {
          if (!confirm(`Delete “${voice.name}”?`)) return;
          setLibrary(removeVoice(library, voice.id));
          changed(true);
        } }, 'Delete')))));
  el.id = 'saved';
  return el;
}

function spaceCard(): HTMLElement | null {
  if (!leftovers?.count) return null;
  return card('Free up space',
    h('p', {}, `The voice test left ${leftovers.count} other voice ${leftovers.count === 1 ? 'model' : 'models'} on this phone, about ${Math.round(leftovers.bytes / 1e6)} MB, plus its recordings. You no longer need them.`),
    h('button', { onclick: async () => {
      if (!confirm('Delete the other voice models, and the voice test’s recordings and ratings? Your chosen voice stays.')) return;
      try {
        await deleteModelsExcept(MODEL_ID);
        await store.clear('audio');
        await store.delete('state', 'session');
      } catch (error) {
        message = `Not everything could be deleted: ${error instanceof Error ? error.message : error}`;
      }
      leftovers = await leftoverModels(MODEL_ID);
      changed(true);
    } }, 'Delete them'));
}

const app = document.querySelector<HTMLElement>('#app')!;
document.body.append(compareBar);

/** Save, then refresh what depends on the settings. `whole` also rebuilds the controls. */
function changed(whole = false): void {
  saveDraft();
  if (whole) render();
  else updateTiles();
  updateBar();
}

function render(): void {
  const focus = document.activeElement?.id;
  app.replaceChildren(...[
    h('header', {}, h('h1', {}, 'EPUB Listener'), h('p', {}, 'Voice studio'), h('a', { href: './' }, 'Back to your books')),
    compareCard(), adjustCard(), passageCard(), savedCard(), spaceCard(),
    h('footer', {}, h('a', { href: 'test.html' }, 'Voice test and lock screen test'), h('p', { className: 'quiet' }, `Version ${__BUILD__}`)),
  ].filter((x): x is HTMLElement => !!x));
  if (focus) document.getElementById(focus)?.focus({ preventScroll: true });
}

async function begin(): Promise<void> {
  render();
  updateBar();
  await setUpServiceWorker();
  if (!self.crossOriginIsolated && import.meta.env.PROD) {
    message = 'Multi-core processing is off, so samples will be slow. Close the app fully and open it again.';
    updateBar();
  }
  leftovers = await leftoverModels(MODEL_ID).catch(() => null);
  if (leftovers?.count) render();
}

void begin();
