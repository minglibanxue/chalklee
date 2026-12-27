/** What prints in some seven seconds, in elements. */
const ELEMENTS_A_PRINT = 250_000;
// A scanned page or a page of diagrams can have very few DOM elements but be expensive to print.
const PICTURE_BYTES_A_PRINT = 12 * 1024 * 1024;

/**
 * The pages to print when `asked` ones are to be seen, each about `elements` large: all of a paper that prints in a few
 * seconds, and of a longer one as many as do, going on from those asked for. An agent looks at a long paper a few pages
 * at a time, and lays it out anew, half a minute for a few hundred pages, for any that were not printed before.
 */
export function previewPagesToPrint(asked: readonly number[], count: number, elements: number, pictureBytes = 0): number[] {
  const pages = new Set(asked.filter(page => page >= 1 && page <= count));
  const byImages = pictureBytes > 0 ? Math.floor(count * PICTURE_BYTES_A_PRINT / pictureBytes) : count;
  const room = Math.min(count, Math.max(pages.size, Math.min(byImages, Math.floor(ELEMENTS_A_PRINT / Math.max(1, elements)))));
  // When only part of an illustrated book fits, keep its ending for checking the final answers.
  if (byImages < count && pages.size < room) pages.add(count);
  for (let page = Math.min(...pages) + 1; pages.size < room && page <= count; page++) pages.add(page);
  for (let page = count; pages.size < room && page >= 1; page--) pages.add(page);
  return [...pages].sort((a, b) => a - b);
}
/** One page may hold far more than those it was judged by; a print this much larger than meant is not worth its time. */
export const tooLargeAPrint = (elements: number) => elements > ELEMENTS_A_PRINT * 2;
