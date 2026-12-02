import type { ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";

/** Its letters and digits: a line such as "H—1 C—12" is read as words one time and as a formula, "\mathrm{H} - 1", the next. */
const titleOf = (block: ChalkLeeBlockNode) => importText(block).replace(/\\[a-zA-Z]+/g, " ").normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");

/** Nothing but words, or nothing at all: no picture, blank or table. */
const onlyWords = (block: ChalkLeeBlockNode) => block.type === "blockMath" || ["heading", "paragraph"].includes(block.type)
  && ((block as { content?: { type: string }[] }).content ?? []).every(node => node.type === "text" || node.type === "mathInline");

/** "【1~3题答案】": nothing but whose answers or analyses come after it, which have gone to their questions. */
const ANSWERS_OF = /^【?\s*第?\s*\d{1,3}(?:\s*[~～\-–—、,，至]\s*\d{1,3})*\s*题\s*(?:答案|解析|详解)\s*】?$/;

/**
 * Takes out what comes after the last question and only repeats what the paper began with. An answer key can begin with
 * the paper's own titles, its time and score, and no "参考答案"; once its answers are with their questions, these stand
 * alone at the end. They go together where all of them were printed before the first question, or only name answers. Otherwise only titles
 * go, where nothing else is there they could be the titles of. The formulas taken out are given back with how many
 * times, for they are not missing: told that they were, the model put the ending back as a table.
 */
export function dropRepeatedEndings(document: ChalkLeeDocument): Map<string, number> {
  const blocks = document.content.content as ChalkLeeBlockNode[];
  const last = blocks.findLastIndex(block => block.type === "question" || block.type === "questionGroup");
  const ending = blocks.slice(last + 1);
  const formulas = new Map<string, number>();
  if (last < 0 || !ending.length || !ending.every(onlyWords)) return formulas;
  const first = blocks.findIndex(block => block.type === "question" || block.type === "questionGroup");
  const titles = new Set(blocks.slice(0, last).filter(block => block.type === "heading").map(titleOf));
  const front = new Set(blocks.slice(0, first).filter(onlyWords).map(titleOf));
  const there = (block: ChalkLeeBlockNode) => !titleOf(block) || front.has(titleOf(block)) || ANSWERS_OF.test(importText(block).trim()) || block.type === "heading" && titles.has(titleOf(block));
  const gone = ending.every(there) ? ending : ending.every(block => block.type === "heading") ? ending.filter(block => titleOf(block) && there(block)) : [];
  const repeated = new Set(gone.map(block => block.attrs.id));
  const visit = (node: any): void => {
    if (["mathInline", "blockMath"].includes(node.type)) formulas.set(node.attrs.latex, (formulas.get(node.attrs.latex) ?? 0) + 1);
    node.content?.forEach(visit);
  };
  gone.forEach(visit);
  if (!repeated.size) return formulas;
  document.content.content = blocks.filter(block => !repeated.has(block.attrs.id)) as typeof document.content.content;
  if (document.provenance?.anchors) document.provenance.anchors = document.provenance.anchors.filter(anchor => !repeated.has(anchor.nodeId));
  return formulas;
}
