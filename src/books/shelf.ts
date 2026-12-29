/** The user's books, saved on this phone. */
import { Epub } from '../epub/book';
import type { Chapter } from '../epub/book';
import { BookError } from '../epub/errors';
import { store } from '../lib/store';
import { forgetPlace, placeOf } from '../player/places';
import type { Place } from '../player/player';

export interface ShelfChapter extends Chapter {
  /** Whether it will be read aloud. */
  include: boolean;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  language: string;
  addedAt: number;
  openedAt: number;
  /** Size of the EPUB file, in bytes. */
  size: number;
  coverSize: number;
  chapters: ShelfChapter[];
  /** The title in the file, once the user has given the book another one. */
  fileTitle?: string;
  /** The cover is one the user chose. */
  ownCover?: boolean;
  editedAt?: number;
  /** Where listening stopped. */
  place: Place | null;
}

/** Vincent read the phase 1 passage of 325 words in 106 seconds. */
const WORDS_PER_MINUTE = 180;

export const wordsIn = (book: Book): number => book.chapters.reduce((sum, c) => sum + (c.include ? c.words : 0), 0);
export const minutesFor = (words: number, pace = 1): number => words / WORDS_PER_MINUTE / pace;

/** How much of the included text has been heard, from 0 to 1. */
export function progress(book: Book): number {
  const total = wordsIn(book);
  if (!book.place || !total) return 0;
  const { chapter, fraction } = book.place;
  const heard = book.chapters.reduce((sum, c, i) => sum + (c.include ? c.words * (i < chapter ? 1 : i === chapter ? fraction : 0) : 0), 0);
  return Math.min(1, heard / total);
}

export const bytesUsed = (book: Book): number => book.size + book.coverSize;

export async function listBooks(): Promise<Book[]> {
  const books = (await store.all<Book>('books')).map((book) => ({ ...book, place: placeOf(book.id) }));
  return books.sort((a, b) => Math.max(b.openedAt, b.addedAt) - Math.max(a.openedAt, a.addedAt));
}

export const titleInFile = (book: Book): string => book.fileTitle ?? book.title;

export const saveBook = (book: Book) => store.set('books', book.id, book);
export const coverOf = (id: string) => store.get<Blob>('files', `${id}/cover`);

/** Read a book from the user's file, then keep a copy. Nothing is saved unless all of it works. */
export async function importBook(
  file: Blob, existing: Book[], onProgress: (stage: string, fraction: number) => void = () => {},
): Promise<Book> {
  onProgress('Opening', 0);
  const epub = await Epub.open(file);
  const twin = existing.find((b) => b.size === file.size && titleInFile(b) === epub.title && b.author === epub.author);
  if (twin) {
    if (await openBook(twin).then(() => true, () => false)) throw new BookError(`“${twin.title}” is already in your library.`);
    // iOS cleared the file but not the rest. Put it back, and keep the place and the chosen chapters.
    await store.set('files', `${twin.id}/book`, file);
    await openBook(twin);
    return twin;
  }
  const chapters = await epub.chapters((f) => onProgress('Finding the chapters', f * 0.9));
  onProgress('Saving', 0.9);
  const cover = await epub.cover().then((c) => c && shrink(c)).catch(() => null);
  const book: Book = {
    id: crypto.randomUUID(), title: epub.title, author: epub.author, language: epub.language,
    addedAt: Date.now(), openedAt: 0, size: file.size, coverSize: cover?.size ?? 0,
    chapters: chapters.map((c) => ({ ...c, include: !c.skip })), place: null,
  };
  // A book made only of pages that are usually skipped still has to be playable.
  if (!book.chapters.some((c) => c.include)) book.chapters.forEach((c) => (c.include = true));
  try {
    await store.set('files', `${book.id}/book`, file);
    if (cover) await store.set('files', `${book.id}/cover`, cover);
    // Read it back: from now on this copy is all the app has.
    await openBook(book);
    await saveBook(book);
  } catch (error) {
    await removeBook(book.id).catch(() => {});
    throw error;
  }
  onProgress('Saving', 1);
  return book;
}

export async function openBook(book: Book): Promise<Epub> {
  const file = await store.get<Blob>('files', `${book.id}/book`);
  if (!file || file.size !== book.size) throw new BookError('The saved copy of this book is missing. iOS may have cleared it. Add the same file again, and your place will be kept.');
  return Epub.open(file);
}

/** Give a book another title, and another cover if there is one. An empty title brings back the one in the file. */
export async function editBook(book: Book, title: string, cover?: { picture: Blob | null; own: boolean }): Promise<void> {
  const original = titleInFile(book);
  const name = title.replace(/\s+/g, ' ').trim() || original;
  const edited: Book = { ...book, title: name, fileTitle: name === original ? undefined : original, editedAt: Date.now() };
  if (cover) {
    edited.coverSize = cover.picture?.size ?? 0;
    edited.ownCover = cover.own;
    if (cover.picture) await store.set('files', `${book.id}/cover`, cover.picture);
    else await store.delete('files', `${book.id}/cover`);
  }
  await saveBook(edited);
  Object.assign(book, edited, { place: book.place }); // The player and others hold on to this same object.
}

/** The cover that came with the book. */
export const originalCover = async (book: Book): Promise<Blob | null> => {
  const cover = await (await openBook(book)).cover();
  return cover && shrink(cover);
};

/** Take a book off the phone completely. */
export async function removeBook(id: string): Promise<void> {
  await store.delete('books', id);
  forgetPlace(id);
  await store.delete('files', IDBKeyRange.bound(`${id}/`, `${id}/\uffff`));
}

/** A cover small enough for the library. Redrawing it also leaves behind anything hidden in the file. */
export async function shrink(cover: Blob): Promise<Blob | null> {
  const picture = await createImageBitmap(cover);
  try {
    const scale = Math.min(1, 480 / picture.width, 720 / picture.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
  } finally {
    picture.close();
  }
}
