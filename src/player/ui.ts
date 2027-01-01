/** The player's screen, the small bar at the bottom of the others, and the lock screen's controls. */
import { keep } from '../lib/local';
import { chapterStatus, clock, dropTrack, loadedTrack, nextChapters, preparer } from '../audio-ui';
import { blockNear, mustStartAt, sharesOf } from '../books/marks';
import { type Book, openBook } from '../books/shelf';
import { LostAudio, audioOf } from '../books/tracks';
import { type Child, card, h } from '../ui/dom';
import { backLink, pauseIcon, playIcon, skipIcon } from '../ui/icons';
import { preferences } from '../preferences';
import { savePlace } from './places';
import { Standby } from './standby';
import { type Place, Player, type Spot, fullLength } from './player';

export const RATES = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const RATE_KEY = 'epub-listener.rate';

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
  prepare: (book, chapter, spot) => {
    standby.prime(); // Play was tapped. Not sooner, or it would interrupt music from another app.
    const track = loadedTrack(book, chapter);
    const start = spot && mustStartAt(track, spot.block, spot.seconds) ? spot.block : undefined;
    if (track?.state !== 'done' || start !== undefined) preparer.urgent(book, chapter, start);
    const done = (i: number) => loadedTrack(book, i)?.state === 'done';
    const included = book.chapters.flatMap((c, i) => (c.include && i > chapter ? [i] : []));
    const next = included.find((i) => !(done(i) && !loadedTrack(book, i)!.pieces)); // Pass over empty ones.
    // The next chapter will be heard from its beginning, even if it was once started in the middle.
    if (next !== undefined && (!done(next) || loadedTrack(book, next)!.start)) preparer.add(book, [next], true, loadedTrack(book, next)?.start ? 0 : undefined);
    return start !== undefined;
  },
  locate: async (book, chapter, fraction) => {
    const blocks = await (await openBook(book)).text(book.chapters[chapter]);
    return blockNear(sharesOf(blocks.map((b) => (b.kind === 'break' ? 0 : b.text.length))), fraction).block;
  },
  save: (book, place) => {
    book.place = place;
    savePlace(book.id, place);
  },
});
const standby = new Standby(h('audio', { preload: 'auto' }), () => preferences().resume);
player.onheld = () => standby.begin();
audio.addEventListener('playing', () => standby.end());
const savedRate = Number(localStorage.getItem(RATE_KEY));
if (RATES.includes(savedRate)) player.setRate(savedRate);
export function chooseRate(rate: number): void {
  player.setRate(rate);
  keep(RATE_KEY, String(rate));
}

/** 1:02:03 */
function time(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  const [hours, minutes] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return hours ? `${hours}:${pad(minutes)}:${pad(s % 60)}` : `${minutes}:${pad(s % 60)}`;
}

function playButton(className: string): { node: HTMLButtonElement; update: () => void } {
  const node = h('button', { className, onclick: () => player.toggle() });
  let shown: boolean | null = null;
  return { node, update: () => {
    if (shown === player.playing) return;
    node.classList.toggle('swap', shown !== null); // Not the first time, when nothing has changed yet.
    shown = player.playing;
    node.replaceChildren(shown ? pauseIcon() : playIcon());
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
  return player.seconds > player.offset + 1 && player.track ? 'Waiting for the voice to catch up…' : 'Making the first sentences…';
}

export const spotOf = (place: Place): Spot | null => (place.block === undefined ? null : { block: place.block, eye: !!place.eye });

/** Start listening, from where the book was left unless a chapter is given. Call this from a tap. */
export function listen(book: Book, chapter?: number, stay = false): void {
  const { place } = book;
  const first = book.chapters.findIndex((c) => c.include);
  const finished = place?.fraction === 1 && !book.chapters.some((c, i) => i > place.chapter && c.include);
  const target = chapter ?? (place && !finished ? place.chapter : first);
  const here = player.book === book && player.chapter === target;
  if (here && !finished) player.play();
  else if (place?.chapter === target && !finished && (place.fraction < 0.995 || place.eye)) player.open(book, target, place.seconds, true, spotOf(place));
  else player.open(book, target);
  if (!stay) location.hash = '#play';
}

export const placeText = (book: Book): string => {
  const { place } = book;
  if (!place || place.fraction === 0 && !place.block && place.chapter === book.chapters.findIndex((c) => c.include)) return '';
  return `${book.chapters[place.chapter]?.title ?? ''}, ${time(place.seconds)}`;
};

export function playerScreen(book: Book, cover: HTMLElement): { nodes: Child[]; update: () => void } {
  const title = h('h1', { tabIndex: -1 });
  const status = h('p', { className: 'status', role: 'status' });
  const seek = h('input', { type: 'range', min: 0, step: 1, 'aria-label': 'Place in the chapter' });
  const now = h('span', {});
  const left = h('span', {});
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

  const speed = h('select', { onchange: () => chooseRate(Number(speed.value)) }, ...RATES.map((r) => h('option', { value: r }, `${r}×`)));
  const sleep = h('select', { onchange: () => player.setSleep(sleep.value === 'chapter' ? 'chapter' : Number(sleep.value) || null) },
    h('option', { value: '' }, 'Off'), ...[5, 10, 15, 30, 45, 60].map((m) => h('option', { value: m }, `${m} minutes`)), h('option', { value: 'chapter' }, 'End of chapter'));
  const text = h('a', { className: 'button' }, 'Read along');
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

  const { back, forward } = preferences();
  const deck = h('section', { className: 'deck' },
    h('div', { className: 'art' }, cover),
    h('div', { className: 'titles' }, title, h('p', { className: 'quiet' }, book.title)),
    h('div', {}, seek, h('div', { className: 'times' }, now, left)),
    h('div', { className: 'controls' },
      h('button', { className: 'jump', 'aria-label': `Back ${back} seconds`, onclick: () => player.skip(-back) }, skipIcon(back, false)),
      play.node,
      h('button', { className: 'jump', 'aria-label': `Forward ${forward} seconds`, onclick: () => player.skip(forward) }, skipIcon(forward, true))),
    status,
    h('div', { className: 'pair pills' },
      h('label', {}, 'Speed', speed), h('label', {}, 'Sleep', sleep)),
    text,
    sleepLeft);

  const update = () => {
    const { chapter, track } = player;
    const name = book.chapters[chapter]?.title ?? '';
    if (title.textContent !== name) title.replaceChildren(title.textContent ? h('span', {}, name) : name); // A change of chapter fades in.
    const href = `#book/${book.id}/${chapter}`;
    if (text.getAttribute('href') !== href) text.setAttribute('href', href);
    play.update();
    deck.classList.toggle('paused', !player.playing);
    const said = situation();
    if (status.textContent !== said) status.textContent = said;
    const { seconds, length } = player;
    seek.max = String(Math.max(1, Math.round(length)));
    if (!dragging) {
      seek.value = String(Math.round(seconds));
      now.textContent = time(seconds);
    }
    seek.style.setProperty('--done', `${(seek.valueAsNumber / Number(seek.max)) * 100}%`);
    left.textContent = `−${time(length - seconds)}`;
    seek.setAttribute('aria-valuetext', `${clock(seconds)} of ${clock(length)}`);
    seek.style.setProperty('--ready', `${track?.state === 'done' ? 100 : ((player.offset + (track?.seconds ?? 0)) / Math.max(1, length)) * 100}%`);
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
      backLink(book.title, `#book/${book.id}`),
      deck,
      list,
    ],
  };
}

/** The bar shown on the other screens while a book is open. */
export function miniPlayer(): { node: HTMLElement; update: (hidden: boolean, cover?: () => HTMLElement) => void } {
  const play = playButton('small-play');
  const title = h('strong', {});
  const detail = h('small', {});
  const art = h('span', { className: 'thumb' });
  let shown = '';
  const node = h('aside', { className: 'mini', 'aria-label': 'Player', hidden: true },
    h('a', { href: '#play' }, h('span', { className: 'unseen' }, 'Open the player: '), art, h('span', {}, title, detail)), play.node);
  return { node, update: (hidden, cover) => {
    const { book } = player;
    node.hidden = hidden || !book;
    if (!book || node.hidden) return;
    play.update();
    const look = `${book.id}/${book.editedAt ?? ''}`;
    if (cover && shown !== look) {
      shown = look;
      art.replaceChildren(cover());
    }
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
  const key = `${book.id}/${chapter}/${coverUrl}/${book.title}`;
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
    navigator.mediaSession?.setPositionState({ duration: player.offset + duration, position: player.offset + Math.min(currentTime, duration), playbackRate: player.rate });
  } catch { /* Only the lock screen's progress bar depends on it. */ }
}
for (const event of ['loadedmetadata', 'seeked', 'ratechange', 'playing']) audio.addEventListener(event, position);

const handle = (action: MediaSessionAction, run: (details: MediaSessionActionDetails) => void) => {
  try {
    navigator.mediaSession?.setActionHandler(action, run);
  } catch { /* Not every action exists in every version. */ }
};
handle('play', () => player.play());
handle('pause', () => {
  const { playing } = player;
  player.pause();
  if (playing) standby.begin(); // From AirPods or the lock screen, which will want to start it again.
});
handle('seekbackward', () => player.skip(-preferences().back));
handle('seekforward', () => player.skip(preferences().forward));
handle('seekto', ({ seekTime }) => seekTime !== undefined && player.seek(document.hidden ? Math.max(player.offset, seekTime) : seekTime));

document.addEventListener('visibilitychange', () => document.hidden && player.hiding());
addEventListener('pagehide', () => player.hiding());

/** What to show for a book's main button. */
export const playLabel = (book: Book): string => (player.book === book && player.playing ? 'Open the player' : placeText(book) ? 'Continue listening' : 'Play');
/** Whether opening this book is likely to need the voice soon. */
export const needsVoice = (book: Book): boolean => {
  const next = nextChapters(book, () => false)[0];
  return next !== undefined && loadedTrack(book, next)?.state !== 'done';
};
