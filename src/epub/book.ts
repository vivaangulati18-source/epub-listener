/** Opens an EPUB 2 or 3: who wrote it, what order it goes in, and where its chapters begin. */
import { all, first, parsePage, parseXml, textOf, typesOf } from './dom';
import { BookError, damaged } from './errors';
import { type Block, bodyOf, countWords, extract, landing } from './text';
import { Zip } from './zip';

/** Part of one page file: from one marked place to another, or its beginning and end. */
export interface Segment {
  path: string;
  from?: string;
  to?: string;
}

export interface Chapter {
  title: string;
  segments: Segment[];
  words: number;
  /** Why it is left out unless asked for: "Copyright page", for example. */
  skip?: string;
}

export interface TocEntry {
  title: string;
  path: string;
  id: string;
  depth: number;
}

interface Item {
  id: string;
  path: string;
  type: string;
  properties: string;
}

const PAGE_TYPES = /xhtml|text\/html|x-dtbook/;
const PICTURES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };

export class Epub {
  readonly title: string;
  readonly author: string;
  /** A code such as "en", or "" when the book does not say. */
  readonly language: string;
  readonly #items = new Map<string, Item>();
  readonly #dir: string;

  private constructor(private readonly zip: Zip, private readonly opf: Document, opfPath: string) {
    this.#dir = opfPath.slice(0, opfPath.lastIndexOf('/') + 1);
    for (const el of all(opf, 'item')) {
      const path = resolve(this.#dir, el.getAttribute('href') ?? '').path;
      const id = el.getAttribute('id') ?? '';
      if (path && id) this.#items.set(id, { id, path, type: (el.getAttribute('media-type') ?? '').toLowerCase(), properties: el.getAttribute('properties') ?? '' });
    }
    this.title = textOf(first(opf, 'title')) || 'Untitled book';
    this.author = authors(opf);
    this.language = textOf(first(opf, 'language')).toLowerCase().split(/[-_]/)[0];
  }

  static async open(file: Blob): Promise<Epub> {
    const zip = await Zip.open(file);
    await refuseProtected(zip);
    if (!zip.find('META-INF/container.xml')) throw new BookError('This is not an EPUB book, or parts of it are missing.');
    const container = parseXml(await zip.text('META-INF/container.xml'));
    const opfPath = container && first(container, 'rootfile')?.getAttribute('full-path');
    if (!opfPath) throw damaged('it does not say where the book begins');
    const opf = parseXml(await zip.text(decode(opfPath)));
    if (!opf) throw damaged('its list of contents is unreadable');
    return new Epub(zip, opf, decode(opfPath));
  }

  /** The pages in reading order. */
  #spine(): { path: string; extra: boolean }[] {
    return all(this.opf, 'itemref').flatMap((ref) => {
      const item = this.#items.get(ref.getAttribute('idref') ?? '');
      if (!item || !PAGE_TYPES.test(item.type) || !this.zip.find(item.path)) return [];
      return [{ path: item.path, extra: ref.getAttribute('linear') === 'no' }];
    });
  }

  async page(path: string): Promise<Document> {
    return parsePage(await this.zip.text(path));
  }

  /** Read one chapter's text, one page at a time. */
  async text(chapter: Chapter): Promise<Block[]> {
    const blocks: Block[] = [];
    for (const { path, from, to } of chapter.segments) {
      const doc = await this.page(path);
      blocks.push(...extract(bodyOf(doc), from ? landing(doc, from) : null, to ? landing(doc, to) : null));
    }
    return blocks;
  }

  /** The cover picture, if there is one in a format that is safe to show. */
  async cover(): Promise<Blob | null> {
    const items = [...this.#items.values()];
    const meta = all(this.opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
    const candidates = [
      items.find((i) => /(^|\s)cover-image(\s|$)/.test(i.properties))?.path,
      meta && (this.#items.get(meta)?.path ?? resolve(this.#dir, meta).path),
      await this.#coverPagePicture(),
      items.find((i) => i.type.startsWith('image/') && /cover/i.test(i.id + i.path))?.path,
    ];
    for (const path of candidates) {
      const type = path && PICTURES[path.split('.').pop()!.toLowerCase()];
      if (!type || !this.zip.find(path)) continue;
      try {
        return new Blob([await this.zip.bytes(path)], { type });
      } catch { /* A broken cover is no reason to refuse the book. */ }
    }
    return null;
  }

  async #coverPagePicture(): Promise<string | undefined> {
    const guide = all(this.opf, 'reference').find((r) => /cover/i.test(r.getAttribute('type') ?? ''))?.getAttribute('href');
    const path = guide ? resolve(this.#dir, guide).path : this.#spine()[0]?.path;
    if (!path || !this.zip.find(path)) return undefined;
    try {
      const doc = await this.page(path);
      if (countWords(extract(bodyOf(doc))) > 30) return undefined;
      const picture = first(doc, 'img')?.getAttribute('src') ?? first(doc, 'image')?.getAttribute('xlink:href') ?? first(doc, 'image')?.getAttribute('href');
      return picture ? resolve(dirOf(path), picture).path : undefined;
    } catch {
      return undefined;
    }
  }

  /** The book's own table of contents, from EPUB 3's page or EPUB 2's file. */
  async #contents(): Promise<{ entries: TocEntry[]; types: Map<string, string> }> {
    const types = new Map<string, string>();
    for (const ref of all(this.opf, 'reference')) {
      const { path } = resolve(this.#dir, ref.getAttribute('href') ?? '');
      if (path) types.set(path, (ref.getAttribute('type') ?? '').toLowerCase());
    }
    const items = [...this.#items.values()];
    const nav = items.find((i) => /(^|\s)nav(\s|$)/.test(i.properties));
    if (nav && this.zip.find(nav.path)) {
      const doc = await this.page(nav.path);
      const navs = all(doc, 'nav');
      for (const a of navs.filter((n) => /landmarks/.test(typesOf(n))).flatMap((n) => all(n, 'a'))) {
        const { path } = resolve(dirOf(nav.path), a.getAttribute('href') ?? '');
        if (path) types.set(path, typesOf(a));
      }
      const toc = navs.find((n) => /(^|\s)toc(\s|$)/.test(typesOf(n))) ?? navs.find((n) => !/landmarks|page-list/.test(typesOf(n)));
      const entries = toc ? navEntries(toc, dirOf(nav.path)) : [];
      types.set(nav.path, 'toc');
      if (entries.length) return { entries, types };
    }
    const ncxId = first(this.opf, 'spine')?.getAttribute('toc');
    const ncx = (ncxId && this.#items.get(ncxId)) || items.find((i) => i.type.includes('dtbncx'));
    if (ncx && this.zip.find(ncx.path)) {
      const doc = parseXml(await this.zip.text(ncx.path)) ?? (await this.page(ncx.path));
      const map = first(doc, 'navMap');
      if (map) return { entries: ncxEntries(map, dirOf(ncx.path)), types };
    }
    return { entries: [], types };
  }

  /** Work out the chapters. Pages are opened one at a time, so memory use stays low. */
  async chapters(onProgress: (fraction: number) => void = () => {}): Promise<Chapter[]> {
    const { entries, types } = await this.#contents();
    const pages = this.#spine();
    if (!pages.length) throw damaged('it has no pages');
    const chapters: Chapter[] = [];
    let unreadable = 0;
    for (const [i, { path, extra }] of pages.entries()) {
      onProgress(i / pages.length);
      let doc: Document;
      try {
        doc = await this.page(path);
      } catch (error) {
        if (!(error instanceof BookError)) throw error;
        unreadable++;
        continue;
      }
      addPage(chapters, doc, path, {
        entries: entries.filter((e) => e.path === path), hasContents: entries.length > 0, extra, type: types.get(path) ?? '', first: i === 0,
      });
    }
    if (unreadable > pages.length / 2) throw damaged('most of its pages cannot be read');
    const kept = joinPartTitles(chapters.filter((c) => c.words > 0));
    if (!kept.length) throw new BookError('No readable text was found. The pages of this book may be pictures.');
    onProgress(1);
    return kept;
  }
}

interface PageContext {
  entries: TocEntry[];
  hasContents: boolean;
  extra: boolean;
  type: string;
  first: boolean;
}

/** In words: more than an hour of listening. */
const LONGEST_CHAPTER = 12_000;

function addPage(chapters: Chapter[], doc: Document, path: string, { entries, hasContents, extra, type, first: isFirst }: PageContext): void {
  const body = bodyOf(doc);
  const blocks = extract(body);
  const words = countWords(blocks);
  const heading = blocks.slice(0, 3).find((b) => b.kind === 'heading')?.text;
  const types = `${type} ${typesOf(body)} ${body.children.length === 1 ? typesOf(body.children[0]) : ''}`;

  // Where chapters start on this page. Deep sub-sections stay part of their chapter, unless
  // that would make it last for hours, as in an anthology kept on a single page.
  const depths = [...new Set(entries.map((e) => e.depth))].filter((d) => d > 1).sort((a, b) => a - b);
  let maxDepth = 1;
  while (depths.length && words / Math.max(1, entries.filter((e) => e.depth <= maxDepth).length) > LONGEST_CHAPTER) maxDepth = depths.shift()!;
  const starts: { title: string; id: string; el: Element | null }[] = [];
  for (const entry of entries) {
    const el = entry.id ? landing(doc, entry.id) : null;
    if (entry.id && (!el || entry.depth > maxDepth) && starts.length) continue;
    const same = starts.find((s) => s.el === el);
    if (!same) starts.push({ title: entry.title, id: entry.id, el });
    else if (!same.title.includes(entry.title)) same.title += `: ${entry.title}`;
  }
  starts.sort((a, b) => (!a.el ? -1 : !b.el ? 1 : a.el.compareDocumentPosition(b.el) & 4 ? -1 : 1));

  if (!starts.length) {
    const reason = extra ? 'Extra page' : skipReason({ title: heading ?? '', types, doc, blocks, words, isFirst });
    const previous = chapters.at(-1);
    // With a table of contents, a page it leaves out carries on the chapter before it.
    if (!reason && hasContents && previous && !previous.skip && !startsAfresh(blocks)) {
      previous.segments.push({ path });
      previous.words += words;
      return;
    }
    const title = heading ?? reason ?? (words < 60 || hasContents ? 'Opening page' : `Section ${chapters.filter((c) => !c.skip).length + 1}`);
    chapters.push({ title, segments: [{ path }], words, skip: reason });
    return;
  }

  // A few words before the first mark are its decoration. More belong to what came before.
  if (starts[0].el) {
    const before = extract(body, null, starts[0].el);
    const count = countWords(before);
    if (count < 30) starts[0].el = null;
    else {
      const previous = chapters.at(-1);
      const segment = { path, to: starts[0].id };
      if (previous && !previous.skip) {
        previous.segments.push(segment);
        previous.words += count;
      } else {
        const title = before.find((b) => b.kind === 'heading')?.text ?? 'Opening page';
        chapters.push({ title, segments: [segment], words: count, skip: skipReason({ title, types: '', doc: null, blocks: before, words: count, isFirst }) });
      }
    }
  }
  for (const [i, start] of starts.entries()) {
    const next = starts[i + 1];
    const alone = starts.length === 1;
    const part = alone && !start.el ? blocks : extract(body, start.el, next?.el ?? null);
    const count = countWords(part);
    const segment: Segment = { path, ...(start.el && { from: start.id }), ...(next && { to: next.id }) };
    chapters.push({
      title: start.title || heading || `Section ${chapters.length + 1}`,
      segments: [segment],
      words: count,
      skip: extra ? 'Extra page' : skipReason({ title: start.title, types: alone ? types : '', doc: alone ? doc : null, blocks: part, words: count, isFirst: isFirst && i === 0 }),
    });
  }
}

const startsAfresh = (blocks: Block[]): boolean => blocks[0]?.kind === 'heading';

interface Clues {
  title: string;
  types: string;
  doc: Document | null;
  blocks: Block[];
  words: number;
  isFirst: boolean;
}

const LEGAL = [
  /all rights reserved/i, /\bisbn\b/i, /library of congress|catalogu?ing/i, /(©|\(c\)|copyright)\s*(©\s*)?(by\s|\d{4})/i,
  /(first|originally) published|published (in|by)/i, /printed in/i, /no part of this|without (the )?(prior |written |express )*permission/i,
  /work of fiction/i, /\b(first|second|third|\d+(st|nd|rd|th)) (edition|printing)\b/i,
];
const PART = /^(part|book|volume|act)\b/i;

/** Pages nobody wants read to them. */
function skipReason({ title, types, doc, blocks, words, isFirst }: Clues): string | undefined {
  const name = title.toLowerCase().replace(/[^\p{L}\s]/gu, '').trim();
  if (/\b(cover|coverpage)\b/.test(types) && words < 100 || /^(front |book )?cover( page| image)?$/.test(name)) return 'Cover';
  if (/copyright/.test(types) || /^(copyright|imprint|legal notice|colophon)( page| notice| information)?$/.test(name)) return 'Copyright page';
  if (/(^|\s)(doc-)?toc(\s|$)|\b(loi|lot)\b/.test(types) || /^((table of|list of) )?(contents|illustrations|figures|tables|maps)$/.test(name)) return 'Contents page';
  if (/half-?title|title-?page/.test(types) && words < 100 || /^(half )?title( ?page)?$/.test(name)) return 'Title page';
  if (/endnotes|footnotes|rearnotes/.test(types) || /^(end|foot)?notes$|^(original )?transcribers notes?$/.test(name)) return 'Notes';
  if (/(^|\s)(doc-)?index(\s|$)/.test(types) || name === 'index') return 'Index';
  if (/^(the )?(full )?project gutenberg( tm)?( ebook)?( of|s)? ?.*license$/.test(name)) return 'License';
  const text = blocks.map((b) => b.text).join(' ');
  // One such phrase can turn up in any chapter. Several together, or one on a nearly empty page, cannot.
  const legal = LEGAL.filter((phrase) => phrase.test(text)).length;
  if (words < 700 && legal >= 3 || words < 60 && legal >= 1) return 'Copyright page';
  if (doc && words > 0) {
    const links = [...bodyOf(doc).getElementsByTagNameNS('*', 'a')].filter((a) => a.hasAttribute('href'));
    const linked = links.reduce((sum, a) => sum + (a.textContent ?? '').trim().length, 0);
    if (links.length >= 5 && linked > text.length * 0.6) return 'Contents page';
  }
  if (isFirst && words < 15 && !PART.test(title)) return 'Title page';
  return undefined;
}

/** "Part One" alone on a page becomes the start of the chapter after it. */
function joinPartTitles(chapters: Chapter[]): Chapter[] {
  const out: Chapter[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const [chapter, next] = [chapters[i], chapters[i + 1]];
    if (next && !chapter.skip && !next.skip && chapter.words < 25 && PART.test(chapter.title)) {
      const title = next.title.startsWith(chapter.title) ? next.title : `${chapter.title}: ${next.title}`;
      chapters[i + 1] = { ...next, title, segments: [...chapter.segments, ...next.segments], words: chapter.words + next.words };
    } else out.push(chapter);
  }
  return out;
}

function navEntries(root: Element, dir: string, depth = 0): TocEntry[] {
  const list = [...root.children].find((c) => c.localName.toLowerCase() === 'ol');
  return [...(list?.children ?? [])].flatMap((li) => {
    const link = [...li.children].find((c) => ['a', 'span'].includes(c.localName.toLowerCase()));
    const target = resolve(dir, link?.getAttribute('href') ?? '');
    const own = link && target.path ? [{ title: textOf(link), ...target, depth }] : [];
    return [...own, ...navEntries(li, dir, depth + 1)];
  });
}

function ncxEntries(root: Element, dir: string, depth = 0): TocEntry[] {
  const child = (el: Element, name: string) => [...el.children].find((c) => c.localName.toLowerCase() === name.toLowerCase());
  return [...root.children].filter((c) => c.localName.toLowerCase() === 'navpoint').flatMap((point) => {
    const target = resolve(dir, child(point, 'content')?.getAttribute('src') ?? '');
    const own = target.path ? [{ title: textOf(child(point, 'navLabel')), ...target, depth }] : [];
    return [...own, ...ncxEntries(point, dir, depth + 1)];
  });
}

function authors(opf: Document): string {
  const names = all(opf, 'creator').filter((el) => {
    const role = [...el.attributes].find((a) => a.localName === 'role')?.value
      ?? textOf(all(opf, 'meta').find((m) => m.getAttribute('property') === 'role' && m.getAttribute('refines') === `#${el.getAttribute('id')}`));
    return !role || role === 'aut';
  }).map(textOf).filter(Boolean);
  const unique = [...new Set(names)];
  return unique.length > 3 ? `${unique.slice(0, 2).join(', ')} and others` : unique.join(', ');
}

/** Protected books are recognised and refused. Nothing here tries to unlock them. */
async function refuseProtected(zip: Zip): Promise<void> {
  const refuse = (kind: string) => {
    throw new BookError(`This book is protected by ${kind}, so the app cannot open it, and it does not remove protection. Look for a DRM-free copy.`);
  };
  if (zip.find('META-INF/license.lcpl')) refuse('Readium LCP DRM');
  if (zip.find('META-INF/sinf.xml')) refuse('Apple’s FairPlay DRM');
  if (zip.find('META-INF/rights.xml')) refuse('Adobe DRM');
  if (!zip.find('META-INF/encryption.xml')) return;
  const doc = parseXml(await zip.text('META-INF/encryption.xml'));
  // Many ordinary books scramble their fonts, which are not needed here.
  const locked = !doc || all(doc, 'EncryptedData').some((el) => {
    const method = first(el, 'EncryptionMethod')?.getAttribute('Algorithm') ?? '';
    const target = first(el, 'CipherReference')?.getAttribute('URI') ?? '';
    return !/idpf\.org\/2008\/embedding|ns\.adobe\.com\/pdf\/enc#RC/.test(method) && !/\.(ttf|otf|woff2?)$/i.test(target);
  });
  if (locked) refuse('DRM');
}

const dirOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

function decode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Where a link inside the book leads. Links that leave the book lead nowhere. */
export function resolve(dir: string, href: string): { path: string; id: string } {
  if (!href || /^[a-z][a-z\d+.-]*:|^\/\//i.test(href)) return { path: '', id: '' };
  const [file, id = ''] = href.split('#');
  const parts: string[] = [];
  for (const part of (file.startsWith('/') ? '' : dir).split('/').concat(decode(file).split('/'))) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return { path: file ? parts.join('/') : '', id: decode(id) };
}
