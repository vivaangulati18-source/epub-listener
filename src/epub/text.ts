/** Turns a page into the paragraphs worth reading aloud. */
import { typesOf } from './dom';

export interface Block {
  kind: 'heading' | 'text' | 'break';
  text: string;
}

const NEVER = new Set('script style template noscript svg math canvas audio video iframe object embed form button input select textarea head title link meta rt rp'.split(' '));
const BLOCKS = new Set('p div section article h1 h2 h3 h4 h5 h6 li ul ol blockquote pre table thead tbody tfoot tr caption dl dt dd figure figcaption header footer main aside nav address center body hgroup details summary'.split(' '));
const PAGE_CLASS = /(^|[\s_-])(l(ine)?-?num(ber)?s?|page-?num(ber)?s?|pageno|pgnum|page-?break|pb|pagenumber|folio)([\s_-]|$)/i;
const PAGE_TEXT = /^[^\p{L}\p{N}]*(p(g|age|\.)?\.?\s*)?(\d{1,5}|[ivxlcdm]{1,8})?[^\p{L}\p{N}]*$/iu;
const NOTE_MARK = /^[[({]?\s*(\d{1,3}|[*†‡§¶#]{1,4}|[a-z])\s*[\])}]?$/i;
const NOTE_LINK = /(foot|end)?note|(^|[#_-])(fn|en|ftn|noteref)[\w-]*\d/i;
const ORNAMENT = /^[^\p{L}\p{N}]+$/u;

const nameOf = (el: Element) => el.localName.toLowerCase();

/** Page numbers, footnote markers and footnotes, and things that are not text at all. */
function isDropped(el: Element): boolean {
  const name = nameOf(el);
  if (NEVER.has(name) || el.hasAttribute('hidden') || /display\s*:\s*none/i.test(el.getAttribute('style') ?? '')) return true;
  const types = typesOf(el);
  if (name === 'nav' && /page-list|landmarks/.test(types)) return true;
  if (/noteref|doc-backlink/.test(types)) return true;
  if (name === 'aside' && /foot-?note|end-?note|rearnote/.test(types)) return true;
  const className = el.getAttribute('class') ?? '';
  // Project Gutenberg's own header and license, which are not part of the book.
  if (/\bpg-boilerplate\b/.test(className)) return true;
  const text = (el.textContent ?? '').trim();
  if ((/pagebreak/.test(types) || PAGE_CLASS.test(className)) && PAGE_TEXT.test(text)) return true;
  if (name === 'sup' || name === 'a') {
    if (!NOTE_MARK.test(text)) return false;
    const link = name === 'a' ? el : (el.getElementsByTagNameNS('*', 'a')[0] ?? el.closest('a'));
    if (link?.hasAttribute('href')) {
      if (name === 'sup' || el.parentElement?.localName.toLowerCase() === 'sup' || el.getElementsByTagNameNS('*', 'sup').length) return true;
      return !/^[\da-z]+$/i.test(text) || NOTE_LINK.test(`${link.getAttribute('href')} ${link.getAttribute('class') ?? ''}`);
    }
    // An unlinked raised number is a note after a word or full stop, but a power after "x" or "m".
    return name === 'sup' && !/^[a-z]$/i.test(text) && /(\p{L}{3}|[.,;:!?'"’”)])\s*$/u.test(el.previousSibling?.textContent ?? '');
  }
  return false;
}

/** The place a table of contents points to, widened to the whole heading or paragraph it is in. */
export function landing(doc: Document, id: string): Element | null {
  const el = doc.getElementById(id) ?? [...doc.getElementsByTagName('a')].find((a) => a.getAttribute('name') === id) ?? null;
  return el && (el.closest('h1,h2,h3,h4,h5,h6') ?? el.closest('p,li') ?? el);
}

export const bodyOf = (doc: Document): Element => doc.getElementsByTagNameNS('*', 'body')[0] ?? doc.documentElement;

/** The text from `start` up to `end`; null means the page's own beginning or end. */
export function extract(root: Element, start: Element | null = null, end: Element | null = null): Block[] {
  const blocks: Block[] = [];
  const spacers = new Set<Block>();
  let active = !start;
  let done = false;
  let heading = false;
  let text = '';

  const flush = () => {
    const raw = text;
    text = '';
    if (!active) return;
    const clean = tidy(raw);
    if (!clean) {
      // An empty paragraph holding a space is often how a book marks a new scene.
      if (/\u00A0/.test(raw)) {
        const spacer: Block = { kind: 'break', text: '' };
        spacers.add(spacer);
        blocks.push(spacer);
      }
    } else if (ORNAMENT.test(clean) && !/^[?!…. "“”'‘’—–-]+$/.test(clean)) blocks.push({ kind: 'break', text: '' });
    else if (/^[-—–. ]+$/.test(clean)) blocks.push({ kind: 'break', text: '' });
    else blocks.push({ kind: heading ? 'heading' : 'text', text: clean });
  };

  const visit = (node: Node) => {
    if (done) return;
    if (node === end) {
      flush();
      done = true;
      return;
    }
    if (node === start) {
      text = '';
      active = true;
    }
    if (node.nodeType === 3 || node.nodeType === 4) {
      if (active) text += node.nodeValue;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    const name = nameOf(el);
    if (isDropped(el)) {
      // The marker itself may sit inside something that is not read, such as a page number.
      if (end && el.contains(end)) {
        flush();
        done = true;
      } else if (start && el.contains(start)) {
        text = '';
        active = true;
      }
      return;
    }
    if (name === 'br') {
      text += heading && /[\p{L}\p{N}]\s*$/u.test(text) ? '. ' : ' ';
    } else if (name === 'hr') {
      flush();
      if (active) blocks.push({ kind: 'break', text: '' });
    } else if (name === 'img') {
      // A decorated first letter is a picture; its description is the letter.
      const alt = (el.getAttribute('alt') ?? '').trim();
      if (active && /^["“‘']?\p{L}$/u.test(alt)) text += alt;
    } else if (BLOCKS.has(name)) {
      flush();
      const outer = heading;
      if (/(scene|section|space)-?break/i.test(el.getAttribute('class') ?? '') && active) blocks.push({ kind: 'break', text: '' });
      if (/^h[1-6]$/.test(name)) heading = true;
      el.childNodes.forEach(visit);
      flush();
      heading = outer;
    } else {
      el.childNodes.forEach(visit);
      if (name === 'td' || name === 'th') text += ' ';
    }
  };
  visit(root);
  flush();

  // Some books put a blank line after every paragraph; there it means nothing.
  const written = blocks.filter((b) => b.kind !== 'break').length;
  const kept = spacers.size > written * 0.5 ? blocks.filter((b) => !spacers.has(b)) : blocks;
  return kept.filter((b, i) => b.kind !== 'break' || (i > 0 && i < kept.length - 1 && kept[i - 1].kind === 'text' && kept.slice(i + 1).some((n) => n.kind !== 'break')));
}

function tidy(raw: string): string {
  return raw
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\[\s*(\d{1,3}|Illustration[^\]]*|Pg \d+)\s*\]/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/ ([,.;:!?])(?=\s|$)/g, '$1')
    .trim();
}

export const countWords = (blocks: Block[]): number =>
  blocks.reduce((sum, b) => sum + (b.text.match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu)?.length ?? 0), 0);
