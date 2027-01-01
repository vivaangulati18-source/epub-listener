/** The parts of the library that prepare chapters and let the user listen to them. */
import type { Book } from './books/shelf';
import { type Track, listTracks, removeTrack, sameVoices } from './books/tracks';
import { isPast } from './books/room';
import { LoudnessMeter, silentWav, toInt16, wavHeader } from './lib/audio';
import { trimSilence } from './speech/finish';
import { Preparer, currentVoices } from './speech/preparer';
import { speakable } from './speech/speakable';
import { loadWords, setWord, storeWords } from './speech/words';
import { type Child, card, h } from './ui/dom';
import { loadLibrary, storeLibrary } from './voice/library';
import { describeVoice } from './voice/settings';

export const preparer = new Preparer();
const tracks = new Map<string, Map<number, Track>>();
const MORE = 3;

/** Redraws the parts of the current screen that change while audio is being made. */
let live: () => void = () => {};
export const setLive = (update: () => void): void => {
  live = update;
};
preparer.onchange = () => live();
/** Whether anyone can see the screen. Nothing is drawn while they cannot. */
let seen: () => boolean = () => true;
export const setSeen = (test: () => boolean): void => {
  seen = test;
};
preparer.ontrack = (id, track) => {
  tracks.get(id)?.set(track.chapter, track);
  if (seen()) live();
};

export const megabytes = (bytes: number): string => (bytes < 950_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
export const reason = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Something unexpected went wrong.');
export function clock(seconds: number): string {
  const s = Math.round(seconds);
  const [hours, minutes, rest] = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60];
  return hours ? `${hours} h ${minutes} min` : minutes ? `${minutes} min${minutes < 10 && rest ? ` ${rest} s` : ''}` : `${rest} s`;
}

export async function loadTracks(book: Book): Promise<void> {
  tracks.set(book.id, new Map((await listTracks(book.id)).map((t) => [t.chapter, t])));
}
const trackOf = (book: Book, chapter: number): Track | undefined => tracks.get(book.id)?.get(chapter);
export const loadedTrack = trackOf;
const count = (n: number): string => (n === 1 ? 'next chapter' : `next ${n} chapters`);
export const loadedTracks = (book: Book): Track[] => [...(tracks.get(book.id)?.values() ?? [])];
/** Delete one chapter's audio. */
export async function dropTrack(book: Book, chapter: number): Promise<void> {
  tracks.get(book.id)?.delete(chapter);
  await removeTrack(book.id, chapter);
  live();
}
/** Chapters still ahead whose audio was made with voices other than the ones chosen now. */
export function outdated(book: Book): number[] {
  const now = currentVoices();
  return loadedTracks(book).filter((t) => t.pieces > 0 && !isPast({ book, track: t }) && !preparer.has(book.id, t.chapter) && !sameVoices(t.voices, now))
    .map((t) => t.chapter).sort((a, b) => a - b);
}
export const audioBytes = (book: Book): number => [...(tracks.get(book.id)?.values() ?? [])].reduce((sum, t) => sum + t.bytes, 0);
export function forgetTracks(book: Book): void {
  tracks.delete(book.id);
}

/** What to prepare next: the chapter being listened to and the one after, or a few more once those are ready. */
export function nextChapters(book: Book, done: (chapter: number) => boolean, more = false): number[] {
  const from = book.place?.chapter ?? 0;
  const included = book.chapters.flatMap((c, i) => (c.include && i >= from ? [i] : []));
  const usual = included.slice(0, 2).filter((i) => !done(i));
  return usual.length && !more ? usual : included.filter((i) => !done(i)).slice(0, MORE);
}

/** One line about a chapter's audio, or null when there is none. */
export function chapterStatus(book: Book, chapter: number): string | null {
  const { work } = preparer;
  if (work?.book.id === book.id && work.chapter === chapter) return `Preparing, ${Math.round(work.fraction * 100)}%`;
  if (preparer.has(book.id, chapter)) return 'Waiting its turn';
  const track = trackOf(book, chapter);
  if (track?.state === 'done' && !track.pieces) return 'Nothing to read';
  if (track?.state === 'done') return `Ready · ${clock(track.seconds)}`;
  return track ? `${Math.round((track.next / Math.max(1, track.units)) * 100)}% prepared` : null;
}

const KEEP_OPEN = 'Keep the app open and the phone unlocked.';

/** The status of the work going on now, which updates in place. */
function progressView(): { node: HTMLElement; update: () => void } {
  const title = h('p', { className: 'strong' });
  const detail = h('p', { className: 'quiet' });
  const bar = h('progress', { max: 1, 'aria-label': 'Preparing the chapter' });
  const node = h('div', { className: 'working' }, title, bar, detail, h('p', { className: 'quiet' }, KEEP_OPEN));
  return {
    node,
    update: () => {
      const { work } = preparer;
      node.hidden = !work;
      if (!work) return;
      title.textContent = work.book.chapters[work.chapter].title;
      bar.value = work.fraction;
      const facts = [work.stage];
      if (work.stage === 'Reading aloud') {
        facts[0] = `${Math.round(work.fraction * 100)}%`;
        if (work.left !== null) facts.push(`about ${clock(Math.max(1, work.left))} left`);
      }
      detail.textContent = facts.join(' · ');
    },
  };
}

function voiceChoice(role: 'narrator' | 'dialogue', changed: () => void): HTMLElement {
  const library = loadLibrary();
  const select = h('select', { onchange: () => {
    const now = loadLibrary();
    storeLibrary(select.value ? { ...now, [role]: select.value } : { ...now, dialogue: null });
    changed();
  } },
    role === 'dialogue' && h('option', { value: '' }, 'Same as narrator'),
    ...library.voices.map((v) => h('option', { value: v.id }, v.name)));
  select.value = library[role] ?? '';
  return h('label', { className: 'choice' }, h('span', {}, role === 'narrator' ? 'Narrator' : 'Dialogue'), select);
}

/** The audio card on a book's page. Returns the function that keeps it up to date. */
export function bookAudio(book: Book, letGo: (chapter: number) => void): { node: HTMLElement; update: () => void } {
  const progress = progressView();
  const problem = h('p', { className: 'bad', role: 'alert' });
  const done = (i: number) => trackOf(book, i)?.state === 'done' || preparer.has(book.id, i);
  const main = h('button', { onclick: () => preparer.add(book, nextChapters(book, done)) });
  const more = h('button', { onclick: () => preparer.add(book, nextChapters(book, done, true)) }, 'Prepare more');
  const stop = h('button', { onclick: () => void preparer.stop() }, 'Stop');
  const oldText = h('p', {});
  const old = h('div', { className: 'aside' }, oldText, h('button', { onclick: async () => {
    const chapters = outdated(book);
    if (!confirm(`Make ${chapters.length === 1 ? 'this chapter' : `these ${chapters.length} chapters`} again with the voices chosen now? The audio you have will be replaced.`)) return;
    try {
      for (const chapter of chapters) {
        letGo(chapter);
        await dropTrack(book, chapter);
      }
      preparer.add(book, chapters);
    } catch (error) {
      problem.textContent = reason(error);
      problem.hidden = false;
    }
  } }, 'Make again'));
  const update = () => {
    progress.update();
    problem.textContent = preparer.problem ?? '';
    problem.hidden = !preparer.problem;
    const busy = !!preparer.work;
    const next = nextChapters(book, done);
    main.hidden = busy || !next.length;
    stop.hidden = !busy;
    more.hidden = !busy || !next.length;
    const begun = next.some((i) => trackOf(book, i));
    main.textContent = begun ? 'Continue preparing' : `Prepare ${count(next.length)}`;
    const stale = outdated(book).length;
    old.hidden = !stale;
    oldText.textContent = stale === 1
      ? '1 chapter uses other voices.'
      : `${stale} chapters use other voices.`;
  };
  update();
  return {
    update,
    node: card('Audio', progress.node, problem, main, h('div', { className: 'pair' }, more, stop),
      voiceChoice('narrator', () => update()), voiceChoice('dialogue', () => update()), old),
  };
}

function facts(track: Track): string {
  if (!track.pieces) return 'Nothing to read.';
  const { narrator, dialogue } = track.voices;
  return [
    describeVoice(narrator), dialogue && `Dialogue ${describeVoice(dialogue)}`,
    clock(track.seconds), megabytes(track.bytes),
    track.doubts ? `${track.doubts} ${track.doubts === 1 ? 'sentence' : 'sentences'} may have words missing` : '',
  ].filter(Boolean).join(' · ');
}

/** The audio card on a chapter's page. */
export function chapterAudio(book: Book, chapter: number, play: () => void, erased: () => void): { node: HTMLElement; update: () => void } {
  const node = card('Audio');
  const progress = progressView();
  let shown = '';
  const problem = h('p', { className: 'bad', role: 'alert' });
  const erase = async (question: string): Promise<boolean> => {
    if (!confirm(question)) return false;
    try {
      erased();
      await dropTrack(book, chapter);
      return true;
    } catch (error) {
      problem.textContent = reason(error);
      return false;
    }
  };
  const update = () => {
    const track = trackOf(book, chapter);
    const working = preparer.work?.book.id === book.id && preparer.work.chapter === chapter;
    progress.update();
    const state = [working, preparer.has(book.id, chapter), track?.state, !working && track?.pieces, preparer.problem].join();
    if (state === shown) return;
    shown = state;
    problem.textContent = preparer.problem ?? '';
    const listen = h('button', { className: 'primary', onclick: play }, 'Play');
    const prepare = (label: string) => h('button', { onclick: () => preparer.add(book, [chapter]) }, label);
    const rest: Child[] = [h('h2', {}, 'Audio')];
    if (working) rest.push(listen, progress.node, h('button', { onclick: () => void preparer.stop() }, 'Stop'));
    else if (preparer.has(book.id, chapter)) rest.push(listen, h('p', {}, 'Waiting its turn.'));
    else if (track?.state === 'done') {
      rest.push(track.pieces > 0 && listen, h('p', { className: 'quiet' }, facts(track)), h('div', { className: 'pair' },
        h('button', { onclick: async () => {
          if (await erase('Make this chapter again with the voices chosen now? The audio you have will be replaced.')) preparer.add(book, [chapter]);
          update();
        } }, 'Make again'),
        h('button', { className: 'danger', onclick: async () => {
          if (await erase('Delete this chapter’s audio? You can make it again.')) update();
        } }, 'Delete audio')));
    } else if (track) {
      rest.push(listen, h('p', {}, `${chapterStatus(book, chapter)}.`), prepare('Continue preparing'));
    } else rest.push(listen, prepare('Prepare'));
    node.replaceChildren(...rest.filter((c): c is Node => !!c), problem);
  };
  update();
  return { node, update };
}

/** The list of how to say names. */
export function wordsScreen(): Child[] {
  const list = h('ul', { className: 'words' });
  const word = h('input', { type: 'text', placeholder: 'Siobhan', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
  const say = h('input', { type: 'text', placeholder: 'Shivawn', autocapitalize: 'off', autocomplete: 'off', spellcheck: false });
  const status = h('p', { role: 'status' });
  const player = h('audio', {});
  let stop = new AbortController();
  const hear = async (text: string) => {
    if (!text.trim()) return void (status.textContent = 'Write how it sounds first.');
    stop.abort();
    const { signal } = (stop = new AbortController());
    if (!player.src) {
      // iOS only lets a player start by itself later if a tap has started it once.
      player.src = URL.createObjectURL(new Blob([silentWav()], { type: 'audio/wav' }));
      void player.play().catch(() => {});
    }
    try {
      status.textContent = 'Making the sample…';
      const { voicebox } = preparer;
      await voicebox.ready(signal, (stage, fraction) => (status.textContent = `${stage}${fraction === undefined ? '' : ` ${Math.round(fraction * 100)}%`}…`));
      const speech = await voicebox.speak(speakable(`They asked ${text.trim()} about it.`), currentVoices().narrator, signal);
      const pcm = trimSilence(speech.pcm, voicebox.rate);
      const meter = new LoudnessMeter(voicebox.rate);
      meter.add(pcm);
      if (player.src) URL.revokeObjectURL(player.src);
      player.src = URL.createObjectURL(new Blob([wavHeader(pcm.length, voicebox.rate), toInt16(pcm, meter.gain())], { type: 'audio/wav' }));
      await player.play();
      status.textContent = '';
    } catch (error) {
      if (!signal.aborted) status.textContent = error instanceof DOMException && error.name === 'NotAllowedError' ? 'Ready. Tap Hear it again.' : reason(error);
    }
  };
  const draw = () => list.replaceChildren(...loadWords().map((w) => h('li', {},
    h('span', {}, h('strong', {}, w.word), ` → ${w.say}`),
    h('button', { 'aria-label': `Hear ${w.word}`, onclick: () => void hear(w.say) }, 'Hear it'),
    h('button', { className: 'danger', 'aria-label': `Remove ${w.word}`, onclick: () => {
      storeWords(loadWords().filter((x) => x.word !== w.word));
      draw();
    } }, 'Remove'))));
  draw();
  return [
    h('header', {}, h('h1', { tabIndex: -1 }, 'Pronunciations')),
    h('section', { 'aria-label': 'Add a word' },
      h('label', { className: 'field' }, 'Written', word), h('label', { className: 'field' }, 'Sounds like', say),
      h('div', { className: 'pair' },
        h('button', { onclick: () => void hear(say.value || word.value) }, 'Hear it'),
        h('button', { className: 'primary', onclick: () => {
          if (!word.value.trim() || !say.value.trim()) return void (status.textContent = 'Fill in both boxes first.');
          if (!storeWords(setWord(loadWords(), word.value, say.value))) return void (status.textContent = 'It could not be saved: the phone is full.');
          word.value = say.value = '';
          status.textContent = 'Saved.';
          draw();
        } }, 'Save')),
      status),
    list,
  ];
}
