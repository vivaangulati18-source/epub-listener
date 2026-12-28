/** Lays out a chapter as a list of things to say, in order. */
import type { Block } from '../epub/text';
import { gather, splitSentences, wrapSentence } from '../lib/split';
import { type Part, quoteStyle, splitDialogue } from './dialogue';
import { type Pronunciation, speakable } from './speakable';

/** What comes after a piece of speech, which decides how long to wait. */
export type Pause = 'join' | 'sentence' | 'paragraph' | 'heading' | 'scene';

export interface Unit {
  text: string;
  dialogue: boolean;
  pause: Pause;
  /** The paragraph it comes from. */
  block: number;
}

/** Whole sentences are gathered up to this many letters: about 18 seconds, and what the model handles in one go. */
const UNIT_LETTERS = 280;
/** Longer sentences are more than the model can say in one go, so they are cut at commas and the like. */
const LONGEST_SENTENCE = 330;

export function planChapter(blocks: Block[], { twoVoices = false, words = [] as Pronunciation[] } = {}): Unit[] {
  const units: Unit[] = [];
  const style = quoteStyle(blocks.filter((b) => b.kind === 'text').map((b) => b.text));
  for (const [at, block] of blocks.entries()) {
    const last = units[units.length - 1];
    if (block.kind === 'break') {
      if (last) last.pause = 'scene';
      continue;
    }
    const heading = block.kind === 'heading';
    if (heading && last) last.pause = last.pause === 'heading' ? 'heading' : 'scene';
    const parts: Part[] = twoVoices && !heading ? splitDialogue(block.text, style) : [{ text: block.text, dialogue: false }];
    const start = units.length;
    for (const part of parts) {
      const from = units.length;
      for (const sentences of gather(splitSentences(speakable(part.text, { heading, words })), UNIT_LETTERS)) {
        const pieces = wrapSentence(sentences.join(' '), LONGEST_SENTENCE).filter((text) => /[\p{L}\p{N}]/u.test(text));
        pieces.forEach((text, i) => units.push({ text, dialogue: part.dialogue, pause: i < pieces.length - 1 ? 'join' : 'sentence', block: at }));
      }
      // “Come in,” she said: the same sentence goes on in another voice.
      const end = units[units.length - 1];
      if (units.length > from) end.pause = /[.!?…]["'”’)\]]*$/.test(end.text) ? 'sentence' : 'join';
    }
    if (units.length === start) continue;
    const end = units[units.length - 1];
    end.pause = heading ? 'heading' : 'paragraph';
    // Without a mark at the end, the voice stops as if interrupted.
    if (!/[.!?…,;:—–-]["'”’)\]]*$/.test(end.text)) end.text += '.';
  }
  return units;
}

/** A short code for the plan. If it changes, half-made audio no longer matches and has to start again. */
export function fingerprint(units: Unit[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of JSON.stringify(units, ['text', 'dialogue', 'pause'])) {
    a = Math.imul(a ^ c.charCodeAt(0), 2654435761);
    b = Math.imul(b ^ c.charCodeAt(0), 1597334677);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}
