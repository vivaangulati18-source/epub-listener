import './style.css';
import {
  bookAudio, chapterAudio, chapterStatus, forgetTracks, loadTracks, loadedTrack, preparer, reason, setLive, wordsScreen,
} from './audio-ui';
import {
  type Book, coverOf, importBook, listBooks, minutesFor, openBook, progress, removeBook, saveBook, wordsIn,
} from './books/shelf';
import { blockNear, blockOf, sharesOf, timeOf } from './books/marks';
import { blockAt } from './books/reading';
import type { Block } from './epub/text';
import { forgetPlace, latest, oldReadingPlaces, placedBooks, savePlace } from './player/places';
import { fullLength } from './player/player';
import { describe, listen, miniPlayer, needsVoice, placeText, playLabel, player, playerScreen, spotOf } from './player/ui';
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
  const first = Math.max(0, book.chapters.findIndex((c) => c.include));
  const read = h('a', { className: 'button', href: '#' });
  const heard = h('p', { className: 'quiet' });
  const statuses = book.chapters.map(() => h('small', { className: 'ready' }));
  const refresh = () => {
    audio.update();
    play.textContent = playLabel(book);
    where.textContent = placeText(book);
    where.hidden = !where.textContent;
    const at = book.place && book.chapters[book.place.chapter] ? book.place.chapter : first;
    read.setAttribute('href', `#book/${book.id}/${at}`);
    const label = where.textContent ? 'Continue reading' : 'Read';
    if (read.textContent !== label) read.textContent = label;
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
/** How far down the screen the paragraph being read is taken to be. */
const READING_LINE = 80;
let savePlaceNow: () => void = () => {};
/** Moves the text along with the voice. */
let follow: () => void = () => {};

const lengthsOf = (blocks: Block[]): number[] => blocks.map((b) => (b.kind === 'break' ? 0 : b.text.length));

/** Reading by eye moves the one place each book has, and the voice will start from there. */
function readTo(book: Book, chapter: number, { block, part }: { block: number; part: number }, shares: number[]): void {
  const track = loadedTrack(book, chapter);
  const share = shares[block] ?? 0;
  const seconds = timeOf(track, block) ?? share * fullLength(book, chapter, track);
  const fraction = Math.min(0.999, share + part * ((shares[block + 1] ?? 1) - share));
  book.place = { chapter, seconds, fraction, block, part, eye: true };
  savePlace(book.id, book.place);
  if (player.book === book) player.moveTo(chapter, seconds, block);
}

/** Go to the place in this chapter's text, then keep it: by the voice while it is playing, and by scrolling when not. */
function keepPlace(book: Book, chapter: number, text: HTMLElement, blocks: Block[]): void {
  const shares = sharesOf(lengthsOf(blocks));
  const voiced = () => player.playing && player.book === book;
  const here = () => voiced() && player.chapter === chapter;
  const spoken = () => blockOf(player.track, player.seconds);
  const nearly = (fraction: number) => blockNear(shares, fraction);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let from = scrollY;
  let timer = 0;
  let following = true;
  /** Until then, the page is being moved by the app and not by hand. */
  let own = 0;
  const opened = performance.now();
  let marked: Element | undefined;
  let last = -1;

  const pointOf = (at: { block: number; part: number }) => {
    const { top, height } = text.children[Math.min(at.block, text.children.length - 1)].getBoundingClientRect();
    return top + at.part * height;
  };
  const go = (by: number, smooth: boolean) => {
    own = performance.now() + (smooth ? 1200 : 150);
    scrollTo({ top: scrollY + by, behavior: smooth && !calm.matches ? 'smooth' : 'instant' });
    from = scrollY;
  };

  const { place } = book;
  if (text.children.length && place?.chapter === chapter && !here()) {
    const at = place.block !== undefined ? { block: place.block, part: place.part ?? 0 } : blockOf(loadedTrack(book, chapter), place.seconds) ?? nearly(place.fraction);
    if (at.block > 0 || at.part > 0) {
      app.classList.remove('enter'); // Its movement would throw off the measuring.
      go(pointOf(at) - READING_LINE, false);
    }
  }

  const resume = h('button', { className: 'follow', hidden: true, onclick: () => {
    following = true;
    last = -1;
    follow();
  } }, 'Follow the voice');
  app.append(resume); // Not inside the card, whose glass would hold it in place.

  follow = () => {
    if (!text.isConnected || !text.children.length) return;
    if (last >= 0 && following && voiced() && !here()) {
      if (!document.hidden) location.replace(`#book/${book.id}/${player.chapter}`); // On to the next chapter with the voice.
      return;
    }
    const known = here() && !player.waiting ? spoken() : undefined;
    const mark = known && text.children[known.block];
    if (mark !== marked) {
      marked?.classList.remove('spoken');
      mark?.classList.add('spoken');
      marked = mark;
    }
    text.classList.toggle('voiced', !!mark);
    resume.hidden = !here() || following;
    if (!here()) {
      following = true; // Play starts it again.
      last = -1;
      return;
    }
    if (!following || player.waiting || document.hidden) return;
    const at = known ?? nearly(player.seconds / Math.max(1, player.length));
    const point = pointOf(at);
    if (at.block !== last || point > innerHeight * 0.65) {
      const first = last < 0;
      last = at.block;
      if (first) app.classList.remove('enter');
      const by = pointOf(at) - innerHeight * 0.25;
      if (Math.abs(by) > 4) go(by, !first);
    }
  };

  savePlaceNow = () => {
    clearTimeout(timer);
    timer = 0;
    // Only the reader's own scrolling counts, not opening the page or following the voice.
    if (!text.isConnected || voiced() || Math.abs(scrollY - from) < 4) return;
    from = scrollY;
    const at = blockAt([...text.children].map((el) => el.getBoundingClientRect()), READING_LINE);
    if (at) readTo(book, chapter, at, shares);
    else if (book.place?.chapter === chapter) readTo(book, chapter, { block: 0, part: 0 }, shares);
  };
  text.addEventListener('reading', () => {
    if (performance.now() < own) {
      from = scrollY;
    } else if (voiced()) {
      const moved = Math.abs(scrollY - from) >= 4;
      from = scrollY;
      if (moved && here() && following && performance.now() > opened + 300) {
        following = false;
        follow();
      }
    } else timer ||= window.setTimeout(savePlaceNow, 400);
  });
  // A finger on the page takes over at once, even while the app is moving it.
  for (const type of ['touchmove', 'wheel']) text.addEventListener(type, () => {
    own = 0;
  }, { passive: true });
  follow();
}
addEventListener('scroll', () => app.querySelector('.reading')?.dispatchEvent(new Event('reading')), { passive: true });
addEventListener('pagehide', () => savePlaceNow());
addEventListener('click', (event) => (event.target as Element).closest?.('a') && savePlaceNow(), { capture: true });
document.addEventListener('visibilitychange', () => document.hidden && savePlaceNow());

function chapterScreen(book: Book, index: number): Child[] {
  const chapter = book.chapters[index];
  const text = h('div', { className: 'reading' }, h('p', { className: 'quiet' }, 'Opening…'));
  void openBook(book).then((epub) => epub.text(chapter)).then(
    (blocks) => {
      text.replaceChildren(...blocks.map((b) =>
        b.kind === 'break' ? h('p', { className: 'scene', 'aria-label': 'Scene break' }, '• • •') : h(b.kind === 'heading' ? 'h3' : 'p', {}, b.text)));
      if (text.isConnected) keepPlace(book, index, text, blocks);
    },
    (error) => text.replaceChildren(h('p', { className: 'bad' }, reason(error))),
  );
  const audio = chapterAudio(book, index, () => listen(book, index), () => player.forget(book, index));
  setLive(audio.update);
  const step = (to: number, label: string) => !!book.chapters[to] && h('a', { href: `#book/${book.id}/${to}`, className: 'button', onclick: () => {
    savePlaceNow(); // First, so that it cannot overwrite the new place afterwards.
    // Someone reading this chapter is now reading that one.
    if (book.place?.chapter === index && !(player.playing && player.book === book)) readTo(book, to, { block: 0, part: 0 }, [0]);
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
  follow();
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
  // Before the text is taken away. A link to “#” has already made the browser jump to the top, so that is no use.
  if (hash) savePlaceNow();
  savePlaceNow = () => {};
  follow = () => {};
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
    }
    await Promise.all(books.flatMap((book) => [loadCover(book), loadTracks(book)]));
  } catch (error) {
    notices = [{ bad: true, title: 'Your library could not be opened', text: reason(error) }];
  }
  for (const [id, { chapter, ...at }] of oldReadingPlaces()) {
    const book = books.find((b) => b.id === id);
    if (!book?.chapters[chapter]) continue;
    try {
      readTo(book, chapter, at, sharesOf(lengthsOf(await (await openBook(book)).text(book.chapters[chapter]))));
    } catch { /* The book will explain what is wrong when it is opened. */ }
  }
  ready = true;
  // Have the last book ready to carry on with, but silent until asked.
  const last = books.find((b) => b.id === latest());
  if (last?.place && last.chapters[last.place.chapter] && last.place.fraction < 1) player.open(last, last.place.chapter, last.place.seconds, false, spotOf(last.place));
  render();
  void tidyFinished().catch(() => {});
  await setUpServiceWorker();
}

void begin();
