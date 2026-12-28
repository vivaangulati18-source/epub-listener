/**
 * Book pages are untrusted. DOMParser makes a document that is never shown: its scripts do not
 * run and nothing it links to is loaded. Only plain text is ever taken out of it.
 */
const OPS = 'http://www.idpf.org/2007/ops';

export function parseXml(source: string): Document | null {
  const doc = new DOMParser().parseFromString(source.replace(/^\uFEFF?\s+(?=<\?xml)/, ''), 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
}

/** Strict first, as EPUB requires; then the forgiving way, as many real books need. */
export function parsePage(source: string): Document {
  const named = source.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (whole, name: string) => entity(name) ?? whole);
  const strict = parseXml(named);
  if (strict && strict.getElementsByTagNameNS('*', 'body').length) return strict;
  // Ordinary HTML has no <title/> or <a/>: it would treat everything after one as inside it.
  const opened = source.replace(/<(?!(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)\b)([a-zA-Z][\w:-]*)((?:\s[^<>]*?)?)\/>/g, '<$1$2></$1>');
  return new DOMParser().parseFromString(opened, 'text/html');
}

const XML_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
const entities = new Map<string, string | null>();
function entity(name: string): string | null {
  if (XML_ENTITIES.has(name)) return null;
  let value = entities.get(name);
  if (value === undefined) {
    const text = new DOMParser().parseFromString(`&${name};`, 'text/html').documentElement.textContent ?? '';
    value = text.startsWith('&') ? null : text;
    entities.set(name, value);
  }
  return value;
}

/** Elements by name, whatever prefix or namespace the book uses. */
export const all = (root: Document | Element, name: string): Element[] => [...root.getElementsByTagNameNS('*', name)];
export const first = (root: Document | Element, name: string): Element | undefined => root.getElementsByTagNameNS('*', name)[0];
export const textOf = (el: Element | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** What a book says an element is: its epub:type and role, as one lower-case string. */
export const typesOf = (el: Element): string =>
  `${el.getAttributeNS(OPS, 'type') ?? el.getAttribute('epub:type') ?? ''} ${el.getAttribute('role') ?? ''}`.toLowerCase().trim();
