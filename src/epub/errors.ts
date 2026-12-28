/** A problem with a book, worded for the person who picked the file. */
export class BookError extends Error {}

export const damaged = (detail: string): BookError =>
  new BookError(`This file is damaged or incomplete (${detail}). Try downloading the book again.`);
