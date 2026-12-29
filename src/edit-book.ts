/** The window for changing a book's title and cover. */
import { reason } from './audio-ui';
import { type Book, editBook, originalCover, shrink, titleInFile } from './books/shelf';
import { h } from './ui/dom';
import { closeIcon } from './ui/icons';

export function editWindow(book: Book, coverUrl: string | undefined, saved: () => Promise<void>): void {
  /** Nothing until the cover is changed. */
  let cover: { picture: Blob | null; own: boolean } | undefined;
  let url = '';
  let busy = false;

  const preview = h('div', { className: 'edit-cover' });
  const show = (src: string | undefined) => preview.replaceChildren(src ? h('img', { className: 'cover', src, alt: 'Cover' }) : h('p', { className: 'quiet' }, 'No cover'));
  const problem = h('p', { className: 'bad', role: 'alert' });
  const change = async (work: () => Promise<Blob | null>, own: boolean, sorry: string) => {
    problem.textContent = '';
    try {
      const picture = await work();
      cover = { picture, own };
      if (url) URL.revokeObjectURL(url);
      url = picture ? URL.createObjectURL(picture) : '';
      show(url);
      original.hidden = !own;
    } catch (error) {
      problem.textContent = `${sorry} ${error instanceof DOMException ? '' : reason(error)}`.trim();
    }
  };

  const picker = h('input', { type: 'file', accept: 'image/*', className: 'hidden-input', id: 'cover-picker', onchange: () => {
    const file = picker.files?.[0];
    picker.value = ''; // So that choosing the same picture again still counts.
    if (file) void change(() => shrink(file), true, 'That picture could not be opened. Try another one.');
  } });
  const original = h('button', { type: 'button', hidden: !book.ownCover, onclick: () => void change(() => originalCover(book), false, 'The original cover could not be read.') }, 'Use original');
  const title = h('input', { type: 'text', id: 'edit-title', maxLength: 200, autocomplete: 'off', enterKeyHint: 'done', value: book.title, placeholder: titleInFile(book) });
  const save = h('button', { type: 'submit', className: 'primary' }, 'Save');
  save.setAttribute('form', 'edit-book'); // It is outside the form, so that it stays in reach.

  const form = h('form', { id: 'edit-book', className: 'sheet-body', onsubmit: async (event: Event) => {
    event.preventDefault();
    if (busy) return;
    busy = save.disabled = true;
    problem.textContent = '';
    try {
      await editBook(book, title.value, cover);
      await saved();
      sheet.close();
    } catch (error) {
      problem.textContent = `Your changes were not saved: ${reason(error)}`;
    }
    busy = save.disabled = false;
  } },
  h('h2', { id: 'edit-heading', tabIndex: -1, autofocus: true }, 'Edit book'),
  preview,
  h('div', { className: 'edit-buttons' }, h('button', { type: 'button', onclick: () => picker.click() }, 'Choose image'), original),
  picker,
  h('label', { className: 'field' }, 'Title', title),
  h('p', { className: 'quiet' }, 'Leave the title empty to go back to the original.'),
  problem);
  const sheet = h('dialog', { className: 'sheet', 'aria-labelledby': 'edit-heading' },
    h('button', { className: 'round close', 'aria-label': 'Close', onclick: () => sheet.close() }, closeIcon()),
    form, h('div', { className: 'sheet-foot' }, save));

  const leave = () => sheet.close();
  addEventListener('hashchange', leave); // Going back closes it too.
  sheet.addEventListener('click', (event) => event.target === sheet && sheet.close());
  sheet.addEventListener('close', () => {
    removeEventListener('hashchange', leave);
    if (url) URL.revokeObjectURL(url);
    sheet.remove();
  });
  show(coverUrl);
  document.body.append(sheet);
  sheet.showModal();
}
