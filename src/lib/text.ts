const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';

/** "March 14, 1892" is said "March fourteenth"; the dictionary-based models need telling. */
export function speakDates(text: string): string {
  return text.replace(new RegExp(`\\b(${MONTHS}) (\\d{1,2})(?!\\d|st|nd|rd|th|:)\\b`, 'g'), (_, month: string, day: string) => {
    const n = Number(day);
    const suffix = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
    return `${month} ${n}${suffix}`;
  });
}

const REPLACEMENTS: [RegExp, string][] = [
  [/[–‑—]/g, '-'],
  [/[“”]/g, '"'],
  [/[‘’´`]/g, "'"],
  [/[_[\]|/#→←]/g, ' '],
  [/[♥☆♡©\\]/g, ''],
  [/\p{Extended_Pictographic}/gu, ''],
  [/@/g, ' at '],
  [/e\.g\.,/g, 'for example, '],
  [/i\.e\.,/g, 'that is, '],
  [/ ([,.!?;:'])/g, '$1'],
  [/"{2,}/g, '"'],
  [/'{2,}/g, "'"],
  [/\s+/g, ' '],
];

/** Supertonic's own text clean-up, from its reference web example (MIT, Supertone Inc.). */
export function supertonicText(raw: string): string {
  let text = raw.normalize('NFKD');
  for (const [pattern, to] of REPLACEMENTS) text = text.replace(pattern, to);
  text = text.trim();
  if (!/[.!?;:,'")\]}…]$/.test(text)) text += '.';
  return `<en>${text}</en>`;
}

/** People speak at 12 to 20 letters a second. Far less audio than that means words are missing. */
export const tooShort = (text: string, seconds: number): boolean => seconds < text.length / 50;
