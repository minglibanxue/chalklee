import { Fragment, type Node as PaperNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState } from "@tiptap/pm/state";
import { validateLatex } from "mathlive";
import { shownMathLatex } from "../../../shared/document/mathLatex";
import { hasIncompleteFractionOrRoot } from "../../../shared/latex/math";
import { sourceMath } from "../../../shared/markdown/math";

/** A formula on the clipboard or in selected words has to stand on its own. The field tolerates
 * unfinished groups while typing, but converting one here would hide part of the source. */
export function readableFormula(latex: string) {
  if (!latex.trim() || latex.includes("\ufffc") || /(?:[\^_]|\\)$/.test(latex)) return false;
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    if (latex[i] === "\\") i++;
    else if (latex[i] === "{") depth++;
    else if (latex[i] === "}" && --depth < 0) return false;
  }
  if (depth || hasIncompleteFractionOrRoot(latex)) return false;
  try { return validateLatex(shownMathLatex(latex)).length === 0; }
  catch { return false; }
}

function sourceFormulas(text: string) {
  if (!/\$|\\[([]/.test(text)) return [];
  const code = Array.from(text.matchAll(/`+[^`\n]*`+/g));
  return sourceMath(text).filter(({ from, to, latex }) =>
    !code.some(part => from < part.index + part[0].length && to > part.index)
    && !/[\r\n]/.test(latex) && readableFormula(latex));
}

type Replacement = { from: number; to: number; node: PaperNode };

/** Positions in the paragraph, including inline objects. A mark boundary can be inside the TeX,
 * but a picture, blank, hard break or existing formula cannot. */
function replacements(block: PaperNode, from = 0, to = block.content.size): Replacement[] {
  const { mathInline, blockMath, paragraph } = block.type.schema.nodes;
  if (!mathInline || !block.type.contentMatch.matchType(mathInline)) return [];
  const text = block.textBetween(0, block.content.size, "", "\ufffc");
  const found = sourceFormulas(text);
  return found.filter(hit => hit.from >= from && hit.to <= to).map(hit => {
    const { from, to, latex } = hit;
    if (blockMath && block.type === paragraph && !block.attrs.listType && !block.attrs.role && !block.attrs.knowledge
      && (text.startsWith("$$", from) || text.startsWith("\\[", from)) && !text.slice(0, from).trim() && !text.slice(to).trim()) {
      return { from: -1, to: block.content.size + 1, node: blockMath.create({ id: block.attrs.id, latex }) };
    }
    const marks = block.childAfter(from).node?.marks;
    return { from, to, node: mathInline.create({ latex }, null, marks) };
  });
}

/** For a newly recognized question or pasted paragraph, retain every untouched run and its marks. */
export function withSourceFormulas(node: PaperNode): PaperNode {
  if (node.isLeaf) return node;
  if (!node.isTextblock) {
    const children = node.children.map(withSourceFormulas);
    return children.every((child, i) => child === node.child(i)) ? node : node.copy(Fragment.fromArray(children));
  }
  const changes = replacements(node);
  if (!changes.length) return node;
  if (changes[0].from < 0) return changes[0].node;
  let at = 0;
  const parts: PaperNode[] = [];
  for (const change of changes) {
    parts.push(...node.content.cut(at, change.from).content, change.node);
    at = change.to;
  }
  return node.copy(Fragment.fromArray([...parts, ...node.content.cut(at).content]));
}

/** Only complete pairs covered by the selection. The margin needs just the first one. */
function selectedFormulas({ doc, selection }: EditorState, firstOnly: boolean) {
  const changes: Replacement[] = [];
  if (!(selection instanceof TextSelection) || selection.empty) return changes;
  doc.nodesBetween(selection.from, selection.to, (block, pos, parent) => {
    if (firstOnly && changes.length) return false;
    if (!block.isTextblock) return;
    const start = pos + 1;
    for (const hit of replacements(block, selection.from - start, selection.to - start)) {
      if (hit.from < 0 && !parent?.type.contentMatch.matchType(hit.node.type)) continue;
      changes.push({ from: start + hit.from, to: start + hit.to, node: hit.node });
      if (firstOnly) break;
    }
    return false;
  });
  return changes;
}

export function selectedFormulaPlace(state: EditorState) {
  const first = selectedFormulas(state, true)[0];
  if (!first) return null;
  return first.node.isBlock ? first.from : state.doc.resolve(first.from).before();
}

export function convertSelectedFormulas(state: EditorState) {
  const changes = selectedFormulas(state, false);
  if (!changes.length) return null;
  const tr = state.tr;
  for (const change of changes.reverse()) tr.replaceWith(change.from, change.to, change.node);
  return { transaction: tr, count: changes.length };
}
