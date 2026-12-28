/** Finds the paragraph that is being read by eye. */

/** Which paragraph is at `line`, given where each one starts and ends. Null while the text is still below it. */
export function blockAt(blocks: { top: number; bottom: number }[], line: number): { block: number; part: number } | null {
  const block = blocks.findLastIndex((b) => b.top <= line);
  if (block < 0) return null;
  const { top, bottom } = blocks[block];
  return { block, part: Math.min(1, Math.max(0, (line - top) / Math.max(1, bottom - top))) };
}
