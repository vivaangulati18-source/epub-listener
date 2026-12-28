import { describe, expect, it } from 'vitest';
import { group, splitSentences, wrapSentence } from '../src/lib/split';
import { speakDates, supertonicText } from '../src/lib/text';
import { LONG_PASSAGE, SHORT_PASSAGE } from '../src/passages';

describe('splitSentences', () => {
  it.each([
    ['One. Two! Three?', ['One.', 'Two!', 'Three?']],
    ['“You must be Dr. Hartley,” said a voice. She turned.', ['“You must be Dr. Hartley,” said a voice.', 'She turned.']],
    ['“Why?” she asked. “Who knows.”', ['“Why?” she asked.', '“Who knows.”']],
    ['He read J. R. Smith aloud. It cost 3.14 pounds.', ['He read J. R. Smith aloud.', 'It cost 3.14 pounds.']],
    ['So did I. Then we left.', ['So did I.', 'Then we left.']],
    ['Wait… what? Yes.', ['Wait… what?', 'Yes.']],
    ['No ending', ['No ending']],
    ['   ', []],
  ])('%s', (text, expected) => expect(splitSentences(text)).toEqual(expected));

  it('never loses or changes any words', () => {
    for (const p of [...SHORT_PASSAGE, ...LONG_PASSAGE]) expect(splitSentences(p).join(' ')).toBe(p);
  });
});

describe('wrapSentence', () => {
  it('prefers a comma to a space, and never drops text', () => {
    const text = 'past the shop with its coils of rope, past the shuttered café and the chapel with the broken bell';
    const parts = wrapSentence(text, 60);
    expect(parts[0]).toBe('past the shop with its coils of rope,');
    expect(parts.join(' ')).toBe(text);
    expect(parts.every((p) => p.length <= 60)).toBe(true);
  });
  it('copes with one enormous word', () => expect(wrapSentence('a'.repeat(25), 10)).toEqual(['a'.repeat(10), 'a'.repeat(10), 'a'.repeat(5)]));
});

describe('group', () => {
  it('joins short sentences up to the limit', () => expect(group(['aa', 'bb', 'cc'], 5)).toEqual(['aa bb', 'cc']));
  it('can leave the first alone for a quick start', () => expect(group(['aa', 'bb', 'cc'], 5, true)).toEqual(['aa', 'bb cc']));
});

describe('text preparation', () => {
  it('turns days into ordinals', () => {
    expect(speakDates('On March 14, 1892 and May 1.')).toBe('On March 14th, 1892 and May 1st.');
    expect(speakDates('June 22nd, July 11, May 1892, March 3:15')).toBe('June 22nd, July 11th, May 1892, March 3:15');
  });
  it('prepares text for Supertonic', () => {
    expect(supertonicText('“Hello” — it’s me')).toBe(`<en>"Hello" - it's me.</en>`);
  });
});
