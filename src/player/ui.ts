/** The player's screen, the small bar at the bottom of the others, and the lock screen's controls. */
import { keep } from '../lib/local';
import { chapterStatus, clock, dropTrack, loadedTrack, nextChapters, preparer } from '../audio-ui';
import type { Book } from '../books/shelf';
import { LostAudio, audioOf } from '../books/tracks';
import { type Child, card, h } from '../ui/dom';
import { savePlace } from './places';
import { Player, fullLength } from './player';

const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const RATE_KEY = 'epub-listener.rate';
const BACK = 15;
const FORWARD = 30;

const audio = h('audio', { preload: 'auto', id: 'player' });
document.body.append(audio);

/** Set by the storage rules. */
export const hooks: { finished: (book: Book, chapter: number) => void } = { finished: () => {} };

export const player = new Player({
  audio,
  track: loadedTrack,
  open: async (book, track) => {
    try {
      return await audioOf(book.id, track);
    } catch (error) {
      // iOS cleared it, unless it has just been replaced by the finished file. Make it again.
      if (error instanceof LostAudio && loadedTrack(book, track.chapter) === track) {
        await dropTrack(book, track.chapter);
        if (player.playing && player.chapter === track.chapter) preparer.urgent(book, track.chapter);
      }
      throw error;
    }
  },
  finished: (book, chapter) => hooks.finished(book, chapter),
  prepare: (book, chapter) => {
    const track = loadedTrack(book, chapter);
    if (track?.state !== 'done') preparer.urgent(book, chapter);
    const done = (i: number) => loadedTrack(book, i)?.state === 'done';
    const included = book.chapters.flatMap((c, i) => (c.include && i > chapter ? [i] : []));
    const next = included.find((i) => !(done(i) && !loadedTrack(book, i)!.pieces)); // Pass over empty ones.
    if (next !== undefined && !done(next)) preparer.add(book, [next], true);
  },
  save: (book, place) => {
    book.place = place;
    savePlace(book.id, place);
  },
});
const savedRate = Number(localStorage.getItem(RATE_KEY));
if (RATES.includes(savedRate)) player.setRate(savedRate);

/** 1:02:03 */
function time(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const [hours, minutes] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}
const PLAY = 'M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5Z';
const PAUSE = 'M6 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm8 0h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z';

function playButton(className: string): { node: HTMLButtonElement; update: () => void } {
  const node = h('button', { className, onclick: () => player.toggle() });
  let shown: boolean | null = null;
  return { node, update: () => {
    if (shown === player.playing) return;
    shown = player.playing;
    node.replaceChildren(icon(shown ? PAUSE : PLAY));
    node.setAttribute('aria-label', shown ? 'Pause' : 'Play');
  } };
}

/** What is going on, when that is not simply playing. */
function situation(): string {
  if (player.message) return player.message;
  if (!player.waiting) return '';
  if (preparer.problem) return `The voice stopped. ${preparer.problem}`;
  const { work } = preparer;
  if (player.book && !preparer.has(player.book.id, player.chapter)) return 'Preparing was stopped. Tap pause, then play, to carry on.';
  if (work && work.chapter === player.chapter && work.book === player.book && work.stage !== 'Reading aloud') return `${work.stage}…`;
  return player.seconds > 1 ? 'Waiting for the voice to catch up…' : 'Making the first sentences…';
}

/** Start listening, from where the book was left unless a chapter is given. Call this from a tap. */
export function listen(book: Book, chapter?: number): void {
  const { place } = book;
  const first = book.chapters.findIndex((c) => c.include);
  const finished = place?.fraction === 1 && !book.chapters.some((c, i) => i > place.chapter && c.include);
  const target = chapter ?? (place && !finished ? place.chapter : first);
  const here = player.book === book && player.chapter === target;
  if (here && !finished) player.play();
  else player.open(book, target, place?.chapter === target && !finished && place.fraction < 0.995 ? place.seconds : 0);
  location.hash = '#play';
}

export const placeText = (book: Book): string => {
  const { place } = book;
  if (!place || place.fraction === 0 && place.chapter === book.chapters.findIndex((c) => c.include)) return '';
  return `${book.chapters[place.chapter]?.title ?? ''}, ${time(place.seconds)}`;
};

export function playerScreen(book: Book, cover: HTMLElement): { nodes: Child[]; update: () => void } {
  const title = h('h1', { tabIndex: -1 });
  const status = h('p', { className: 'status', role: 'status' });
  const seek = h('input', { type: 'range', min: 0, step: 1, 'aria-label': 'Place in the chapter' });
  const now = h('span', {});
  const left = h('span', {});
  const ready = h('p', { className: 'quiet center' });
  const play = playButton('play');
  let dragging = false;
  seek.addEventListener('input', () => {
    dragging = true;
    now.textContent = time(seek.valueAsNumber);
  });
  seek.addEventListener('change', () => {
    dragging = false;
    player.seek(seek.valueAsNumber);
  });

  const speed = h('select', { onchange: () => {
    player.setRate(Number(speed.value));
    keep(RATE_KEY, speed.value);
  } }, ...RATES.map((r) => h('option', { value: r }, `${r}×`)));
  const sleep = h('select', { onchange: () => player.setSleep(sleep.value === 'chapter' ? 'chapter' : Number(sleep.value) || null) },
    h('option', { value: '' }, 'Off'), ...[5, 10, 15, 30, 45, 60].map((m) => h('option', { value: m }, `${m} minutes`)), h('option', { value: 'chapter' }, 'End of chapter'));
  const sleepLeft = h('p', { className: 'quiet center' });

  const rows = book.chapters.flatMap((c, i) => {
    if (!c.include) return [];
    const note = h('small', {});
    const button = h('button', { className: 'row', onclick: () => {
      if (player.chapter === i && player.book === book) player.toggle();
      else listen(book, i);
      scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    } }, h('span', {}, c.title), note);
    return [{ i, button, note }];
  });
  const list = card('Chapters', h('div', { className: 'rows' }, ...rows.map((r) => r.button)));

  const update = () => {
    const { chapter, track } = player;
    const name = book.chapters[chapter]?.title ?? '';
    if (title.textContent !== name) title.textContent = name;
    play.update();
    const said = situation();
    if (status.textContent !== said) status.textContent = said;
    const { seconds, length } = player;
    seek.max = String(Math.max(1, Math.round(length)));
    if (!dragging) {
      seek.value = String(Math.round(seconds));
      now.textContent = time(seconds);
    }
    left.textContent = `${track?.state === 'done' ? '' : 'about '}−${time(length - seconds)}`;
    seek.setAttribute('aria-valuetext', `${clock(seconds)} of ${clock(length)}`);
    ready.textContent = track?.state === 'done' ? '' : track ? `The first ${clock(track.seconds)} can be played so far.` : '';
    ready.hidden = !ready.textContent;
    speed.value = String(player.rate);
    if (!player.sleep) sleep.value = '';
    sleepLeft.textContent = player.sleep && player.sleep !== 'chapter' ? `Stops in ${clock(Math.max(60, (player.sleep.until - Date.now()) / 1000))}.` : '';
    sleepLeft.hidden = !sleepLeft.textContent;
    for (const { i, button, note } of rows) {
      const current = i === chapter;
      if ((button.getAttribute('aria-current') === 'true') !== current) button.setAttribute('aria-current', String(current));
      const text = chapterStatus(book, i) ?? clock(fullLength(book, i)).replace(/^/, 'about ');
      if (note.textContent !== text) note.textContent = text;
    }
  };
  update();
  return {
    update,
    nodes: [
      h('a', { className: 'back', href: `#book/${book.id}` }, `‹ ${book.title}`),
      h('section', { className: 'deck' },
        cover,
        h('div', { className: 'center' }, title, h('p', { className: 'quiet' }, book.title)),
        h('div', {}, seek, h('div', { className: 'times' }, now, left), ready),
        h('div', { className: 'controls' },
          h('button', { className: 'jump', 'aria-label': `Back ${BACK} seconds`, onclick: () => player.skip(-BACK) }, `−${BACK}`),
          play.node,
          h('button', { className: 'jump', 'aria-label': `Forward ${FORWARD} seconds`, onclick: () => player.skip(FORWARD) }, `+${FORWARD}`)),
        status,
        h('div', { className: 'pair' },
          h('label', { className: 'field' }, 'Speed', speed), h('label', { className: 'field' }, 'Sleep timer', sleep)),
        sleepLeft),
      list,
    ],
  };
}

/** The bar shown on the other screens while a book is open. */
export function miniPlayer(): { node: HTMLElement; update: (hidden: boolean) => void } {
  const play = playButton('small-play');
  const title = h('strong', {});
  const detail = h('small', {});
  const node = h('aside', { className: 'mini', 'aria-label': 'Player', hidden: true },
    h('a', { href: '#play', 'aria-label': 'Open the player' }, title, detail), play.node);
  return { node, update: (hidden) => {
    const { book } = player;
    node.hidden = hidden || !book;
    if (!book || node.hidden) return;
    play.update();
    const said = situation();
    title.textContent = book.chapters[player.chapter]?.title ?? '';
    detail.textContent = said || `${book.title} · ${time(player.seconds)}`;
  } };
}

// ---------------------------------------------------------------- lock screen

let described = '';
/** Tell iOS what is playing, for the lock screen and Control Center. */
export function describe(coverUrl: string | undefined): void {
  const session = navigator.mediaSession;
  const { book, chapter } = player;
  if (!session || !book) return;
  const key = `${book.id}/${chapter}/${coverUrl}`;
  if (key !== described) {
    described = key;
    session.metadata = new MediaMetadata({
      title: book.chapters[chapter]?.title ?? book.title, artist: book.author || book.title, album: book.title,
      artwork: [coverUrl ? { src: coverUrl, sizes: '480x720', type: 'image/jpeg' } : { src: new URL('icon-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }],
    });
  }
  session.playbackState = player.playing ? 'playing' : 'paused';
}

function position(): void {
  const { duration, currentTime } = audio;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession?.setPositionState({ duration, position: Math.min(currentTime, duration), playbackRate: player.rate });
  } catch { /* Only the lock screen's progress bar depends on it. */ }
}
for (const event of ['loadedmetadata', 'seeked', 'ratechange', 'playing']) audio.addEventListener(event, position);

const handle = (action: MediaSessionAction, run: (details: MediaSessionActionDetails) => void) => {
  try {
    navigator.mediaSession?.setActionHandler(action, run);
  } catch { /* Not every action exists in every version. */ }
};
handle('play', () => player.play());
handle('pause', () => player.pause());
handle('seekbackward', () => player.skip(-BACK));
handle('seekforward', () => player.skip(FORWARD));
handle('seekto', ({ seekTime }) => seekTime !== undefined && player.seek(seekTime));

document.addEventListener('visibilitychange', () => document.hidden && player.hiding());
addEventListener('pagehide', () => player.hiding());

/** What to show for a book's main button. */
export const playLabel = (book: Book): string => (player.book === book && player.playing ? 'Open the player' : placeText(book) ? 'Continue listening' : 'Play');
/** Whether opening this book is likely to need the voice soon. */
export const needsVoice = (book: Book): boolean => {
  const next = nextChapters(book, () => false)[0];
  return next !== undefined && loadedTrack(book, next)?.state !== 'done';
};
