import { chalkLeeSvgWithText, type ChalkLeeSvgLabel, type ChalkLeeSvgMathBox } from "@chalklee/format";
import { drawMathLabel } from "@chalklee/word";
import { mathElements } from "./docxMath";

/** Place an edited expression in its original frame. The rest of a diagram never reflows. */
function typeset(latex: string, box: ChalkLeeSvgMathBox) {
  try {
    let node = mathElements(latex)[0];
    while (node && ["span", "math", "semantics"].includes(node.name)) node = node.children[0];
    if (!node) return;
    const label = drawMathLabel(node, box.size, box.color);
    const height = label.above + label.below;
    if (label.width <= 0 || height <= 0 || !label.svg) return;
    const k = Math.min(1, box.width / label.width || 1, (box.above + box.below) / height || 1);
    const x = (box.width - k * label.width) / 2;
    const y = (box.below - box.above - k * (label.below - label.above)) / 2;
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + k + ')">' + label.svg + "</g>";
  } catch {
    // An unfinished expression remains legible as its editable source.
    return;
  }
}

export function imageSvgWithText(svg: string, labels: readonly ChalkLeeSvgLabel[]): string {
  return chalkLeeSvgWithText(svg, labels, typeset);
}
