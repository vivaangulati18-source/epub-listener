/**
 * Turns written text into what a person would say, where the voice model's own pronunciation
 * step (uccharan) gets it wrong. It already reads money, times, years and most numbers well.
 */

export interface Pronunciation {
  word: string;
  /** Written the way it sounds, such as "shivawn" for Siobhan. */
  say: string;
}

const ACRONYMS = new Set('FBI CIA USA UK BBC TV DNA UFO KGB SOS VIP CEO HMS USS ATM DJ PM AM'.split(' '));

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

const cardinal = (n: number): string =>
  n < 20 ? ONES[n] : n < 100 ? TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '') : String(n);
function ordinal(n: number): string {
  const words = cardinal(n);
  const last = /[a-z]+$/.exec(words)?.[0];
  if (!last) return `${n}th`;
  return words.slice(0, -last.length) + (ORDINALS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

/** The number a Roman numeral stands for, or 0 if it is not a proper one. */
export function roman(text: string): number {
  if (!/^(?=.)M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(text)) return 0;
  const value: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  return [...text].reduce((sum, c, i) => sum + (value[c] < (value[text[i + 1]] ?? 0) ? -value[c] : value[c]), 0);
}

const COUNTED = 'chapter|book|part|volume|vol\\.?|act|scene|canto|section|stave|letter|appendix|figure|fig\\.?|plate|article|title|type|phase|stage|war|apollo|gemini|rocky';
const RULERS = new Set(('Henry George Edward Richard Charles James William Louis Philip Philippe Napoleon Ferdinand Francis Frederick Friedrich Wilhelm ' +
  'Elizabeth Mary Catherine Peter Nicholas Alexander Ivan Paul Pius Leo John Gregory Benedict Innocent Clement Urban Julius Sixtus Boniface Ramses Ramesses ' +
  'Ptolemy Cleopatra Thutmose Amenhotep Seti Darius Xerxes Artaxerxes Christian Gustav Gustavus Haakon Olaf Otto Constantine Leopold Alfonso Robert ' +
  'Umberto Victor Emmanuel Maximilian Joseph Selim Mehmed Murad Edmund Harold Stephen David Baldwin Sigismund Casimir Margaret Isabella Pedro').split(' '));

function romanNumerals(text: string, heading: boolean): string {
  // Older books put a full stop after every numeral: “Charles II. of England”.
  const tidy = text.replace(/(?<=\p{L}\s)([IVXLC]+)\.(?=\s+\p{Ll}|[,;:])/gu, (all, numeral: string) => (roman(numeral) ? numeral : all));
  let out = tidy.replace(new RegExp(`\\b(${COUNTED}|${COUNTED.replace(/(^|\|)\p{L}/gu, (c) => c.toUpperCase())})(\\s+)([IVXLCDM]+|[ivxl]{2,})\\b(?!['’]\\p{L})`, 'gu'), (all, word: string, gap: string, numeral: string) => {
    const n = roman(numeral.toUpperCase());
    // “In this part I play the king”: a lone I in a sentence is usually the word.
    if (!n || numeral === 'I' && !heading && !/^\p{Lu}/u.test(word)) return all;
    return word + gap + cardinal(n);
  });
  // “IV”, “IV. The Storm”, “I: The Storm”
  if (heading) out = out.replace(/^([IVXLCDM]+)(?=$|[.:)]|\s*[—–-]\s)/u, (all) => (roman(all) ? cardinal(roman(all)).replace(/^./, (c) => c.toUpperCase()) : all));
  return out.replace(/(\p{Lu}\p{Ll}+)(\s+)([IVX]+)\b(?!\.\s*\p{Lu}\.)(['’]s)?/gu, (all, name: string, gap: string, numeral: string, own = '', at: number, whole: string) => {
    const n = roman(numeral);
    if (!n) return all;
    const ruler = RULERS.has(name);
    if (numeral === 'I') {
      // “Elizabeth I of England”, but not “With Charles I went home”.
      const after = whole.slice(at + all.length);
      if (!ruler || !own && !/^(\s*$|[,.;:)]| of\b)/.test(after)) return all;
    } else if (!ruler && numeral.length === 1) return all; // Malcolm X, plan V.
    return `${name}${gap}the ${ordinal(n)}${own}`;
  });
}

/** Capitals make the pronunciation step spell words out: “MR. DARCY” became “D, A, R, C, Y”. */
function calmCapitals(text: string): string {
  const letters = text.replace(/\P{L}/gu, '');
  const capitals = letters.replace(/\P{Lu}/gu, '').length;
  const shouted = letters.length > 3 && capitals > letters.length * 0.7;
  return text.replace(/\p{Lu}[\p{Lu}'’]*\p{Lu}(?!\p{Ll}|\.\p{Lu})/gu, (word, at: number) => {
    if (ACRONYMS.has(word) || text[at - 1] === '.' && /\p{Lu}/u.test(text[at - 2] ?? '')) return word;
    if (roman(word) && word !== 'MIX') return word;
    if (!shouted && (word.length < 4 || !/[AEIOUY]/.test(word))) return word;
    return word[0] + word.slice(1).toLowerCase();
  });
}

const TITLES: Record<string, string> = {
  Lt: 'Lieutenant', Col: 'Colonel', Sgt: 'Sergeant', Gen: 'General', Maj: 'Major', Cpl: 'Corporal', Pvt: 'Private', Cmdr: 'Commander', Cdr: 'Commander',
  Capt: 'Captain', Adm: 'Admiral', Gov: 'Governor', Sen: 'Senator', Rep: 'Representative', Rev: 'Reverend', Hon: 'Honorable', Pres: 'President', Prof: 'Professor',
  Fr: 'Father', Br: 'Brother', Messrs: 'Messers', Mme: 'Madame', Mlle: 'Mademoiselle', Mt: 'Mount', Ft: 'Fort', Insp: 'Inspector', Supt: 'Superintendent',
};
const COUNTS: Record<string, string> = {
  vol: 'volume', vols: 'volumes', ch: 'chapter', chap: 'chapter', chaps: 'chapters', p: 'page', pp: 'pages', pg: 'page', fig: 'figure', figs: 'figures',
  no: 'number', nos: 'numbers', sec: 'section', art: 'article', bk: 'book', pt: 'part',
};
const UNITS: Record<string, [string, string]> = {
  ft: ['foot', 'feet'], in: ['inch', 'inches'], yd: ['yard', 'yards'], yds: ['yard', 'yards'], mi: ['mile', 'miles'], lb: ['pound', 'pounds'], lbs: ['pound', 'pounds'],
  oz: ['ounce', 'ounces'], km: ['kilometer', 'kilometers'], cm: ['centimeter', 'centimeters'], mm: ['millimeter', 'millimeters'], kg: ['kilogram', 'kilograms'],
  hr: ['hour', 'hours'], hrs: ['hour', 'hours'], min: ['minute', 'minutes'], mins: ['minute', 'minutes'], sec: ['second', 'seconds'], secs: ['second', 'seconds'],
};
const ANYWHERE: Record<string, string> = { Jr: 'Junior', Sr: 'Senior', Esq: 'Esquire', etc: 'etcetera', approx: 'approximately', dept: 'department', Dept: 'Department', Ave: 'Avenue', Blvd: 'Boulevard', Rd: 'Road', Ltd: 'Limited', Inc: 'Incorporated', Bros: 'Brothers', viz: 'namely', cf: 'compare' };
const MONTHS: Record<string, string> = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sept: 'September', Sep: 'September', Oct: 'October', Nov: 'November', Dec: 'December' };
const MONTH = 'January|February|March|April|May|June|July|August|September|October|November|December';

const keys = (table: object): string => Object.keys(table).join('|');
/** An abbreviation's full stop may also end the sentence. If so, it has to stay. */
const stop = (rest: string): string => (/^["'”’)\]]*(\s+["'“‘(]*\p{Lu}|\s*$)/u.test(rest) ? '.' : '');

function abbreviations(text: string): string {
  return text
    .replace(new RegExp(`\\b(${keys(TITLES)})\\.(?=\\s+["“‘]?\\p{Lu})`, 'gu'), (_, w: string) => TITLES[w])
    .replace(new RegExp(`\\b(${keys(COUNTS)})\\.\\s*(?=\\d)`, 'gi'), (_, w: string) => {
      const full = COUNTS[w.toLowerCase()];
      return `${/^\p{Lu}/u.test(w) ? full[0].toUpperCase() + full.slice(1) : full} `;
    })
    .replace(new RegExp(`(\\d[\\d,]*|½|¼|¾)(\\s?)(${keys(UNITS)})\\b(\\.?)`, 'g'), (all, n: string, gap: string, unit: string, dot: string, at: number, whole: string) => {
      const rest = whole.slice(at + all.length);
      if (unit === 'in' && !dot) return all; // “in 1984 in Paris”
      if (!gap && unit === 'mi') return all;
      return `${n} ${UNITS[unit][/^(1|½|¼|¾)$/.test(n) ? 0 : 1]}${dot && stop(rest)}`;
    })
    .replace(new RegExp(`\\b(${keys(ANYWHERE)})\\.`, 'g'), (all, w: string, at: number, whole: string) => ANYWHERE[w] + (/^[JS]r$/.test(w) && whole.slice(at + all.length).trim() ? '' : stop(whole.slice(at + all.length))))
    .replace(new RegExp(`\\b(${keys(MONTHS)})\\.?(?=\\s+\\d)`, 'g'), (_, w: string) => MONTHS[w]);
}

const suffixed = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;

function numbers(text: string): string {
  return text
    .replace(/\b(\d)['’′]\s?(\d{1,2})(["”″]|['’′]{2})(?!\p{L})/gu, '$1 foot $2')
    .replace(new RegExp(`(\\b[Tt]he\\s+)?(?<![\\d:.,])\\b(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?\\s+(${MONTH})\\b`, 'g'), (all, the: string | undefined, day: string, month: string) =>
      (Number(day) >= 1 && Number(day) <= 31 ? `${the ?? 'the '}${suffixed(Number(day))} of ${month}` : all))
    .replace(new RegExp(`\\b(${MONTH}) (\\d{1,2})(?!\\d|st|nd|rd|th|[:.]\\d|,\\d)\\b`, 'g'), (all, month: string, day: string) =>
      (Number(day) >= 1 && Number(day) <= 31 ? `${month} ${suffixed(Number(day))}` : all))
    .replace(/(?<![\d.,–—-])(\d{1,4})\s?([–—-])\s?(\d{1,4})(?![\d–—-]|[.,]\d)/g, (all, a: string, dash: string, b: string) => {
      const phone = a.length === 3 && b.length === 4;
      // A plain hyphen is a range only when it counts upwards: 12-14, 1914-18.
      const rises = Number(b) > Number(a) || b.length < a.length && Number(b) > Number(a.slice(-b.length));
      return phone || dash === '-' && !rises ? all : `${a} to ${b}`;
    })
    .replace(/\b([01]?\d|2[0-3])\.([0-5]\d)(?=\s?[ap]\.?m\b)/gi, '$1:$2')
    .replace(/\b(at|by|until|till|about|around|before|after) ([1-9]|1[0-2])\.([0-5]\d)(?![\d%]|\s?(per ?cent|million|billion|miles|meters|metres|feet|seconds))/g, '$1 $2:$3')
    .replace(/#(?=\d)/g, 'number ');
}

function symbols(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\u00AD|[\u200B-\u200D\u2060\uFEFF]/g, '')
    .replace(/\s*\.(\s?\.){2,}/g, '…')
    .replace(/(?:…\s*){2,}/g, '… ')
    .replace(/…(?=\p{L})/gu, '… ')
    .replace(/\s*(?:-{2,}|—{2,}|―)\s*/g, '—')
    .replace(/\s–\s/g, '—')
    .replace(/https?:\/\/(www\.)?/g, '')
    .replace(/&/g, ' and ')
    .replace(/(?<=\S)@(?=\S)/g, ' at ')
    .replace(/℔/g, 'lb.')
    .replace(/(\d\s?°\s?\d+)\s?[′'’](?:\s?(\d+)\s?[″"”])?/g, (_, degrees: string, seconds?: string) => `${degrees} minutes${seconds ? ` ${seconds} seconds` : ''}`)
    .replace(/°\s+(?=[CF]\b)/g, '°')
    .replace(/(?<=\d)\s?°(?![CF]\b)\s?/g, ' degrees ')
    .replace(/(?<=^|\s)[_*]+(?=\S)|(?<=\S)[_*]+(?=[\s.,;:!?]|$)/g, '')
    .replace(/[*_~^|<>{}\\•·†‡§¶©®™]|\p{Extended_Pictographic}/gu, ' ');
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function pronounce(text: string, words: Pronunciation[]): string {
  let out = text;
  for (const { word, say } of [...words].sort((a, b) => b.word.length - a.word.length)) {
    if (!word.trim() || !say.trim()) continue;
    const forms = [...new Set([word.trim(), word.trim().toUpperCase()])].map((w) => escaped(w).replace(/['’]/g, "['’]")).join('|');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(${forms})(?![\\p{L}\\p{N}])`, 'gu'), () => say.trim());
  }
  return out;
}

export function speakable(text: string, { heading = false, words = [] as Pronunciation[] } = {}): string {
  const steps = [symbols, (t: string) => pronounce(t, words), calmCapitals, (t: string) => romanNumerals(t, heading), abbreviations, numbers];
  return steps.reduce((t, step) => step(t), text).replace(/\s+/g, ' ').replace(/ ([,.;:!?…])/g, '$1').trim();
}
