import { deflateRawSync } from 'node:zlib';
import { crc32 } from '../src/epub/zip';

/** A zip file in memory. Text files are compressed, as in real books. */
export function zip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let offset = 0;
  for (const [path, content] of Object.entries(files)) {
    const name = new TextEncoder().encode(path);
    const data = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const packed = typeof content === 'string' && path !== 'mimetype' ? new Uint8Array(deflateRawSync(data)) : data;
    const fields = (view: DataView, at: number) => {
      view.setUint16(at, 20, true);
      view.setUint16(at + 4, packed === data ? 0 : 8, true);
      view.setUint32(at + 10, crc32(data), true);
      view.setUint32(at + 14, packed.length, true);
      view.setUint32(at + 18, data.length, true);
      view.setUint16(at + 22, name.length, true);
    };
    const local = new Uint8Array(30 + name.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    fields(l, 4);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    fields(c, 6);
    c.setUint32(42, offset, true);
    central.set(name, 46);
    parts.push(local, packed);
    index.push(central);
    offset += local.length + packed.length;
  }
  const size = index.reduce((sum, p) => sum + p.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, index.length, true);
  e.setUint16(10, index.length, true);
  e.setUint32(12, size, true);
  e.setUint32(16, offset, true);
  const all = [...parts, ...index, end];
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export const words = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');
export const page = (body: string, attrs = '') =>
  `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title/></head><body ${attrs}>${body}</body></html>`;

interface Options {
  pages: Record<string, string>;
  /** The inside of an EPUB 3 contents list, or an EPUB 2 one. */
  nav?: string;
  ncx?: string;
  metadata?: string;
  manifest?: string;
  spineExtra?: Record<string, string>;
  guide?: string;
  files?: Record<string, string | Uint8Array>;
}

export function epubFiles({ pages, nav, ncx, metadata, manifest = '', spineExtra = {}, guide = '', files = {} }: Options): Record<string, string | Uint8Array> {
  const ids = Object.keys(pages);
  return {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OEBPS/book.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:opf="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${metadata ?? '<dc:title>The Lamp</dc:title><dc:creator>A. Writer</dc:creator>'}</metadata>
      <manifest>${ids.map((id) => `<item id="${id}" href="text/${id}.xhtml" media-type="application/xhtml+xml"/>`).join('')}
      ${nav ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ''}${ncx ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : ''}${manifest}</manifest>
      <spine ${ncx ? 'toc="ncx"' : ''}>${ids.map((id) => `<itemref idref="${id}" ${spineExtra[id] ?? ''}/>`).join('')}</spine>${guide && `<guide>${guide}</guide>`}</package>`,
    ...Object.fromEntries(ids.map((id) => [`OEBPS/text/${id}.xhtml`, pages[id]])),
    ...(nav && { 'OEBPS/nav.xhtml': page(`<nav epub:type="toc"><ol>${nav}</ol></nav>`) }),
    ...(ncx && { 'OEBPS/toc.ncx': `<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>${ncx}</navMap></ncx>` }),
    ...files,
  };
}

export const epub = (options: Options): Blob => new Blob([zip(epubFiles(options))]);
