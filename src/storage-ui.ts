/** The storage screen, and the rules that keep audio from filling the phone. */
import { audioBytes, clock, dropTrack, loadedTrack, loadedTracks, loadTracks, megabytes, preparer, reason } from './audio-ui';
import { isPast, likelyBytes, makeRoom } from './books/room';
import { type Book, bytesUsed } from './books/shelf';
import { removeTracks } from './books/tracks';
import { deleteModelsExcept, isDownloaded, leftoverModels } from './engine/download';
import { filesFor, modelById } from './engine/models';
import { FullError, store } from './lib/store';
import { hooks, player } from './player/ui';
import { LIMITS, loadSettings, storeSettings } from './settings';
import { type Child, card, h } from './ui/dom';
import { MODEL_ID } from './voice/settings';

let shelf: () => Book[] = () => [];
export const setShelf = (books: () => Book[]): void => {
  shelf = books;
};

const inUse = (book: Book, chapter: number): boolean =>
  player.book === book && player.chapter === chapter || preparer.work?.book === book && preparer.work.chapter === chapter;
const held = () => shelf().flatMap((book) => loadedTracks(book).map((track) => ({ book, track })));
const limitText = (mb: number): string => (mb < 1000 ? `${mb} MB` : `${mb / 1000} GB`);

async function clear(room: ReturnType<typeof makeRoom>): Promise<void> {
  for (const { book, track } of room.remove) await dropTrack(book, track.chapter);
}

preparer.room = async ({ book, chapter, needed }, urgent = false) => {
  const settings = loadSettings();
  const busy = (h: { book: Book; track: { chapter: number } }) => inUse(h.book, h.track.chapter);
  if (urgent) {
    // The phone itself is full, so everything already heard can go.
    const room = makeRoom(held(), { ...settings, limit: 0 }, 0, busy);
    if (!room.remove.length) throw new FullError();
    return clear(room);
  }
  const incoming = Math.max(0, likelyBytes(book.chapters[chapter].words) - (loadedTrack(book, chapter)?.bytes ?? 0));
  const room = makeRoom(held(), settings, incoming, busy);
  await clear(room);
  if (room.over && !needed) {
    throw new Error(`Your ${limitText(settings.limit)} audio limit is reached, so “${book.chapters[chapter].title}” was not prepared. Delete some audio or raise the limit under Storage.`);
  }
};

hooks.finished = (book, chapter) => {
  if (!loadSettings().tidy || preparer.work?.book === book && preparer.work.chapter === chapter) return;
  void dropTrack(book, chapter).catch(() => {}); // Not worth interrupting a book for.
};

/** When the app opens: the last chapter of a finished book has nothing after it to set off its deletion. */
export async function tidyFinished(): Promise<void> {
  if (!loadSettings().tidy) return;
  for (const h of held()) if (h.track.chapter === h.book.place?.chapter && isPast(h)) await dropTrack(h.book, h.track.chapter);
}

async function testLeftovers(): Promise<{ models: number; bytes: number }> {
  const { count, bytes } = await leftoverModels(MODEL_ID);
  const recordings = await store.all<Blob>('audio');
  return { models: count, bytes: bytes + recordings.reduce((sum, r) => sum + (r?.size ?? 0), 0) };
}

export function storageScreen(redraw: () => void): Child[] {
  const books = shelf();
  const settings = loadSettings();
  const audio = books.reduce((sum, b) => sum + audioBytes(b), 0);
  const files = books.reduce((sum, b) => sum + bytesUsed(b), 0);
  const voice = h('dd', {}, '…');
  const old = h('section', { hidden: true });
  const problem = h('p', { className: 'bad', role: 'alert' });
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      redraw();
    } catch (error) {
      problem.textContent = reason(error);
    }
  };

  const model = modelById(MODEL_ID);
  void isDownloaded(model).then((yes) => (voice.textContent = yes ? megabytes(filesFor(model).reduce((sum, f) => sum + f.bytes, 0)) : 'Not downloaded yet'), () => (voice.textContent = 'Unknown'));
  void testLeftovers().then(({ bytes }) => {
    if (!bytes) return;
    old.hidden = false;
    old.append(h('h2', {}, 'Left over from the voice test'),
      h('p', {}, `Other voices and test recordings take up ${megabytes(bytes)}. You no longer need them.`),
      h('button', { className: 'danger', onclick: () => void attempt(async () => {
        await deleteModelsExcept(MODEL_ID);
        await store.clear('audio');
        await store.delete('state', 'session');
      }) }, 'Delete them'));
  }, () => {});

  const limit = h('select', { onchange: () => void attempt(async () => {
    storeSettings({ ...loadSettings(), limit: Number(limit.value) });
    await clear(makeRoom(held(), loadSettings(), 0, (x) => inUse(x.book, x.track.chapter)));
  }) }, ...LIMITS.map((mb) => h('option', { value: mb }, `${limitText(mb)}, about ${Math.round(mb / 22)} hours`)));
  limit.value = String(settings.limit);
  const tidy = h('input', { type: 'checkbox', role: 'switch', checked: settings.tidy, onchange: () => void storeSettings({ ...loadSettings(), tidy: tidy.checked }) });

  const kept = h('p', { className: 'quiet' });
  const ask = h('button', { hidden: true, onclick: () => void navigator.storage.persist().catch(() => false).then(showKept) }, 'Ask iOS to keep it');
  const showKept = async () => {
    const yes = await navigator.storage?.persisted?.().catch(() => false);
    kept.textContent = yes
      ? 'iOS has agreed not to clear this by itself.'
      : 'iOS may clear this if the phone runs short of space or the app is not opened for some weeks. Keep your original EPUB files.';
    ask.hidden = !!yes || !navigator.storage?.persist;
  };
  void showKept();

  const over = audio - settings.limit * 1e6;
  const withAudio = books.filter((b) => audioBytes(b) > 0);
  return [
    h('header', {}, h('h1', { tabIndex: -1 }, 'Storage')),
    card('In use',
      h('dl', { className: 'sizes' }, h('dt', {}, 'Audio'), h('dd', {}, audio ? megabytes(audio) : 'None'), h('dt', {}, 'Books'), h('dd', {}, files ? megabytes(files) : 'None'), h('dt', {}, 'Voice'), voice),
      h('progress', { max: settings.limit * 1e6, value: Math.min(audio, settings.limit * 1e6), 'aria-label': 'Audio compared with the limit' }),
      h('p', { className: over > 0 ? 'bad' : 'quiet' }, over > 0
        ? `Audio is ${megabytes(over)} over the limit. Chapters still ahead of you are never deleted without asking, so choose below.`
        : audio ? `${megabytes(audio)} of ${limitText(settings.limit)} for audio.` : `Up to ${limitText(settings.limit)} can be used for audio.`),
      problem),
    card('Audio settings',
      h('label', { className: 'switch' }, h('span', {}, 'Delete a chapter’s audio once you have finished it'), tidy),
      h('p', { className: 'quiet' }, 'The chapter you are in and the next one are always kept.'),
      h('label', { className: 'field' }, 'Most audio to keep', limit),
      h('p', { className: 'quiet' }, 'When the limit is reached, chapters you are past make room first, if the setting above is on.')),
    withAudio.length > 0 && card('Audio by book', h('ul', { className: 'plain' }, ...withAudio.map((book) => {
      const made = loadedTracks(book);
      return h('li', {}, h('div', {}, h('strong', {}, book.title), h('p', { className: 'quiet' },
        `${megabytes(audioBytes(book))} · ${made.length} ${made.length === 1 ? 'chapter' : 'chapters'} · ${clock(made.reduce((sum, t) => sum + t.seconds, 0))}`)),
      h('button', { className: 'danger', 'aria-label': `Delete audio of ${book.title}`, onclick: () => {
        if (!confirm(`Delete all the audio of “${book.title}”? The book and your place stay, and you can make the audio again.`)) return;
        void attempt(async () => {
          if (player.book === book) player.forget(book, player.chapter);
          if (preparer.work?.book === book) await preparer.stop();
          await removeTracks(book.id);
          await loadTracks(book);
        });
      } }, 'Delete audio'));
    }))),
    old,
    card('Keeping it safe', kept, ask),
  ];
}
