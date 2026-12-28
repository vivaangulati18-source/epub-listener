import { describe, expect, it } from 'vitest';
import { blockNear, blockOf, mustStartAt, sharesOf, timeOf } from '../src/books/marks';
import { blockAt } from '../src/books/reading';
import { isPast } from '../src/books/room';

describe('the shared place', () => {
  it('finds the paragraph at the top of the screen', () => {
    const blocks = [{ top: -300, bottom: -100 }, { top: -80, bottom: 120 }, { top: 140, bottom: 300 }];
    expect(blockAt(blocks, 20)).toEqual({ block: 1, part: 0.5 });
    expect(blockAt(blocks, 130)).toEqual({ block: 1, part: 1 });
    expect(blockAt(blocks, -400)).toBeNull();
  });

  const whole = { state: 'part' as const, seconds: 60, marks: [[0, 0], [1, 10], [3, 40]] as [number, number][] };
  const late = { ...whole, start: 5, offset: 300, marks: [[5, 0], [6, 20]] as [number, number][] };

  it('turns paragraphs into times and back', () => {
    expect([timeOf(whole, 1), timeOf(whole, 2), timeOf(whole, 4)]).toEqual([10, 40, undefined]);
    expect(timeOf({ ...whole, state: 'done' }, 4)).toBe(40);
    expect(blockOf(whole, 25)).toEqual({ block: 1, part: 0.5 });
    expect([timeOf(late, 4), timeOf(late, 6)]).toEqual([undefined, 320]);
    expect(blockOf(late, 200)).toBeUndefined();
    expect(blockOf(late, 340)).toEqual({ block: 6, part: 0.5 });
  });

  it('estimates from the text when there are no times', () => {
    const shares = sharesOf([100, 0, 300]);
    expect(shares).toEqual([0, 0.25, 0.25]);
    expect(blockNear(shares, 0.625)).toEqual({ block: 2, part: 0.5 });
  });

  it('starts audio at a paragraph only when what there is does not reach it soon', () => {
    expect(mustStartAt(undefined, 9, 400)).toBe(true);
    expect(mustStartAt(undefined, 1, 5)).toBe(false);
    expect(mustStartAt(whole, 1, 10)).toBe(false);
    expect(mustStartAt(whole, 4, 65)).toBe(false);
    expect(mustStartAt(late, 2, 100)).toBe(true);
    expect(mustStartAt({ state: 'done', seconds: 500 }, 9, 400)).toBe(false);
  });

  it('never counts audio as heard because of reading ahead', () => {
    const held = (eye: boolean) => ({ book: { place: { chapter: 5, seconds: 0, fraction: 0, eye } }, track: { chapter: 2 } }) as never;
    expect([isPast(held(false)), isPast(held(true))]).toEqual([true, false]);
  });
});
