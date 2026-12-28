// @vitest-environment jsdom
import { Blob as NodeBlob } from 'node:buffer';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { Epub, resolve } from '../src/epub/book';
import { parsePage } from '../src/epub/dom';
import { bodyOf, extract } from '../src/epub/text';
import { Zip } from '../src/epub/zip';
import { epub, epubFiles, page, words, zip } from './make-epub';

// jsdom's own Blob cannot be streamed.
beforeAll(() => void vi.stubGlobal('Blob', NodeBlob));

const read = (body: string) => extract(bodyOf(parsePage(page(body))));
const texts = (body: string) => read(body).map((b) => (b.kind === 'break' ? '---' : b.text));
const li = (href: string, title: string, inner = '') => `<li><a href="${href}">${title}</a>${inner && `<ol>${inner}</ol>`}</li>`;
const outline = async (file: Blob) => (await (await Epub.open(file)).chapters()).map((c) => (c.skip ? `(${c.skip})` : c.title));

describe('cleaning up text', () => {
  it('drops scripts, styles and pictures, and joins inline pieces', () => {
    expect(texts('<p><span class="dropcap">T</span>he <i>lamp</i> was lit.</p><script>alert(1)</script><style>p{}</style><p><img src="http://evil/x.png" alt="A lighthouse"/>It burned.</p>'))
      .toEqual(['The lamp was lit.', 'It burned.']);
    expect(texts('<p><img src="t.png" alt="T"/>he end.</p>')).toEqual(['The end.']);
  });

  it('drops page numbers but not chapters that begin on a new page', () => {
    expect(texts('<p>One <span class="pagenum">[Pg 12]</span>two<span epub:type="pagebreak" id="p13">13</span> three.</p><p class="page-number">xiv</p><p>Dust.<span class="lnum">30</span></p>')).toEqual(['One two three.', 'Dust.']);
    expect(texts('<div class="pagebreak"><h2>Chapter 1</h2><p>It began.</p></div>')).toEqual(['Chapter 1', 'It began.']);
  });

  it('drops footnote markers and footnotes', () => {
    expect(texts('<p>He left.<sup><a href="#fn1">1</a></sup> She<a href="notes.xhtml#n2">[2]</a> stayed.<a epub:type="noteref" href="#x">*</a> Rain fell.<sup>3</sup></p><aside epub:type="footnote" id="fn1">A note.</aside>'))
      .toEqual(['He left. She stayed. Rain fell.']);
  });

  it('keeps numbers that belong to the sentence', () => {
    expect(texts('<p>On the 1<sup>st</sup> he wrote x<sup>2</sup>, then see <a href="c2.xhtml">chapter 7</a> or <a href="c9.xhtml#start">9</a>.</p>'))
      .toEqual(['On the 1st he wrote x2, then see chapter 7 or 9.']);
  });

  it('marks scene breaks once, and only between text', () => {
    expect(texts('<hr/><p>One.</p><p>* * *</p><hr/><p>Two.</p><p>\u00A0</p><p>Three.</p><p>#</p>')).toEqual(['One.', '---', 'Two.', '---', 'Three.']);
    expect(texts('<p>One.</p><p>&#160;</p><p>Two.</p><p>&#160;</p><p>Three.</p>')).toEqual(['One.', 'Two.', 'Three.']);
  });

  it('keeps short speech made only of punctuation out of the scene breaks', () => {
    expect(texts('<p>One.</p><p>“…?”</p><p>Two.</p>')).toEqual(['One.', '“…?”', 'Two.']);
  });

  it('separates the lines of a heading and ignores hidden characters', () => {
    expect(texts('<h1>Chapter 1<br/>The Storm</h1><p>light\u00ADhouse\u200B  keeper</p>')).toEqual(['Chapter 1. The Storm', 'lighthouse keeper']);
  });

  it('reads named characters, and pages that are not valid', () => {
    expect(texts('<p>caf&eacute;&nbsp;&mdash; &ldquo;yes&rdquo; &amp; no</p>')).toEqual(['café — “yes” & no']);
    const broken = '<html><head><title/></head><body><a id="x"/><p>One<br>two</p><p>Three</body></html>';
    expect(extract(bodyOf(parsePage(broken))).map((b) => b.text)).toEqual(['One two', 'Three']);
  });
});

describe('books', () => {
  it('reads an EPUB 3: details, order, chapters', async () => {
    const book = await Epub.open(epub({
      pages: {
        cover: page('<img src="../c.jpg"/><p>The Lamp</p>', 'epub:type="cover"'),
        legal: page('<p>Copyright © 2020 A. Writer. All rights reserved.</p>'),
        toc: page(Array.from({ length: 6 }, (_, i) => `<p><a href="c${i}.xhtml">Chapter ${i}</a></p>`).join('')),
        one: page(`<h1>One</h1><p>${words(50)}</p>`),
        more: page(`<p>${words(40)}</p>`),
        two: page(`<h1>Two</h1><p>${words(60)}</p>`),
      },
      nav: li('text/one.xhtml', 'The First') + li('text/two.xhtml', 'The Second'),
    }));
    expect([book.title, book.author]).toEqual(['The Lamp', 'A. Writer']);
    const chapters = await book.chapters();
    expect(chapters.map((c) => [c.title, c.skip])).toEqual([
      ['Cover', 'Cover'], ['Copyright page', 'Copyright page'], ['Contents page', 'Contents page'], ['The First', undefined], ['The Second', undefined],
    ]);
    // The page missing from the contents carries on chapter one.
    expect(chapters[3].segments.map((s) => s.path)).toEqual(['OEBPS/text/one.xhtml', 'OEBPS/text/more.xhtml']);
    expect(chapters[3].words).toBe(91);
    expect((await book.text(chapters[3])).map((b) => b.kind)).toEqual(['heading', 'text', 'text']);
  });

  it('reads an EPUB 2 whose chapters share one page', async () => {
    const point = (id: string, title: string, inner = '') => `<navPoint><navLabel><text>${title}</text></navLabel><content src="text/all.xhtml${id}"/>${inner}</navPoint>`;
    const book = await Epub.open(epub({
      pages: { all: page(`<h1 id="t">The Lamp</h1><h2><a id="c1"></a>I</h2><p>alpha ${words(30)}</p><h2 id="c2">II</h2><p>beta ${words(30)}</p><h3 id="s">Deep</h3><p>gamma</p>`) },
      ncx: point('#c1', 'I. Alpha') + point('#c2', 'II. Beta', point('#s', 'Section', point('#s', 'Deeper'))),
      metadata: '<dc:title>Old</dc:title><dc:creator opf:role="aut">B. Author</dc:creator><dc:creator opf:role="trl">T. Translator</dc:creator>',
    }));
    expect(book.author).toBe('B. Author');
    const chapters = await book.chapters();
    expect(chapters.map((c) => c.title)).toEqual(['I. Alpha', 'II. Beta', 'Section']);
    const text = async (i: number) => (await book.text(chapters[i])).map((b) => b.text).join('|');
    expect(await text(0)).toMatch(/^The Lamp\|I\|alpha/);
    expect(await text(0)).not.toContain('beta');
    expect(await text(1)).toMatch(/^II\|beta/);
    expect(await text(1)).not.toContain('gamma');
  });

  it('does not mistake a chapter about copyright for the copyright page', async () => {
    const legal = '<p>Copyright © 2020 A. Writer. All rights reserved. First published in 2020. ISBN 1234. ';
    expect(await outline(epub({ pages: {
      a: page(`<h1>My Rights</h1><p>He said “all rights reserved” and laughed. ${words(150)}</p>`),
      b: page(`${legal}${words(150)}</p>`),
    } }))).toEqual(['My Rights', '(Copyright page)']);
  });

  it('cuts an enormous page at its sub-sections', async () => {
    const story = (i: number) => `<h3 id="s${i}">Story ${i}</h3><p>${words(9000)}</p>`;
    const deep = [1, 2, 3].map((i) => li(`text/a.xhtml#s${i}`, `Story ${i}`)).join('');
    expect(await outline(epub({ pages: { a: page(`<h1 id="t">All</h1>${[1, 2, 3].map(story).join('')}`) }, nav: li('text/a.xhtml#t', 'All', li('text/a.xhtml#t', 'All', deep)) })))
      .toEqual(['(Title page)', 'Story 1', 'Story 2', 'Story 3']);
  });

  it('manages without a table of contents', async () => {
    expect(await outline(epub({ pages: { a: page(`<h1>Dawn</h1><p>${words(70)}</p>`), b: page(`<p>${words(70)}</p>`) } }))).toEqual(['Dawn', 'Section 2']);
  });

  it('joins a bare part title to its first chapter', async () => {
    expect(await outline(epub({
      pages: { p: page('<h1>Part One</h1>'), a: page(`<h1>Dawn</h1><p>${words(70)}</p>`) },
      nav: li('text/p.xhtml', 'Part One', li('text/a.xhtml', 'Dawn')),
    }))).toEqual(['Part One: Dawn']);
  });

  it('finds the cover each way books declare it, but never uses a picture that can hold scripts', async () => {
    const png = new Uint8Array([1, 2, 3]);
    const pages = { a: page(`<p>${words(70)}</p>`) };
    const cover = async (manifest: string, metadata?: string, files: Record<string, Uint8Array> = { 'OEBPS/x.png': png }) =>
      (await Epub.open(epub({ pages, manifest, metadata, files }))).cover();
    expect((await cover('<item id="i" href="x.png" media-type="image/png" properties="cover-image"/>'))?.size).toBe(3);
    expect((await cover('<item id="i" href="x.png" media-type="image/png"/>', '<dc:title>T</dc:title><meta name="cover" content="i"/>'))?.type).toBe('image/png');
    expect(await cover('<item id="cover" href="x.svg" media-type="image/svg+xml" properties="cover-image"/>', undefined, { 'OEBPS/x.svg': png })).toBeNull();
    expect(await cover('')).toBeNull();
  });

  it('never follows a link out of the book', () => {
    for (const href of ['http://evil/x', '//evil/x', 'file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,x']) expect(resolve('OEBPS/', href).path).toBe('');
    expect(resolve('OEBPS/text/', '../a%20b.xhtml#c1')).toEqual({ path: 'OEBPS/a b.xhtml', id: 'c1' });
    expect(resolve('', '../../x.html').path).toBe('x.html');
  });

  it('runs nothing and fetches nothing', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    const body = `<script>globalThis.hacked = 1</script><img src="http://evil/x.png" onerror="globalThis.hacked = 2"/><p onclick="x()">${words(70)}</p>`;
    const book = await Epub.open(epub({ pages: { a: page(body) } }));
    const [chapter] = await book.chapters();
    expect((await book.text(chapter))[0].text).toBe(words(70));
    expect((globalThis as Record<string, unknown>).hacked).toBeUndefined();
    expect(fetched).not.toHaveBeenCalled();
  });
});

describe('files that cannot be used', () => {
  const good = { pages: { a: page(`<p>${words(70)}</p>`) } };
  const why = (file: Blob) => Epub.open(file).then((b) => b.chapters()).then(() => 'opened', (e: Error) => e.message);

  it('explains protected books, and does not mistake scrambled fonts for protection', async () => {
    const encryption = (algorithm: string, uri: string) =>
      `<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="${algorithm}"/><enc:CipherData><enc:CipherReference URI="${uri}"/></enc:CipherData></enc:EncryptedData></encryption>`;
    const with_ = (files: Record<string, string>) => why(epub({ ...good, files }));
    expect(await with_({ 'META-INF/encryption.xml': encryption('http://www.w3.org/2001/04/xmlenc#aes128-cbc', 'OEBPS/text/a.xhtml') })).toMatch(/protected by DRM.*DRM-free/);
    expect(await with_({ 'META-INF/rights.xml': '<rights/>' })).toContain('Adobe');
    expect(await with_({ 'META-INF/license.lcpl': '{}' })).toContain('LCP');
    expect(await with_({ 'META-INF/sinf.xml': '<sinf/>' })).toContain('FairPlay');
    expect(await with_({ 'META-INF/encryption.xml': encryption('http://www.idpf.org/2008/embedding', 'OEBPS/f.otf') })).toBe('opened');
  });

  it('explains other kinds of file', async () => {
    expect(await why(new Blob(['%PDF-1.7 ...']))).toContain('PDF');
    expect(await why(new Blob([`${' '.repeat(60)}BOOKMOBI`]))).toContain('Kindle');
    expect(await why(new Blob(['hello']))).toContain('not an EPUB');
    expect(await why(new Blob([]))).toContain('empty');
    expect(await why(new Blob([zip({ 'a.txt': 'hi' })]))).toContain('not an EPUB');
  });

  it('explains damage, wherever it is', async () => {
    const bytes = zip(epubFiles(good));
    expect(await why(new Blob([bytes.slice(0, bytes.length - 400)]))).toContain('damaged');
    const flipped = bytes.slice();
    const at = new TextDecoder('latin1').decode(bytes).indexOf('text/a.xhtml') + 20;
    for (let i = 0; i < 12; i++) flipped[at + i] ^= 0xff;
    expect(await why(new Blob([flipped]))).toContain('damaged');
    const files = epubFiles(good);
    delete files['OEBPS/book.opf'];
    expect(await why(new Blob([zip(files)]))).toContain('damaged');
  });

  it('says when a book has only pictures', async () => {
    expect(await why(epub({ pages: { a: page('<img src="p1.png"/>') } }))).toContain('may be pictures');
  });

  it('reads only the file it is asked for', async () => {
    const blob = new Blob([zip({ big: new Uint8Array(500_000), 'small.txt': 'hello' })]);
    let read = 0;
    const slice = blob.slice.bind(blob);
    blob.slice = (a, b) => ((read += (b ?? 0) - (a ?? 0)), slice(a, b));
    expect(await (await Zip.open(blob)).text('small.txt')).toBe('hello');
    expect(read).toBeLessThan(80_000);
  });
});
