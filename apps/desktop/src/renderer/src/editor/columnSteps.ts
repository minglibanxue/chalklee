/** Part of a block set in columns: its height in one column, the space above it, and whether no column ends inside it. */
export type ChalkLeeColumnPiece = { height: number; margin: number; whole: boolean };

/** The parts of a block a column can end in, from where those it cannot (a figure, a short subquestion) lie between its start and end. */
export function chalkLeeColumnPieces(start: number, end: number, margin: number, kept: readonly { top: number; bottom: number }[]): ChalkLeeColumnPiece[] {
  const pieces: ChalkLeeColumnPiece[] = [];
  const add = (height: number, whole: boolean) => { if (height > .5) pieces.push({ height, margin: pieces.length ? 0 : margin, whole }); };
  let at = start, open: { top: number; bottom: number } | null = null;
  const close = () => { if (open) { add(open.top - at, false); add(open.bottom - Math.max(at, open.top), true); at = Math.max(at, open.bottom); } };
  for (const { top, bottom } of [...kept].sort((a, b) => a.top - b.top)) {
    // Side by side they are one part.
    if (open && top < open.bottom - .5) open.bottom = Math.max(open.bottom, bottom);
    else { close(); open = { top, bottom: Math.min(bottom, end) }; }
  }
  close();
  add(end - at, false);
  return pieces.length ? pieces : [{ height: Math.max(0, end - start), margin, whole: false }];
}

/** Whether pieces fit side by side in columns this tall, each filled before the next, as the paper draws them. */
function fits(pieces: readonly ChalkLeeColumnPiece[], from: number, to: number, count: number, lineHeight: number, height: number): boolean {
  let column = 1, used = 0;
  for (let index = from; index <= to; index++) {
    const piece = pieces[index], start = used ? used + piece.margin : 0;
    if (start + piece.height <= height) { used = start + piece.height; continue; }
    if (piece.whole) {
      if (piece.height > height) return false;
      column++;
      used = piece.height;
    } else {
      // A column takes no single line of a paragraph.
      const lines = (room: number) => { const count = Math.floor(room / lineHeight); return count > 1 ? count * lineHeight : 0; };
      const each = lines(height);
      if (!each) return false;
      let rest = piece.height - lines(height - start);
      for (column++; rest > height && column <= count; column++) rest -= each;
      used = rest;
    }
    if (column > count) return false;
  }
  return true;
}

/** How tall even columns holding these pieces are, to the nearest half pixel above. */
export function chalkLeeEvenColumnHeight(pieces: readonly ChalkLeeColumnPiece[], from: number, to: number, count: number, lineHeight: number): number {
  let sum = 0, bare = 0, tallest = 0;
  for (let index = from; index <= to; index++) {
    sum += pieces[index].height + (index > from ? pieces[index].margin : 0);
    bare += pieces[index].height;
    if (pieces[index].whole) tallest = Math.max(tallest, pieces[index].height);
  }
  // The space above a piece goes where it begins a column.
  let low = Math.max(tallest, bare / count), high = sum;
  if (fits(pieces, from, to, count, lineHeight, low)) return low;
  while (high - low > .5) {
    const middle = (low + high) / 2;
    if (fits(pieces, from, to, count, lineHeight, middle)) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * The steps blocks in columns take down the page. Columns are even, so a block's bottom is how tall they are with
 * everything up to it, and all of them take what is `drawn`. A page that begins with a block sets it and what follows
 * in even columns again: its top is where a page of this height ends after the last of them that fits.
 */
export function chalkLeeColumnSteps(blocks: readonly (readonly ChalkLeeColumnPiece[])[], count: number, lineHeight: number, drawn: number, pageHeight: number): { top: number; bottom: number }[] {
  const last = blocks.length - 1;
  if (last < 0) return [];
  const pieces = blocks.flat(), ends: number[] = [];
  for (const block of blocks) ends.push((ends.at(-1) ?? -1) + block.length);
  const even = (from: number, to: number) => chalkLeeEvenColumnHeight(pieces, from ? ends[from - 1] + 1 : 0, ends[to], count, lineHeight);
  // What is drawn taller than its pieces make it is so on every page.
  const more = Math.max(1, drawn / Math.max(1, even(0, last)));
  const height = (from: number, to: number) => even(from, to) * more;
  const bottoms = blocks.map((_, index) => index === last ? drawn : Math.min(drawn, height(0, index)));
  // Where a tall block sets the height, blocks after it can end on one line. Past the first page only their order counts.
  for (let index = last - 1; index >= 0 && bottoms[index] > pageHeight + 4; index--) {
    bottoms[index] = Math.max(pageHeight + 4, Math.min(bottoms[index], bottoms[index + 1] - 4));
  }
  // The first block that no longer fits on that page runs just past its end. Those that end on the same one keep apart:
  // steps that begin together are one line of the page, which breaks before the first of them.
  const tops: number[] = [];
  for (let index = last; index > 0; index--) {
    let to = index;
    while (to < last && height(index, to + 1) <= pageHeight) to++;
    const top = to === last ? drawn - Math.min(pageHeight + 1, height(index, last)) : bottoms[to + 1] - pageHeight - 1;
    tops[index] = Math.min(top, (tops[index + 1] ?? Infinity) - .8);
  }
  return blocks.map((_, index) => ({ top: index && Math.max(index, tops[index]), bottom: bottoms[index] }));
}
