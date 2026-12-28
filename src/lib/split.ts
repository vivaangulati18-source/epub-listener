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

/** Cut an over-long sentence into even parts at comma-like pauses, else at spaces. */
export function wrapSentence(sentence: string, max: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    const count = Math.ceil(rest.length / max);
    const ideal = rest.length / count;
    // Cutting any earlier than this would need one more part.
    const least = Math.max(1, rest.length - (count - 1) * max);
    const nearest = (pattern: RegExp, from: number): number => {
      let best = 0;
      for (const match of rest.slice(0, max + 1).matchAll(pattern)) {
        const at = match.index + match[0].length - 1;
        if (at >= from && at <= max && Math.abs(at - ideal) < Math.abs(best - ideal)) best = at;
      }
      return best;
    };
    const cut = nearest(/[;:—] ?|, /g, least) || nearest(/[;:—,] /g, max * 0.3) || nearest(/ /g, least) || nearest(/ /g, 1) || max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Gather neighbours while they fit in `max` with a space between. With `firstAlone`, the first stays on its own. */
export function gather(parts: string[], max: number, firstAlone = false): string[][] {
  const groups: string[][] = [];
  let length = 0;
  for (const part of parts) {
    const joinable = groups.length > (firstAlone ? 1 : 0) && length + 1 + part.length <= max;
    if (joinable) {
      groups[groups.length - 1].push(part);
      length += 1 + part.length;
    } else {
      groups.push([part]);
      length = part.length;
    }
  }
  return groups;
}

export const group = (parts: string[], max: number, firstAlone = false): string[] =>
  gather(parts, max, firstAlone).map((parts) => parts.join(' '));
