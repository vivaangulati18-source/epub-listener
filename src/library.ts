import '@fontsource/opendyslexic/latin-400.css';
import './style.css';
import {
  bookAudio, chapterAudio, chapterStatus, forgetTracks, loadTracks, loadedTrack, preparer, reason, setLive, setSeen, wordsScreen,
} from './audio-ui';
import {
  type Book, coverOf, importBook, listBooks, minutesFor, openBook, progress, removeBook, saveBook, wordsIn,
} from './books/shelf';
import { blockNear, blockOf, sharesOf, timeOf } from './books/marks';
import type { Block } from './epub/text';
import { forgetPlace, latest, oldReadingPlaces, placedBooks, recent, savePlace } from './player/places';
import { editWindow } from './edit-book';
import { fullLength } from './player/player';
import { describe, listen, miniPlayer, needsVoice, placeText, playLabel, player, playerScreen, spotOf } from './player/ui';
import { SCROLLS, applyPreferences, preferences } from './preferences';
import { listeningScreen, readingScreen } from './preferences-ui';
import { hushStudio, leaveStudio, sampleSounding, studioScreen } from './studio';
import { setShelf, storageScreen, tidyFinished } from './storage-ui';
import { setUpServiceWorker } from './ui/service-worker';
import { type Child, card, h } from './ui/dom';
import { autoScroller } from './ui/auto-scroll';
import { backLink, booksIcon, pencilIcon, playIcon, plusIcon, textIcon } from './ui/icons';
import { closeScreen, fromBar, openScreen } from './ui/motion';
import { type Pager, pager } from './ui/pager';
import { restScreen } from './ui/rest';
import { type ReadingView, type Spot, scrollView } from './ui/reading-view';
import { tabBar } from './ui/tabs';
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
  return done === 0 ? 'New' : done >= 100 ? 'Finished' : `${done}%`;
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

/** Show a book's new title and cover everywhere. */
async function recover(book: Book): Promise<void> {
  const old = covers.get(book.id);
  covers.delete(book.id);
  await loadCover(book);
  render();
  if (old) URL.revokeObjectURL(old); // Not before nothing shows it any more.
}

function cover(book: Book): HTMLElement {
  const url = covers.get(book.id);
  if (url) return h('img', { className: 'cover', src: url, alt: '' });
  const blank = h('div', { className: 'cover blank', 'aria-hidden': 'true' }, h('span', {}, book.title.slice(0, 40)));
  // Its own colour, always the same for the same title.
  const hues = [170, 185, 195, 205, 215, 225, 235, 250];
  blank.style.setProperty('--hue', String(hues[[...book.title].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 7) % hues.length]));
  return blank;
}

// ---------------------------------------------------------------- screens

const header = (title: string, ...rest: Child[]) => h('header', {}, h('h1', { tabIndex: -1 }, title), ...rest);

/** What Home and Library say about books being added, or about something that went wrong. */
function news(): Child[] {
  const fine = notices.filter((n) => !n.bad);
  return [
    ...notices.filter((n) => n.bad).map((n) => h('section', { className: 'notice', role: 'status' }, h('h2', {}, n.title), h('p', {}, n.text))),
    fine.length > 0 && h('p', { className: 'unseen', role: 'status' }, fine.length === 1 ? fine[0].title : `Added ${count(fine.length, 'book')}`),
    busy
      ? card(`Adding ${busy.name}`, stage, bar)
      : ready && !books.length && h('section', { className: 'welcome' },
          booksIcon(), h('p', { className: 'quiet' }, 'Your EPUB books will appear here.'),
          h('button', { className: 'primary', onclick: () => picker.click() }, 'Add a book')),
  ];
}

const fresh = (book: Book): boolean => !placeText(book) && progress(book) === 0;
const state = (book: Book): HTMLElement => (fresh(book)
  ? h('span', { className: 'new' }, 'New')
  : h('span', { className: 'quiet' }, progress(book) >= 0.995 ? 'Finished' : `${Math.round(progress(book) * 100)}%`));

const bookLink = (book: Book): HTMLElement => h('a', { className: 'book', href: `#book/${book.id}` },
  h('div', { className: 'stand' }, cover(book)),
  h('div', { className: 'about-book' }, h('h3', {}, book.title), state(book)));

function homeScreen(): Child[] {
  const order = recent();
  const begun = order.flatMap((id) => books.filter((b) => b.id === id && !fresh(b) && progress(b) < 0.995));
  const current = begun[0] ?? books.find(fresh) ?? books[0];
  const others = books.filter((b) => b !== current);
  const strip = (title: string, list: Book[]) => list.length > 0 && h('div', { className: 'group' }, h('h2', {}, title),
    h('ul', { className: 'reel' }, ...list.map((b) => h('li', {}, bookLink(b)))));
  const label = h('span', {});
  live = () => {
    if (current && label.textContent !== playLabel(current)) label.textContent = playLabel(current);
  };
  live();
  return [
    header('Home'),
    ...news(),
    !!current && h('section', { className: 'current', 'aria-label': begun.length ? 'Current book' : 'Next book' },
      h('a', { href: `#book/${current.id}` }, cover(current), h('div', {},
        h('h2', {}, current.title), !!current.author && h('p', { className: 'quiet' }, current.author), state(current),
        progress(current) > 0 && h('progress', { max: 1, value: progress(current), 'aria-hidden': 'true' }))),
      h('button', { className: 'primary', onclick: () => listen(current) }, playIcon(), label)),
    strip('Previous', begun.filter((b) => b !== current)),
    strip('New', others.filter(fresh)),
  ];
}

function shelfScreen(): Child[] {
  return [
    h('header', { className: 'top' }, h('h1', { tabIndex: -1 }, 'Library'),
      ready && !busy && books.length > 0 && h('button', { className: 'round', 'aria-label': 'Add a book', onclick: () => picker.click() }, plusIcon())),
    ...news(),
    books.length > 0 && h('ul', { className: 'shelf' }, ...books.map((book) => h('li', {}, bookLink(book)))),
  ];
}

const settingsScreen = (): Child[] => [
  header('Settings'),
  h('nav', { className: 'menu', 'aria-label': 'Settings' }, h('a', { href: '#reading' }, 'Reading'), h('a', { href: '#listening' }, 'Listening'), h('a', { href: '#words' }, 'Pronunciations'), h('a', { href: '#storage' }, 'Storage')),
];

function bookScreen(book: Book): Child[] {
  const problem = h('p', { className: 'bad', role: 'alert' });
  const audio = bookAudio(book, (chapter) => player.forget(book, chapter));
  const playText = h('span', {});
  const play = h('button', { className: 'primary', onclick: () => listen(book) }, playIcon(), playText);
  const where = h('p', { className: 'quiet' });
  const first = Math.max(0, book.chapters.findIndex((c) => c.include));
  const read = h('a', { className: 'button', href: '#' }, 'Read');
  const done = h('dd', {});
  const fact = (name: string, value: HTMLElement) => h('div', {}, h('dt', {}, name), value);
  const statuses = book.chapters.map(() => h('small', { className: 'ready' }));
  const refresh = () => {
    audio.update();
    where.textContent = placeText(book);
    const playing = player.book === book && player.playing;
    playText.textContent = playing ? 'Playing' : 'Listen';
    play.setAttribute('aria-label', playing ? 'Playing. Open the player' : where.textContent ? 'Continue listening' : 'Listen');
    where.hidden = !where.textContent;
    const at = book.place && book.chapters[book.place.chapter] ? book.place.chapter : first;
    read.setAttribute('href', `#book/${book.id}/${at}`);
    read.setAttribute('aria-label', where.textContent ? 'Continue reading' : 'Read');
    done.textContent = progressText(book);
    statuses.forEach((el, i) => {
      const status = chapterStatus(book, i) ?? '';
      if (el.textContent !== status) el.textContent = status;
    });
  };
  refresh();
  setLive(refresh);
  if (needsVoice(book) && !book.place?.eye) void preparer.warm(); // Not for someone who is reading it by eye: loading the voice is hard work.
  const foreign = book.language && !['en', 'eng', 'und', 'mul'].includes(book.language);
  return [
    h('div', { className: 'bar' }, backLink('your library', '#library'),
      h('button', { className: 'round', 'aria-label': 'Edit title and cover', onclick: () => editWindow(book, covers.get(book.id), () => recover(book)) }, pencilIcon())),
    h('div', { className: 'about' },
      cover(book),
      h('div', {}, h('h1', { tabIndex: -1 }, book.title), !!book.author && h('p', {}, book.author), where),
      h('div', { className: 'pair' }, play, read),
      h('dl', { className: 'facts' }, fact('Length', h('dd', {}, listening(wordsIn(book)).replace(/^about /, ''))),
        fact('Chapters', h('dd', {}, String(book.chapters.filter((c) => c.include).length))), fact('Progress', done))),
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
  location.hash = '#library';
}

let savePlaceNow: () => void = () => {};
/** Moves the text along with the voice. */
let follow: () => void = () => {};

const lengthsOf = (blocks: Block[]): number[] => blocks.map((b) => (b.kind === 'break' ? 0 : b.text.length));

/** Reading by eye moves the one place each book has, and the voice will start from there. */
function readTo(book: Book, chapter: number, { block, part }: Spot, shares: number[]): void {
  const track = loadedTrack(book, chapter);
  const share = shares[block] ?? 0;
  const seconds = timeOf(track, block) ?? share * fullLength(book, chapter, track);
  const fraction = Math.min(0.999, share + part * ((shares[block + 1] ?? 1) - share));
  book.place = { chapter, seconds, fraction, block, part, eye: true };
  savePlace(book.id, book.place);
  if (player.book === book) player.moveTo(chapter, seconds, block);
}

/** Set when a page is turned back into the chapter before, which then opens at its end. */
let fromBehind = false;

/** Go to the place in this chapter's text, then keep it: by the voice while it is playing, and by hand when not. */
function keepPlace(book: Book, chapter: number, text: HTMLElement, blocks: Block[], view: ReadingView, paged?: Pager, atEnd = false): void {
  const shares = sharesOf(lengthsOf(blocks));
  const voiced = () => player.playing && player.book === book;
  const here = () => voiced() && player.chapter === chapter;
  const spoken = () => blockOf(player.track, player.seconds);
  const nearly = (fraction: number) => blockNear(shares, fraction);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let from = view.position();
  let timer = 0;
  /** Without following, the page still opens where the voice is. */
  let following = preferences().follow || here();
  /** Until then, the page is being moved by the app and not by hand. */
  let own = 0;
  const opened = performance.now();
  let marked: Element | undefined;
  let last = -1;

  const go = (by: number, smooth: boolean) => {
    own = performance.now() + (smooth ? 1200 : 150);
    view.move(by, smooth && !calm.matches);
    from = view.position();
  };
  if (paged) {
    paged.begin();
    paged.onshift = () => {
      own = Math.max(own, performance.now() + 150);
      from = view.position();
    };
  }

  const { place } = book;
  if (atEnd && paged && text.children.length) {
    go(paged.toEnd(), false);
    if (!voiced()) readTo(book, chapter, view.reading()!, shares);
  } else if (text.children.length && place?.chapter === chapter && !here()) {
    const at = place.block !== undefined ? { block: place.block, part: place.part ?? 0 } : blockOf(loadedTrack(book, chapter), place.seconds) ?? nearly(place.fraction);
    if (at.block > 0 || at.part > 0) {
      app.classList.remove('enter'); // Its movement would throw off the measuring.
      go(view.toOpen(at), false);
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
    resume.hidden = !here() || following || !preferences().follow;
    if (!here()) {
      following = preferences().follow; // Play starts it again.
      last = -1;
      return;
    }
    if (!following || player.waiting || document.hidden) return;
    const at = known ?? nearly(player.seconds / Math.max(1, player.length));
    const first = last < 0;
    if (first) app.classList.remove('enter');
    const by = view.toFollow(at, at.block !== last);
    last = at.block;
    if (Math.abs(by) > 4) go(by, !first);
    following = preferences().follow;
  };

  savePlaceNow = () => {
    clearTimeout(timer);
    timer = 0;
    // Only the reader's own scrolling counts, not opening the page or following the voice.
    if (!text.isConnected || voiced() || Math.abs(view.position() - from) < 4) return;
    from = view.position();
    const at = view.reading();
    if (at) readTo(book, chapter, at, shares);
    else if (book.place?.chapter === chapter) readTo(book, chapter, { block: 0, part: 0 }, shares);
  };
  text.addEventListener('reading', () => {
    if (performance.now() < own) {
      from = view.position();
    } else if (voiced()) {
      const moved = Math.abs(view.position() - from) >= 4;
      from = view.position();
      if (moved && here() && following && performance.now() > opened + 300) {
        following = false;
        follow();
      }
    } else timer ||= window.setTimeout(savePlaceNow, 400);
  });
  // A finger on the page takes over at once, even while the app is moving it.
  for (const type of ['touchmove', 'wheel']) (paged?.node ?? text).addEventListener(type, () => {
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
  const atEnd = fromBehind;
  fromBehind = false;
  const audio = chapterAudio(book, index, () => listen(book, index), () => player.forget(book, index));
  const text = h('div', { className: 'reading' }, h('p', { className: 'quiet' }, 'Opening…'));
  const leaveFor = (to: number) => {
    savePlaceNow(); // First, so that it cannot overwrite the new place afterwards.
    // Someone reading this chapter is now reading that one.
    if (book.place?.chapter === index && !(player.playing && player.book === book)) readTo(book, to, { block: 0, part: 0 }, [0]);
  };
  const step = (to: number, label: string) => !!book.chapters[to] && h('a', { href: `#book/${book.id}/${to}`, className: 'button', onclick: () => leaveFor(to) }, label);
  const steps = h('div', { className: 'pair' }, step(index - 1, 'Previous') || h('span'), step(index + 1, 'Next'));
  const title = header(chapter.title);
  const paged = preferences().view === 'pages' ? pager({
    title, text,
    end: h('div', { className: 'after' }, h('p', { className: 'quiet center' }, book.chapters[index + 1] ? 'End of chapter' : 'End of the book'), steps, audio.node),
    beyond: (direction) => {
      const to = index + direction;
      if (!book.chapters[to]) return;
      leaveFor(to);
      fromBehind = direction < 0;
      location.replace(`#book/${book.id}/${to}`); // So that going back leaves the book, and not page by page.
    },
    onmiddle: () => document.documentElement.classList.toggle('bare'),
  }) : undefined;
  void openBook(book).then((epub) => epub.text(chapter)).then(
    (blocks) => {
      const plain = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
      text.replaceChildren(...blocks.map((b) =>
        b.kind === 'break' ? h('p', { className: 'scene', 'aria-label': 'Scene break' }, '• • •') : h(b.kind === 'heading' ? 'h3' : 'p', {}, b.text)));
      // The title is at the top of the screen already. The place is counted in paragraphs, so it stays, unseen.
      if (blocks[0]?.kind === 'heading' && plain(blocks[0].text) === plain(chapter.title)) text.children[0].classList.add('unseen');
      if (text.isConnected) keepPlace(book, index, text, blocks, paged ?? scrollView(text), paged, atEnd);
    },
    (error) => text.replaceChildren(h('p', { className: 'bad' }, reason(error))),
  );
  // Starts the voice without leaving the text. The bar at the bottom takes over from there.
  const play = h('button', { className: 'round', 'aria-label': 'Listen to this chapter', onclick: () => {
    if (mini.node.hidden) mini.node.classList.add('rising');
    listen(book, index, true);
  } }, playIcon());
  const { lines } = SCROLLS[preferences().scroll];
  const scroller = lines > 0 && !paged ? autoScroller(text, () => lines * parseFloat(getComputedStyle(text).lineHeight)) : null;
  const voiced = () => player.playing && player.book === book && player.chapter === index;
  live = () => {
    play.hidden = player.book === book && player.chapter === index;
    if (!scroller) return;
    scroller.node.hidden = voiced(); // The voice moves the page itself.
    if (voiced()) scroller.stop();
  };
  live();
  setLive(audio.update);
  return [
    h('div', { className: 'bar' }, backLink(book.title, `#book/${book.id}`), h('div', { className: 'tools' },
      h('a', { className: 'round', href: '#reading', 'aria-label': 'Reading settings' }, textIcon()), scroller?.node, play)),
    ...(paged ? [paged.node, paged.folio] : [title, h('div', { className: 'page' }, text), steps, audio.node]),
  ];
}

/** Keeps the play button of Home, or of a chapter's text, up to date. */
let live: () => void = () => {};
let shown: string | null = null;
/** The screen being shown. The address changes a moment before it does. */
let drawn = location.hash;
const scrolls = new Map<string, number>();

const mini = miniPlayer();
const tabs = tabBar();
document.body.append(mini.node, tabs.node);
for (const type of ['animationend', 'animationcancel']) mini.node.addEventListener(type, (event) => event.target === mini.node && mini.node.classList.remove('rising'));
/** Home shows the current book already, and Voices is for trying voices out, so there it is only needed while the book plays. */
const drawMini = () => mini.update(drawn === '#play' || ['', '#studio'].includes(drawn) && !player.playing, () => cover(player.book!));
/** Keeps the player's screen, the small bar and the lock screen up to date. */
let deck: () => void = () => {};
const rest = restScreen({
  may: () => preferences().dim && !!preparer.work && !document.hidden && !document.documentElement.classList.contains('reader') && !document.querySelector('dialog[open]'),
  status: () => {
    const { work } = preparer;
    return work ? `${work.book.chapters[work.chapter].title} · ${Math.round(work.fraction * 100)}%` : '';
  },
  onwake: () => catchUp(),
});
const unseen = () => document.hidden || rest.resting();
setSeen(() => !unseen());
const refreshPlayer = () => {
  if (player.playing && sampleSounding()) hushStudio(); // Started again from the lock screen, for example.
  if (!unseen()) {
    deck();
    follow();
    live();
    drawMini();
  }
  describe(player.book ? covers.get(player.book.id) : undefined);
};
player.onchange = refreshPlayer;
let second = -1;
player.ontick = () => {
  if (unseen()) return;
  follow();
  if (second === (second = Math.floor(player.seconds))) return; // Everything else shows whole seconds.
  deck();
  drawMini();
};
const redrawWork = preparer.onchange;
preparer.onchange = () => {
  rest.update();
  if (unseen()) return;
  redrawWork();
  drawMini();
};
/** Nothing is drawn while the screen is locked or resting, so catch up afterwards. */
const catchUp = () => {
  if (unseen()) return;
  redrawWork();
  refreshPlayer();
};
document.addEventListener('visibilitychange', catchUp);
preparer.ontrack = ((before) => (id, track) => {
  before(id, track);
  const book = books.find((b) => b.id === id);
  if (book) player.trackChanged(book, track);
})(preparer.ontrack);

function playScreen(book: Book): Child[] {
  const screen = playerScreen(book, cover(book));
  deck = screen.update;
  setLive(screen.update);
  return screen.nodes;
}

const back = () => backLink('Settings', '#settings', goBack);

function goBack(event: Event): void {
  if (shown === null || history.length < 2) return;
  event.preventDefault();
  history.back();
}

function bookIn(hash: string): { book?: Book; index?: string } {
  const [, id, index] = /^#book\/([\w-]+)(?:\/(\d+))?$/.exec(hash) ?? [];
  return { book: books.find((b) => b.id === id), index };
}

/** Which screens lie on top of which: the player on a chapter, and a chapter on the rest. */
function depth(hash: string): number {
  if (hash === '#play') return player.book ? 2 : 0;
  const { book, index } = bookIn(hash);
  return book && index && book.chapters[Number(index)] ? 1 : 0;
}

/** The cover travels to the player and back. So does the play button, when the player comes from the small bar. */
function sharedWithPlayer(bar: boolean): Record<string, Element | null> {
  const from = drawn === '#play' ? app.querySelector('.deck') : bar ? mini.node : null;
  return { cover: from ? from.querySelector('.cover') : app.querySelector('.about > .cover, .current .cover'), play: bar && from ? from.querySelector('.play, .small-play') : null };
}

/** Show the screen that the address asks for, moving there when it lies above or below this one. */
function go(): void {
  const before = shown ?? '';
  const [from, to] = [depth(before), depth(location.hash)];
  const draw = () => {
    render();
    if (from !== to) app.classList.remove('enter'); // The whole screen moves already.
  };
  const player = Math.max(from, to) === 2;
  if (to > from) {
    const bar = fromBar();
    openScreen({ draw, shared: player ? () => sharedWithPlayer(bar) : undefined });
  } else if (to < from) {
    closeScreen({ draw, shared: player ? () => sharedWithPlayer(true) : undefined },
      () => (player ? mini.node : app.querySelector(`.chapters a[href="${before}"]`)?.closest('li') ?? null));
  } else draw();
}

function render(): void {
  const hash = location.hash;
  drawn = hash;
  // Before the text is taken away. A link to “#” has already made the browser jump to the top, so that is no use.
  if (hash) savePlaceNow();
  savePlaceNow = () => {};
  follow = () => {};
  live = () => {};
  setLive(() => {});
  deck = () => {};
  const { book, index } = bookIn(hash);
  const studio = hash === '#studio';
  if (!studio) leaveStudio();
  const screen = studio ? [studioScreen(() => player.playing && player.pause())] : hash === '#play' && player.book ? playScreen(player.book) : hash === '#words' ? [back(), ...wordsScreen()] : hash === '#storage' ? [back(), ...storageScreen(render)] : hash === '#reading' ? [back(), ...readingScreen(render)] : hash === '#listening' ? [back(), ...listeningScreen()] : book && index && book.chapters[Number(index)] ? chapterScreen(book, Number(index)) : book ? bookScreen(book) : hash === '#library' ? shelfScreen() : hash === '#settings' ? settingsScreen() : homeScreen();
  const reader = !!book && !!index && !!book.chapters[Number(index)];
  document.documentElement.classList.toggle('reader', reader);
  document.documentElement.classList.toggle('paged', reader && preferences().view === 'pages');
  if (!reader) document.documentElement.classList.remove('bare');
  tabs.show(reader || hash === '#play' && player.book ? null : hash === '#library' || book ? 'library' : studio ? 'voices' : /^#(settings|reading|listening|words|storage)$/.test(hash) ? 'settings' : 'home');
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
  go();
});
document.body.append(picker);
history.scrollRestoration = 'manual';

async function begin(): Promise<void> {
  applyPreferences();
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
