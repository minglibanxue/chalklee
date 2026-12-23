import type { WordParagraph } from "../model";
import type { DrawingStyles } from "./drawing";
import { blankPitch, paperScale, paragraphLength } from "./metrics";
import { inkOpacity, printColor } from "./styles";

export type RowRule = NonNullable<WordParagraph["print"]>["rowRule"];

export function rowRule(styles: DrawingStyles | undefined, key?: number): RowRule {
  if (!styles || !key) return;
  const entry = styles.rowRules?.get(key);
  if (entry) return { color: printColor(entry.ink, styles), opacity: inkOpacity(entry.ink), dash: entry.dash };
}

/** An empty line in a drawing uses the same snapped pitch as an
 * empty body line. Work in paper units until the canvas is placed. */
export function emptyLinePitch(em: number, pitch: number, leading: number, font?: string) {
  const size = em * paperScale;
  return blankPitch(size, pitch * paperScale, paragraphLength(size, leading), font) / paperScale;
}

const patterns = [[], [2, 2], [6, 3], [8, 2, 2, 2], [8, 2, 2, 2, 2, 2], [16, 6, 8, 2, 2, 2]];
export const ruleWidth = 60;

export function rulePattern(dash: number, scale = 1) {
  return patterns[dash]?.map(n => n * ruleWidth * scale).join(" ");
}

export function ruledLine(rule: RowRule, x: number, width: number, y: number) {
  if (!rule) return "";
  const dash = rulePattern(rule.dash);
  return `<path d="M${x} ${y} L${x + width} ${y}" fill="none" stroke="${rule.color}" stroke-opacity="${rule.opacity}" stroke-width="${ruleWidth}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;
}

/** Reserve no inline space. Widths and vertical offsets can only be
 * resolved after the browser has shaped the line and placed floats. */
export function markRowRule(el: HTMLElement, rule: NonNullable<RowRule>) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.dataset.eeRowRule = "";
  el.style.position ||= "relative";
  Object.assign(svg.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "0",
    overflow: "visible", pointerEvents: "none" });
  const path = document.createElementNS(ns, "path");
  path.setAttribute("stroke", rule.color);
  path.setAttribute("stroke-opacity", String(rule.opacity));
  path.setAttribute("stroke-width", String(ruleWidth * paperScale));
  const dash = rulePattern(rule.dash, paperScale);
  if (dash) path.setAttribute("stroke-dasharray", dash);
  svg.append(path);
  el.append(svg);
}
