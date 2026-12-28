/** Words that end in a full stop without ending a sentence. */
const ABBREVIATIONS = new Set(
  'mr mrs ms dr prof rev hon st sr jr messrs mme mlle capt col gen lt sgt cmdr maj gov pres sen rep vs etc e.g i.e cf approx dept est inc ltd co corp no nos vol vols ch chap pp fig ave blvd rd mt'.split(' '),
);

/** Split a paragraph into sentences, leaving "Dr. Hartley", "J. R. Smith" and "3.14" whole. */
export function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  const sentences: string[] = [];
  let start = 0;
  const boundary = /[.!?…]+["'”’)\]]*\s+/g;
  for (let match = boundary.exec(clean); match; match = boundary.exec(clean)) {
    const end = match.index + match[0].length;
    const before = clean.slice(start, match.index);
    const next = clean.slice(end);
    if (/^\.\s/.test(match[0])) {
      const word = (/(\S+)$/.exec(before)?.[1] ?? '').replace(/^["'“‘([]+/, '');
      if (ABBREVIATIONS.has(word.toLowerCase()) || /^\p{Lu}$/u.test(word) && word !== 'I') continue;
    }
    // “Why?” she asked. — a lower-case word after the mark carries the sentence on.
    if (/^["'“‘([]*\p{Ll}/u.test(next)) continue;
    sentences.push(clean.slice(start, end).trim());
    start = end;
  }
  const rest = clean.slice(start).trim();
  if (rest) sentences.push(rest);
  return sentences;
}

/** Cut an over-long sentence at the latest comma-like pause that fits, else at a space. */
export function wrapSentence(sentence: string, max: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    const pause = Math.max(...[', ', '; ', ': ', '— ', ' – '].map((p) => head.lastIndexOf(p) + (head.includes(p) ? p.length - 1 : 0)));
    const space = head.lastIndexOf(' ');
    const cut = pause > max * 0.4 ? pause : space > 0 ? space : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Join neighbours while they fit in `max`. With `firstAlone`, the first stays on its own. */
export function group(parts: string[], max: number, firstAlone = false): string[] {
  const groups: string[] = [];
  parts.forEach((part) => {
    const last = groups.length - 1;
    const joinable = last >= 0 && !(firstAlone && last === 0);
    if (joinable && groups[last].length + 1 + part.length <= max) groups[last] += ` ${part}`;
    else groups.push(part);
  });
  return groups;
}
