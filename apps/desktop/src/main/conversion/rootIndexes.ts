import { readingTokens } from "./ocrReadings";
import type { OcrLayout } from "./ocrReference";

const READ = new Set(["text", "display_formula"]);
const MOST_BLOCKS = 12;

interface Root { /** Right after "\\sqrt". */ at: number; index: string; under: string }
/** The roots in a text, in order; one whose braces are not whole ends the list. */
function rootsOf(text: string): Root[] {
  const roots: Root[] = [];
  for (const found of text.matchAll(/\\sqrt(?![a-zA-Z])\s*(?:\[([^\]]*)\]\s*)?(\{)?/g)) {
    const at = found.index! + "\\sqrt".length, open = found.index! + found[0].length;
    let end = open + 1;
    if (found[2]) for (let depth = 1; depth; end++) {
      if (end >= text.length) return roots;
      if (text[end] === "\\") { end++; continue; }
      if (text[end] === "{") depth++; else if (text[end] === "}") depth--;
    }
    const under = text.slice(open, found[2] ? end - 1 : end);
    roots.push({ at, index: (found[1] ?? "").replace(/[\s{}$]/g, ""), under: readingTokens(under).map(token => token.value.replace(/[−–]/g, "-")).join("") });
  }
  return roots;
}

/**
 * The blocks with the index of each root that OCR leaves out, "\\sqrt{27}" for a cube root: it is too small at the size
 * of a page, and both readings can be without it. Each such block is read on its own at two sizes (`read`). An index
 * both have, of the same root, is put in; one that only one has is for the teacher to look at. Nothing else is taken
 * from these readings.
 */
export async function settleRootIndexes(layouts: readonly OcrLayout[], read: (layout: OcrLayout, zoom: number) => Promise<string | undefined>): Promise<{ layouts: OcrLayout[]; unsettled: { layout: OcrLayout; places: string[] }[] }> {
  const open = layouts.map((layout, index) => ({ layout, index, roots: READ.has(layout.type) && layout.text && !layout.pictures?.length ? rootsOf(layout.text) : [] }))
    .filter(({ roots }) => roots.some(root => !root.index)).slice(0, MOST_BLOCKS);
  const changed = [...layouts], unsettled: { index: number; places: string[] }[] = [];
  await Promise.all(open.map(async ({ layout, index, roots }) => {
    const readings = (await Promise.all([2, 3].map(zoom => read(layout, zoom)))).map(text => rootsOf(text ?? ""));
    // Only a reading that has the same roots says which of them is which.
    const same = readings.map(found => found.length === roots.length && found.every((root, at) => root.under === roots[at].under) ? found : undefined);
    let text = layout.text!;
    const places: string[] = [];
    for (let at = roots.length - 1; at >= 0; at--) {
      if (roots[at].index) continue;
      const [one, two] = same.map(found => found?.[at].index), either = one || two;
      if (!either) continue;
      if (one === two && /^(?:\d|n)$/.test(either)) text = `${text.slice(0, roots[at].at)}[${either}]${text.slice(roots[at].at)}`;
      else places.unshift(`“√${roots[at].under}”还是“${either} 次根号 ${roots[at].under}”`);
    }
    if (text !== layout.text) changed[index] = { ...layout, text };
    if (places.length) unsettled.push({ index, places });
  }));
  return { layouts: changed, unsettled: unsettled.sort((a, b) => a.index - b.index).map(({ index, places }) => ({ layout: changed[index], places })) };
}
