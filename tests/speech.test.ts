import { describe, expect, it } from 'vitest';
import type { Block } from '../src/epub/text';
import { quoteStyle, splitDialogue } from '../src/speech/dialogue';
import { fingerprint, planChapter } from '../src/speech/plan';
import { roman, speakable } from '../src/speech/speakable';

const each = (cases: [string, string][], heading = false) => {
  for (const [written, said] of cases) expect(speakable(written, { heading })).toBe(said);
};

describe('reading text the way a person would', () => {
  it('reads Roman numerals', () => {
    expect([roman('XIV'), roman('MCMXCIX'), roman('IIX'), roman('')]).toEqual([14, 1999, 0, 0]);
    each([['Chapter IV', 'Chapter four'], ['IV', 'Four'], ['I', 'One'], ['XII. The Storm', 'Twelve. The Storm'], ['CHAPTER XXI. THE STORM', 'Chapter twenty-one. The Storm'], ['I Am Born', 'I Am Born'], ['PART I', 'Part one']], true);
    each([
      ['Henry VIII and Louis XIV', 'Henry the eighth and Louis the fourteenth'],
      ['World War II began.', 'World War two began.'],
      ['George V’s stamps', 'George the fifth’s stamps'],
      ['Elizabeth I of England', 'Elizabeth the first of England'],
      ['Thurston Howell III laughed.', 'Thurston Howell the third laughed.'],
      ['With Charles I went home.', 'With Charles I went home.'],
      ['In this part I play the king, and I, too, sing.', 'In this part I play the king, and I, too, sing.'],
      ['Malcolm X and Plan V and vitamin C', 'Malcolm X and Plan V and vitamin C'],
      ['Charles II. of England, and part II., too', 'Charles the second of England, and part two, too'],
      ['See Act III, scene ii.', 'See Act three, scene two.'],
    ]);
  });

  it('expands abbreviations, keeping a full stop that ends the sentence', () => {
    each([
      ['Lt. Col. Lee and Sgt. Pepper', 'Lieutenant Colonel Lee and Sergeant Pepper'],
      ['See vol. 3, ch. 7, pp. 12–14.', 'See volume 3, chapter 7, pages 12 to 14.'],
      ['No. 5 was late. No. He was dead.', 'Number 5 was late. No. He was dead.'],
      ['He was 5 ft. 10 in. tall.', 'He was 5 feet 10 inches tall.'],
      ['It sank 6 ft. Then it stopped.', 'It sank 6 feet. Then it stopped.'],
      ['Bread, eggs, etc. She left.', 'Bread, eggs, etcetera. She left.'],
      ['Tea, etc., and John Smith Jr. sang.', 'Tea, etcetera, and John Smith Junior sang.'],
      ['Stanford Jr. University', 'Stanford Junior University'],
      ['1 lb of tea, 10 km away', '1 pound of tea, 10 kilometers away'],
      ['Born in 1984 in Paris', 'Born in 1984 in Paris'],
    ]);
  });

  it('reads dates, times and ranges', () => {
    each([
      ['On 5 May 1912 he left.', 'On the 5th of May 1912 he left.'],
      ['the 1st of June', 'the 1st of June'],
      ['On Sept. 3, 1939', 'On September 3rd, 1939'],
      ['the war of 1914–1918', 'the war of 1914 to 1918'],
      ['1914-18', '1914 to 18'],
      ['Call 555-1234 or 2020-21-3', 'Call 555-1234 or 2020-21-3'],
      ['at 10.30 or 9.15 p.m.', 'at 10:30 or 9:15 p.m.'],
      ['at 3.14 per cent', 'at 3.14 per cent'],
      ['He was 6\'2" tall.', 'He was 6 foot 2 tall.'],
      ['May 1945 was warm; you may 5', 'May 1945 was warm; you may 5'],
    ]);
  });

  it('calms capitals, but keeps initials and acronyms', () => {
    each([
      ['MR. DARCY SPOKE TO US', 'Mr. Darcy Spoke To Us'],
      ['She shouted STOP at the FBI man.', 'She shouted Stop at the FBI man.'],
      ['J. R. R. Tolkien of the U.S.A. and NATO', 'J. R. R. Tolkien of the U.S.A. and Nato'],
    ]);
  });

  it('tidies symbols', () => {
    each([
      ['Wait . . . what?', 'Wait… what?'], ['He stopped -- then _ran_.', 'He stopped—then ran.'], ['Smith & Sons', 'Smith and Sons'], ['at 30° 31′ 39″ north, 40° F, me@home.com', 'at 30 degrees 31 minutes 39 seconds north, 40°F, me at home.com'], ['light\u00ADhouse *now*', 'lighthouse now'],
    ]);
  });

  it('uses the pronunciation list for whole words, in any capitals', () => {
    const words = [{ word: 'Siobhan', say: 'Shivawn' }, { word: 'Ann', say: 'Ahn' }, { word: "O'Dea", say: 'O Dee' }];
    expect(speakable('Siobhan’s cat met Anna, Ann and O’Dea.', { words })).toBe('Shivawn’s cat met Anna, Ahn and O Dee.');
    expect(speakable('SIOBHAN LEAVES', { words, heading: true })).toBe('Shivawn Leaves');
  });
});

describe('finding dialogue', () => {
  /** Dialogue shown in [brackets]. */
  const show = (text: string, style?: 'single' | 'double') => splitDialogue(text, style).map((p) => (p.dialogue ? `[${p.text}]` : p.text)).join(' ');

  it('handles curly and straight marks', () => {
    expect(show('“Come in,” she said, “and sit down.”')).toBe('[“Come in,”] she said, [“and sit down.”]');
    expect(show('"Come in," she said. "Sit down."')).toBe('["Come in,"] she said. ["Sit down."]');
    expect(show('She said—"No!"—and left.')).toBe('She said— ["No!"] —and left.');
  });

  it('keeps nested quotes and apostrophes inside the speech', () => {
    expect(show('“He told me ‘never’, and I don’t doubt the boys’ word,” I said.')).toBe('[“He told me ‘never’, and I don’t doubt the boys’ word,”] I said.');
    expect(show('\'Tis the dogs\' dinner, don\'t touch.')).toBe('\'Tis the dogs\' dinner, don\'t touch.');
  });

  it('handles books that use single marks', () => {
    const text = '‘Don’t touch the boys’ coats,’ he said. ‘Get ’em “now”.’ It was the dogs’ dinner.';
    expect(quoteStyle([text, '‘Yes.’'])).toBe('single');
    expect(show(text, 'single')).toBe('[‘Don’t touch the boys’ coats,’] he said. [‘Get ’em “now”.’] It was the dogs’ dinner.');
    expect(show("'I can't,' she said. 'Tis late.", 'single')).toBe("['I can't,'] she said. 'Tis late.");
    expect(quoteStyle(['“Yes,” he said. ‘No’ is not a word.', "'Twas late. 'Tis so."])).toBe('double');
  });

  it('returns to the narrator at the end of a paragraph, and picks up continued speech', () => {
    expect(show('“I went home. It was late.')).toBe('[“I went home. It was late.]');
    expect(show('It was dark.')).toBe('It was dark.');
    expect(show('He stood. “I went home. It was late.')).toBe('He stood. [“I went home. It was late.]');
  });

  it('copes with a lost opening mark', () => {
    expect(show('Curiouser and curiouser!" cried Alice. "Oh dear!"')).toBe('[Curiouser and curiouser!"] cried Alice. ["Oh dear!"]');
  });

  it('leaves quoted phrases and measurements with the narrator', () => {
    expect(show('The so-called “expert” had read “War and Peace” twice.')).toBe('The so-called “expert” had read “War and Peace” twice.');
    expect(show('‘Yes’, he said.', 'single')).toBe('[‘Yes’,] he said.');
    expect(show('He was 6\'2" and thin.')).toBe('He was 6\'2" and thin.');
  });
});

describe('planning a chapter', () => {
  const text = (t: string): Block => ({ kind: 'text', text: t });
  const blocks: Block[] = [{ kind: 'heading', text: 'CHAPTER II' }, { kind: 'heading', text: 'The Lamp' }, text('“Come in,” she said. “Sit.”'), { kind: 'break', text: '' }, text('It was late'), text('—')];

  it('gives each part a voice and a pause', () => {
    expect(planChapter(blocks, { twoVoices: true }).map(({ block: _, ...unit }) => unit)).toEqual([
      { text: 'Chapter two.', dialogue: false, pause: 'heading' },
      { text: 'The Lamp.', dialogue: false, pause: 'heading' },
      { text: '“Come in,”', dialogue: true, pause: 'join' },
      { text: 'she said.', dialogue: false, pause: 'sentence' },
      { text: '“Sit.”', dialogue: true, pause: 'scene' },
      { text: 'It was late.', dialogue: false, pause: 'paragraph' },
    ]);
    expect(planChapter(blocks).map((u) => u.text)[2]).toBe('“Come in,” she said. “Sit.”');
  });

  it('never cuts a sentence, and never loses a word', () => {
    const sentence = (n: number) => `Sentence ${n} went on ${'and on '.repeat(n * 5)}until it stopped.`;
    const long = Array.from({ length: 9 }, (_, i) => sentence(i)).join(' ');
    const units = planChapter([text(long)]);
    expect(units.map((u) => u.text).join(' ')).toBe(long);
    for (const u of units) expect(u.text).toMatch(/^Sentence.*stopped\.$/);
    expect(units.length).toBeGreaterThan(3);
  });

  it('cuts only a sentence that is too long to say in one go, at its commas', () => {
    const long = `${'he walked past the shuttered shops of the lower town, '.repeat(30)}and stopped.`;
    const units = planChapter([text(long)]);
    expect(units.map((u) => u.text).join(' ')).toBe(long);
    expect(Math.max(...units.map((u) => u.text.length))).toBeLessThanOrEqual(330);
    expect(units.slice(0, -1).every((u) => u.pause === 'join' && u.text.endsWith(','))).toBe(true);
  });

  it('has a fingerprint that changes with the words or the voices', () => {
    const a = planChapter(blocks);
    expect(fingerprint(a)).toBe(fingerprint(planChapter(blocks)));
    expect(fingerprint(a)).not.toBe(fingerprint(planChapter(blocks, { twoVoices: true })));
  });
});
