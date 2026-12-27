/** A paper as it prints: what is round its blocks, with PREVIEW_BLOCKS where they go, and each block with the pages it is on. */
export interface PreviewHtml { shell: string; blocks: { from: number; to: number; html: string }[] }
export const PREVIEW_BLOCKS = "<!--blocks-->";
/** Three dense pages at most; more would crowd the paper itself out of what an AI application keeps in view. */
const MOST = 60_000;

/** The HTML of `pages` alone, whole blocks of it: a long paper's from its beginning is not what is being looked at. */
export function previewHtmlOn({ shell, blocks }: PreviewHtml, pages: readonly number[]): { renderedHtml: string; htmlTruncated: boolean } {
  const shown = blocks.filter(block => pages.some(page => page >= block.from && page <= block.to)).map(block => block.html);
  let room = MOST, count = 0;
  while (count < shown.length && (room -= shown[count].length) >= 0) count++;
  // One block larger than that is cut short rather than left out.
  const kept = count || !shown.length ? shown.slice(0, count).join("") : shown[0].slice(0, MOST);
  return { renderedHtml: shell.replace(PREVIEW_BLOCKS, () => kept), htmlTruncated: count < shown.length };
}
