const squash = (text: string) => text.replace(/\s/g, "");
const ENTITIES: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", "#160": " " };
const htmlText = (html: string) => html.replace(/<[^>]*>/g, "").replace(/&(nbsp|amp|lt|gt|quot|#39|#160);/g, (_, name: string) => ENTITIES[name]!);

/** The first laid-out page printing this text; spacing and line breaks do not count. */
export function wordPageWithText(pages: readonly { html: string }[], text: string) {
  return wordTextPlace(pages, text).page;
}

const countOf = (joined: string, wanted: string) => { let count = 0; for (let at = joined.indexOf(wanted); at >= 0; at = joined.indexOf(wanted, at + 1)) count++; return count; };

/**
 * Where this text is printed the `occurrence`-th time from the start, counted from 0: its page, and which time on that
 * page. Text printed fewer times is found where it is first printed; `page` is -1 where it is not printed at all.
 */
export function wordTextPlace(pages: readonly { html: string }[], text: string, occurrence = 0): { page: number; nth: number } {
  const wanted = squash(text);
  if (!wanted) return { page: -1, nth: 0 };
  let first = -1, left = Math.max(0, occurrence);
  for (const [page, item] of pages.entries()) {
    const count = countOf(squash(htmlText(item.html)), wanted);
    if (!count) continue;
    if (first < 0) first = page;
    if (left < count) return { page, nth: left };
    left -= count;
  }
  return { page: first, nth: 0 };
}

/** The range of this text inside a mounted page, across the runs and line boxes it is split into; `nth`: which time it is printed there. */
export function wordTextRange(root: HTMLElement, text: string, nth = 0): Range | null {
  const wanted = squash(text);
  if (!wanted) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const places: { node: Text; offset: number }[] = [];
  let joined = "";
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let offset = 0; offset < node.data.length; offset++) {
      if (/\s/.test(node.data[offset]!)) continue;
      joined += node.data[offset]; places.push({ node, offset });
    }
  }
  let at = joined.indexOf(wanted);
  for (let skipped = 0; at >= 0 && skipped < nth; skipped++) at = joined.indexOf(wanted, at + 1);
  if (at < 0) at = joined.indexOf(wanted);
  if (at < 0) return null;
  const start = places[at]!, end = places[at + wanted.length - 1]!;
  const range = document.createRange();
  range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset + 1);
  return range;
}
