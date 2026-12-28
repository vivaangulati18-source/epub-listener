import './style.css';
import {
  bookAudio, chapterAudio, chapterStatus, forgetTracks, loadTracks, preparer, reason, setLive, wordsScreen,
} from './audio-ui';
import {
  type Book, coverOf, importBook, listBooks, minutesFor, openBook, progress, removeBook, saveBook, wordsIn,
} from './books/shelf';
import { blockAt, forgetReading, readingOf, saveReading } from './books/reading';
import { forgetPlace, latest, placedBooks } from './player/places';
import { describe, listen, miniPlayer, needsVoice, placeText, playLabel, player, playerScreen } from './player/ui';
import { setShelf, storageScreen, tidyFinished } from './storage-ui';
import { setUpServiceWorker } from './ui/service-worker';
import { type Child, card, h } from './ui/dom';
import { backLink, plusIcon } from './ui/icons';
import { loadLibrary } from './voice/library';

const app = document.querySelector<HTMLElement>('#app')!;
let books: Book[] = [];
let ready = false;
let busy: { name: string; count: string; stage: string; fraction: number } | null = null;
let notices: { title: string; text: string; bad: boolean }[] = [];
const covers = new Map<string, string>();

function duration(minutes: number): string {
  if (minutes < 1) return 'under a minute';
  const total = Math.round(minutes);
  if (total < 60) return `about ${total} min`;
  return total % 60 ? `about ${Math.floor(total / 60)} h ${total % 60} min` : `about ${total / 60} h`;
}
setShelf(() => books);
const count = (n: number, thing: string): string => `${n} ${thing}${n === 1 ? '' : 's'}`;
/** Listening time at the narrator's own pace. */
const listening = (words: number): string => {
  const voices = loadLibrary();
  return duration(minutesFor(words, voices.voices.find((v) => v.id === voices.narrator)?.settings.pace));
};
const progressText = (book: Book): string => {
  const done = Math.round(progress(book) * 100);
  return done === 0 ? 'Not started' : done >= 100 ? 'Finished' : `${done}% heard`;
};

// ---------------------------------------------------------------- adding books

const picker = h('input', { type: 'file', multiple: true, accept: '.epub,application/epub+zip', id: 'picker', className: 'hidden-input', onchange: () => {
  const files = [...(picker.files ?? [])];
  picker.value = ''; // So that choosing the same file again still counts.
  void add(files);
} });
const stage = h('p', { role: 'status' });
const bar = h('progress', { max: 1, 'aria-label': 'Adding the book' });

async function add(files: File[]): Promise<void> {
  if (busy || !files.length) return;
  notices = [];
  void navigator.storage?.persist?.().catch(() => false);
  for (const [i, file] of files.entries()) {
    busy = { name: file.name, count: files.length > 1 ? ` (${i + 1} of ${files.length})` : '', stage: '', fraction: 0 };
    render();
    try {
      const book = await importBook(file, books, (text, fraction) => {
        stage.textContent = `${text}${busy?.count}…`;
        bar.value = fraction;
      });
      books = [book, ...books.filter((b) => b.id !== book.id)];
      await loadTracks(book);
      await loadCover(book);
      notices.push({ bad: false, title: `Added “${book.title}”`, text: '' });
    } catch (error) {
      notices.push({ bad: true, title: `Could not add “${file.name}”`, text: reason(error) });
    }
  }
  busy = null;
  render();
}

async function loadCover(book: Book): Promise<void> {
  if (!book.coverSize || covers.has(book.id)) return;
  const blob = await coverOf(book.id).catch(() => undefined);
  if (blob) covers.set(book.id, URL.createObjectURL(blob));
}

function cover(book: Book): HTMLElement {
  const url = covers.get(book.id);
  if (url) return h('img', { className: 'cover', src: url, alt: '' });
  const blank = h('div', { className: 'cover blank', 'aria-hidden': 'true' }, h('span', {}, book.title.slice(0, 40)));
  // Its own colour, always the same for the same title.
  const hues = [4, 12, 20, 28, 36, 330, 344, 356];
  blank.style.setProperty('--hue', String(hues[[...book.title].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % hues.length]));
  return blank;
}

// ---------------------------------------------------------------- screens

const header = (title: string, ...rest: Child[]) => h('header', {}, h('h1', { tabIndex: -1 }, title), ...rest);

function shelfScreen(): Child[] {
  const fine = notices.filter((n) => !n.bad);
  return [
    h('header', { className: 'top' }, h('h1', { tabIndex: -1 }, 'Library'),
      ready && !busy && books.length > 0 && h('button', { className: 'round', 'aria-label': 'Add a book', onclick: () => picker.click() }, plusIcon())),
    ...notices.filter((n) => n.bad).map((n) => h('section', { className: 'notice', role: 'status' }, h('h2', {}, n.title), h('p', {}, n.text))),
    fine.length > 0 && h('p', { className: 'unseen', role: 'status' }, fine.length === 1 ? fine[0].title : `Added ${count(fine.length, 'book')}`),
    busy
      ? card(`Adding ${busy.name}`, stage, bar)
      : ready && !books.length && h('section', { className: 'welcome' },
          h('img', { src: 'icon-192.png', alt: '' }),
          h('button', { className: 'primary', onclick: () => picker.click() }, 'Add a book')),
    books.length > 0 && h('ul', { className: 'shelf' }, ...books.map((book) => h('li', {}, h('a', { className: 'book', href: `#book/${book.id}` },
      h('div', { className: 'stand' }, cover(book)),
      h('div', {},
        h('h2', {}, book.title),
        !!book.author && h('p', { className: 'quiet' }, book.author),
        h('span', { className: 'unseen' }, progressText(book)),
        progress(book) > 0 && h('progress', { max: 1, value: progress(book), 'aria-hidden': 'true' })))))),
    h('nav', { className: 'menu', 'aria-label': 'More' }, h('a', { href: 'studio.html' }, 'Voices'), h('a', { href: '#words' }, 'Pronunciations'), h('a', { href: '#storage' }, 'Storage')),
  ];
}

function bookScreen(book: Book): Child[] {
  const problem = h('p', { className: 'bad', role: 'alert' });
  const audio = bookAudio(book, (chapter) => player.forget(book, chapter));
  const play = h('button', { className: 'primary', onclick: () => listen(book) });
  const where = h('p', { className: 'quiet' });
  const reading = readingOf(book.id);
  const first = Math.max(0, book.chapters.findIndex((c) => c.include));
  const read = h('a', { className: 'button', href: `#book/${book.id}/${reading && book.chapters[reading.chapter] ? reading.chapter : first}` }, reading ? 'Continue reading' : 'Read');
  const heard = h('p', { className: 'quiet' });
  const statuses = book.chapters.map(() => h('small', { className: 'ready' }));
  const refresh = () => {
    audio.update();
    play.textContent = playLabel(book);
    where.textContent = placeText(book);
    where.hidden = !where.textContent;
    heard.textContent = progress(book) > 0 ? progressText(book) : listening(wordsIn(book));
    statuses.forEach((el, i) => {
      const status = chapterStatus(book, i) ?? '';
      if (el.textContent !== status) el.textContent = status;
    });
  };
  refresh();
  setLive(refresh);
  if (needsVoice(book)) void preparer.warm();
  const foreign = book.language && !['en', 'eng', 'und', 'mul'].includes(book.language);
  return [
    backLink('your library', '#'),
    h('div', { className: 'about' },
      cover(book),
      h('div', {}, h('h1', { tabIndex: -1 }, book.title), !!book.author && h('p', {}, book.author),
        heard), play, where, read),
    foreign && h('section', { className: 'notice' }, h('h2', {}, `This book may be in ${languageName(book.language)}`),
      h('p', {}, 'The voice only speaks English.')),
    audio.node,
    card('Chapters', problem,
      h('ul', { className: 'chapters' }, ...book.chapters.map((c, i) => {
        const tick = h('input', { type: 'checkbox', checked: c.include, 'aria-label': `Read ${c.title}`, onchange: async () => {
          c.include = tick.checked;
          refresh();
          try {
            await saveBook(book);
            problem.textContent = '';
          } catch (error) {
            problem.textContent = `That change was not saved: ${reason(error)}`;
          }
        } });
        return h('li', {}, h('label', { className: 'tick' }, tick), h('a', { href: `#book/${book.id}/${i}` },
          h('span', {}, c.title), h('small', {}, c.skip ? `${c.skip} · ${listening(c.words)}` : listening(c.words)), statuses[i]));
      }))),
    h('button', { className: 'danger', onclick: () => void remove(book) }, 'Delete book'),
  ];
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

async function remove(book: Book): Promise<void> {
  if (!confirm(`Delete “${book.title}” from this app? Your original file stays.`)) return;
  try {
    player.forget(book);
    if (preparer.work?.book.id === book.id) await preparer.stop();
    await removeBook(book.id);
    forgetTracks(book);
    books = books.filter((b) => b !== book);
    const url = covers.get(book.id);
    if (url) URL.revokeObjectURL(url);
    covers.delete(book.id);
    notices = [{ bad: false, title: `Deleted “${book.title}”`, text: '' }];
  } catch (error) {
    notices = [{ bad: true, title: `Could not delete “${book.title}”`, text: reason(error) }];
  }
  location.hash = '';
}

/** The height on the screen, just under the back button, that counts as where the reader is. */
const READING_LINE = 80;
let savePlaceNow: () => void = () => {};

/** Go to where reading stopped in this chapter, then follow along. */
function keepReadingPlace(book: Book, chapter: number, text: HTMLElement): void {
  const saved = readingOf(book.id);
  const target = saved?.chapter === chapter && (saved.block > 0 || saved.part > 0) ? text.children[saved.block] : undefined;
  if (target) {
    app.classList.remove('enter'); // Its movement would throw off the measuring.
    const { top, height } = target.getBoundingClientRect();
    scrollTo(0, scrollY + top + saved!.part * height - READING_LINE);
  }
  let from = scrollY;
  let timer = 0;
  savePlaceNow = () => {
    clearTimeout(timer);
    timer = 0;
    // Only the reader's own scrolling counts, not opening the page.
    if (!text.isConnected || Math.abs(scrollY - from) < 4) return;
    from = scrollY;
    const at = blockAt([...text.children].map((el) => el.getBoundingClientRect()), READING_LINE);
    if (at) saveReading(book.id, { chapter, ...at });
    else if (readingOf(book.id)?.chapter === chapter) saveReading(book.id, { chapter, block: 0, part: 0 });
  };
  text.addEventListener('reading', () => (timer ||= window.setTimeout(savePlaceNow, 400)));
}
addEventListener('scroll', () => app.querySelector('.reading')?.dispatchEvent(new Event('reading')), { passive: true });
addEventListener('pagehide', () => savePlaceNow());
document.addEventListener('visibilitychange', () => document.hidden && savePlaceNow());

function chapterScreen(book: Book, index: number): Child[] {
  const chapter = book.chapters[index];
  const text = h('div', { className: 'reading' }, h('p', { className: 'quiet' }, 'Opening…'));
  void openBook(book).then((epub) => epub.text(chapter)).then(
    (blocks) => {
      text.replaceChildren(...blocks.map((b) =>
        b.kind === 'break' ? h('p', { className: 'scene', 'aria-label': 'Scene break' }, '• • •') : h(b.kind === 'heading' ? 'h3' : 'p', {}, b.text)));
      if (text.isConnected) keepReadingPlace(book, index, text);
    },
    (error) => text.replaceChildren(h('p', { className: 'bad' }, reason(error))),
  );
  const audio = chapterAudio(book, index, () => listen(book, index), () => player.forget(book, index));
  setLive(audio.update);
  const step = (to: number, label: string) => !!book.chapters[to] && h('a', { href: `#book/${book.id}/${to}`, className: 'button', onclick: () => {
    savePlaceNow(); // First, so that it cannot overwrite the new place afterwards.
    // Someone reading this chapter is now reading that one.
    if (readingOf(book.id)?.chapter === index) saveReading(book.id, { chapter: to, block: 0, part: 0 });
  } }, label);
  return [
    backLink(book.title, `#book/${book.id}`),
    header(chapter.title, h('p', {}, listening(chapter.words))),
    audio.node,
    h('section', {}, text),
    h('div', { className: 'pair' }, step(index - 1, 'Previous') || h('span'), step(index + 1, 'Next')),
  ];
}

let shown: string | null = null;
const scrolls = new Map<string, number>();

const mini = miniPlayer();
document.body.append(mini.node);
/** Keeps the player's screen, the small bar and the lock screen up to date. */
let deck: () => void = () => {};
const refreshPlayer = () => {
  deck();
  mini.update(location.hash === '#play', () => cover(player.book!));
  describe(player.book ? covers.get(player.book.id) : undefined);
};
player.onchange = refreshPlayer;
preparer.onchange = ((before) => () => {
  before();
  mini.update(location.hash === '#play', () => cover(player.book!));
})(preparer.onchange);
preparer.ontrack = ((before) => (id, track) => {
  before(id, track);
  const book = books.find((b) => b.id === id);
  if (book) player.trackChanged(book, track);
})(preparer.ontrack);

function playScreen(book: Book): Child[] {
  const screen = playerScreen(book, cover(book));
  deck = screen.update;
  setLive(screen.update);
  const url = covers.get(book.id);
  const backdrop = h('div', { className: 'backdrop', 'aria-hidden': 'true' }, !!url && h('img', { src: url, alt: '' }));
  return [backdrop, ...screen.nodes];
}

const back = () => backLink('the last screen', '#', goBack);

function goBack(event: Event): void {
  if (shown === null || history.length < 2) return;
  event.preventDefault();
  history.back();
}

function render(): void {
  const hash = location.hash;
  savePlaceNow(); // Before the text is taken away.
  savePlaceNow = () => {};
  setLive(() => {});
  deck = () => {};
  const [, id, index] = /^#book\/([\w-]+)(?:\/(\d+))?$/.exec(hash) ?? [];
  const book = books.find((b) => b.id === id);
  const screen = hash === '#play' && player.book ? playScreen(player.book) : hash === '#words' ? [back(), ...wordsScreen()] : hash === '#storage' ? [back(), ...storageScreen(render)] : book && index && book.chapters[Number(index)] ? chapterScreen(book, Number(index)) : book ? bookScreen(book) : shelfScreen();
  document.documentElement.classList.toggle('now', hash === '#play' && !!player.book);
  app.replaceChildren(...screen.filter((x): x is Node | string => !!x));
  refreshPlayer();
  app.classList.toggle('enter', shown !== hash);
  if (shown === hash) return;
  // Tell VoiceOver about the new screen, and go back to where the last visit left off.
  if (shown !== null) app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  window.scrollTo(0, /\/\d+$/.test(hash) ? 0 : (scrolls.get(hash) ?? 0));
  shown = hash;
}

addEventListener('scroll', () => shown !== null && scrolls.set(shown, scrollY), { passive: true });
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#book/')) notices = [];
  render();
});
document.body.append(picker);
history.scrollRestoration = 'manual';

async function begin(): Promise<void> {
  render();
  try {
    books = await listBooks();
    const lost = placedBooks().filter((id) => !books.some((b) => b.id === id));
    if (lost.length) {
      notices = [{ bad: true, title: `iOS cleared ${lost.length === 1 ? 'a book' : `${lost.length} books`}`,
        text: 'This can happen when the phone runs short of space or the app is not opened for some weeks. Please add your books again.' }];
      lost.forEach(forgetPlace);
      lost.forEach(forgetReading);
    }
    await Promise.all(books.flatMap((book) => [loadCover(book), loadTracks(book)]));
  } catch (error) {
    notices = [{ bad: true, title: 'Your library could not be opened', text: reason(error) }];
  }
  ready = true;
  // Have the last book ready to carry on with, but silent until asked.
  const last = books.find((b) => b.id === latest());
  if (last?.place && last.chapters[last.place.chapter] && last.place.fraction < 1) player.open(last, last.place.chapter, last.place.seconds, false);
  render();
  void tidyFinished().catch(() => {});
  await setUpServiceWorker();
}

void begin();
