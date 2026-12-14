import type { ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

type Node = { type: string; attrs?: Record<string, any>; content?: Node[]; text?: string };

/** A figure's caption read alone: "图 1-7", "图2", "图（3）". */
const CAPTION = /^图\s*[（(]?\s*(\d{1,3}(?:\s*[-–—－.．]\s*\d{1,3})?)\s*[)）]?$/;
const label = (text: string) => text.replace(/\s/g, "").replace(/[–—－]/g, "-").replace(/．/g, ".");
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const picture = (node: Node) => node.type === "image" || node.type === "paragraph" && !!node.content?.some(child => child.type === "imageInline")
  && node.content.every(child => child.type === "imageInline" || child.type === "hardBreak" || child.type === "text" && !child.text?.trim());

/**
 * A figure the stem names ("观察图1-7"), printed where the page went on after the question's analysis began, as at the top of
 * the next page, is read in the analysis or answer: it goes to the end of the stem, its caption with it. A figure the stem
 * does not name stays, as the figures of a solution do ("分别如图1-8").
 */
export function moveNamedFiguresToStems(document: ChalkLeeDocument): void {
  const visit = (node: Node) => {
    if (node.type === "question") settle(node);
    node.content?.forEach(visit);
  };
  visit(document.content as Node);
}

function settle(question: Node) {
  const stem = question.content?.find(region => region.type === "questionStem");
  if (!stem?.content) return;
  const said = label(importText(stem));
  const shown = new Set(stem.content.flatMap(block => { const match = block.type === "paragraph" && importText(block).trim().match(CAPTION); return match ? [label(match[1])] : []; }));
  for (const region of question.content!.filter(part => part.type === "questionAnalysis" || part.type === "questionAnswer")) {
    const blocks = region.content ?? [];
    for (let at = 0; at < blocks.length; at++) {
      const match = blocks[at].type === "paragraph" && importText(blocks[at]).trim().match(CAPTION);
      if (!match) continue;
      const name = label(match[1]);
      if (shown.has(name) || !new RegExp(`图${escaped(name)}(?![\\d.-])`).test(said)) continue;
      let from = at;
      while (from > 0 && picture(blocks[from - 1])) from--;
      if (from === at) continue;
      stem.content.push(...blocks.splice(from, at - from + 1));
      shown.add(name);
      at = from - 1;
    }
  }
  question.content = question.content!.filter(part => !(part.type === "questionAnalysis" || part.type === "questionAnswer") || part.content?.length);
}
