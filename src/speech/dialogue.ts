/** Finds which parts of a paragraph are spoken aloud by characters. */

export interface Part {
  text: string;
  dialogue: boolean;
}

/** Which marks this chapter uses around speech. British books often use single ones. */
export type QuoteStyle = 'double' | 'single';

const LETTER = /[\p{L}\p{N}]/u;
/** Words that begin with an apostrophe, not with speech: ’tis, ’em, ’90s. */
const CLIPPED = /^(tis|twas|twere|twill|twould|twixt|em|ere|cause|cos|bout|round|neath|til|till|n|nother|im|er|ello|e|ow|ouse|ome|ere's|alf|appen|\d0s)\b/iu;

export function quoteStyle(paragraphs: string[]): QuoteStyle {
  let double = 0;
  let single = 0;
  for (const text of paragraphs) {
    double += (text.match(/[“«]|(?:^|[\s(—–])"(?=\S)/g) ?? []).length;
    for (const match of text.matchAll(/(?:^|[\s(—–])[‘'](?=\S)/g)) {
      if (!CLIPPED.test(text.slice(match.index + match[0].length))) single++;
    }
  }
  return single > double * 2 ? 'single' : 'double';
}

type Mark = 'open' | 'close' | null;

function doubleMark(text: string, i: number): Mark {
  const c = text[i];
  if (c === '“' || c === '«' || c === '„') return 'open';
  if (c === '”' || c === '»') return 'close';
  if (c !== '"') return null;
  const before = text[i - 1] ?? ' ';
  const after = text[i + 1] ?? ' ';
  if (/\d/.test(before) && /['’]\s?\d{1,2}$/.test(text.slice(0, i))) return null; // 6'2"
  if (/[\s([—–-]/.test(before) && /\S/.test(after)) return 'open';
  return 'close';
}

function singleMark(text: string, i: number, open: boolean): Mark {
  const c = text[i];
  if (c !== '‘' && c !== '’' && c !== "'") return null;
  const before = text[i - 1] ?? ' ';
  const after = text[i + 1] ?? ' ';
  if (LETTER.test(before) && LETTER.test(after)) return null; // don’t
  const starts = !LETTER.test(before) && !/[.,!?…;:]/.test(before) && /\S/.test(after);
  if (!open) return starts && c !== '’' && !CLIPPED.test(text.slice(i + 1)) ? 'open' : null;
  if (c === '‘' || starts && !/[—–-]/.test(before)) return null; // Something nested, or ’em.
  if (!LETTER.test(before)) return 'close';
  // “the boys’ coats”, or the end of the speech? If a surer ending comes before the next opening, wait for it.
  const next = text.slice(i + 1).search(/(?:^|[\s(—–])['‘](?=\p{L})/u);
  const rest = next < 0 ? text.slice(i + 1) : text.slice(i + 1, i + 1 + next);
  return /[.,!?…—][’'](?=\s|$|[—–)])/.test(rest) ? null : 'close';
}

/**
 * Split a paragraph into narration and dialogue. Every paragraph starts with the narrator, so a
 * missing quotation mark can never spill into the next one. Speech that really does continue into
 * the next paragraph opens with a fresh mark there, by convention.
 */
export function splitDialogue(text: string, style: QuoteStyle = 'double'): Part[] {
  const spans: [number, number][] = [];
  let start = -1;
  let met = false;
  for (let i = 0; i < text.length; i++) {
    const mark = style === 'double' ? doubleMark(text, i) : singleMark(text, i, start >= 0);
    if (!mark) continue;
    if (start < 0 && mark === 'open') start = i;
    else if (start >= 0 && mark === 'close') {
      spans.push([start, i + 1]);
      start = -1;
    } else if (start < 0 && !met && /[.,!?…—]/.test(text[i - 1] ?? '')) spans.push([0, i + 1]); // The opening mark was lost, often to a decorated first letter.
    met = true;
  }
  if (start >= 0) spans.push([start, text.length]);

  const parts: Part[] = [];
  const add = (piece: string, dialogue: boolean) => {
    const last = parts[parts.length - 1];
    // ‘Yes’, he said: the comma goes with what came before it.
    const mark = last ? /^[.,;:!?…]+/.exec(piece)?.[0] : undefined;
    if (mark) {
      last.text += mark;
      piece = piece.slice(mark.length);
    }
    if (!piece.trim()) return;
    // A stray full stop or dash belongs to its neighbour, not to a voice of its own.
    if (last && (last.dialogue === dialogue || !LETTER.test(piece))) last.text += piece;
    else parts.push({ text: piece, dialogue });
  };
  let at = 0;
  for (const [from, to] of spans) {
    add(text.slice(at, from), false);
    add(text.slice(from, to), isSpeech(text, from, to));
    at = to;
  }
  add(text.slice(at), false);
  return parts.map((p) => ({ ...p, text: p.text.trim() }));
}

/** Leaves titles and quoted phrases, such as a so-called “expert”, with the narrator. */
function isSpeech(text: string, from: number, to: number): boolean {
  const inside = text.slice(from + 1, to).replace(/["”’'»]$/, '').trim();
  if (inside.split(/\s+/).length > 6 || /[.,!?…—–-]$/.test(inside)) return true;
  const before = text.slice(0, from).trim();
  return /^\P{L}*\p{Lu}/u.test(inside) && (!before || /[.,:;!?…—–]["”’']?$/.test(before));
}
