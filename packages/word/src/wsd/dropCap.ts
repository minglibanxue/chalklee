import type { TextStyle, WordInline, WordParagraph } from "../model";

let graphemes: Intl.Segmenter | undefined;

/** Float a single printable character, preserving its place in the
 * selectable run. An initial equation or other object is ineligible. */
export function placeDropCap(el: HTMLElement, block: WordParagraph, inlines: WordInline[],
  setTextStyle: (node: HTMLElement, style: TextStyle, print: boolean) => void) {
  const cap = block.print?.dropCap, pitch = block.style.linePixels;
  if (!cap || !pitch) return;
  const index = inlines.findIndex(item => item.kind !== "text" || /\S/u.test(item.text));
  const first = inlines[index];
  if (first?.kind !== "text" || first.printFrame || first.noteRef || first.noteLabel || first.printChoice) return;
  const offset = first.text.search(/\S/u);
  if (block.print?.mathRuns?.some(run => run.inline === index && run.start <= offset && offset < run.end)) return;
  const character = (graphemes ??= new Intl.Segmenter()).segment(first.text).containing(offset)?.segment;
  if (!character) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest(".chalk-word-marker")) continue;
    const start = node.data.search(/\S/u);
    if (start < 0) continue;
    if (!node.data.startsWith(character, start)) return;
    const mark = document.createElement("span");
    mark.dataset.eeDropCap = "";
    if (cap.font) setTextStyle(mark, cap.font, true);
    const height = cap.lines * pitch;
    const size = Math.max(pitch, height - (block.print?.leading ?? 0));
    Object.assign(mark.style, {
      cssFloat: "left", fontSize: size + "px", letterSpacing: "0", textIndent: "0",
      lineHeight: height + "px", height: (height - .25) + "px", marginRight: cap.gap + "px",
      marginLeft: (cap.ignoreIndent ? 0 : block.style.indent ?? 0) + "px",
    });
    el.style.textIndent = "0";
    if (cap.separate) el.style.display = "flow-root";
    // Even a one-character paragraph has a first line.
    el.style.minHeight = pitch + "px";
    const glyph = start ? node.splitText(start) : node;
    if (glyph.length > character.length) glyph.splitText(character.length);
    glyph.replaceWith(mark);
    mark.append(glyph);
    return;
  }
}
