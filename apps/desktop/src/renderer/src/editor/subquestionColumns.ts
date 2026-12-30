import type { NodeViewRenderer } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { arrangedSubquestions, canSplitQuestionParts, groupSubquestionColumns, groupSubquestionsBesideStem, isSubquestionColumns, SUBQUESTION_COLUMNS, SUBQUESTION_GAP_PT, SUBQUESTION_STEM_GAP_PT, SUBQUESTION_STEM_SHARE, subquestionColumnWidths, subquestionRows, subquestionRuns, type SubquestionColumns, type SubquestionWidths } from "../../../shared/document/subquestionColumns";
import { chalkLeeSolutionsUnderEach, projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";

/** 小题排列 by the names its menu and the question's properties give it. */
export const CHALKLEE_SUBQUESTION_LAYOUTS = SUBQUESTION_COLUMNS.map(columns => ({ value: columns, label: `每行${["一", "两", "三", "四"][columns - 1]}个` }));

/**
 * What 小题排列 can do with a question: the columns its subquestions are set in, `written` when it has its parts written
 * on in its stem, which arranging makes subquestions of, or null when there is nothing to arrange.
 */
export function chalkLeeSubquestionLayoutOf(question: ProseMirrorNode): SubquestionColumns | "written" | null {
  if (question.type.name === "questionGroup") return groupSubquestionColumns(question.toJSON());
  return question.type.name === "question" && canSplitQuestionParts(question.toJSON()) ? "written" : null;
}

/** Where a short stem stands to subquestions set side by side, as the menus name it. */
export const CHALKLEE_SUBQUESTION_STEMS = [{ beside: false, label: "单独一行" }, { beside: true, label: "与小题同行" }] as const;

/** The choices stay as requested, even when this column only has room for a narrower arrangement. */
export function chalkLeeSubquestionFitNote({ layout, fit, besideStem, shownBesideStem }: {
  layout: number | "written";
  fit: number | null;
  besideStem: boolean | null;
  shownBesideStem?: boolean;
}) {
  if (!fit || layout === "written" || layout < 2) return "";
  const rows = fit < layout ? CHALKLEE_SUBQUESTION_LAYOUTS[fit - 1]?.label : "";
  const separate = besideStem && !shownBesideStem ? "题干单独一行" : "";
  const actual = [rows, separate].filter(Boolean).join("，");
  return actual ? `当前${actual}` : "";
}

/** Whether the first row of subquestions goes on the line of the question's stem; null where that is not to be chosen. */
export const chalkLeeSubquestionsBesideStem = (question: ProseMirrorNode): boolean | null =>
  question.type.name === "questionGroup" ? groupSubquestionsBesideStem(question.toJSON()) : null;

/** Puts the first row of subquestions on the line of the stem of the question at `position`, or below it. */
export function chalkLeeSubquestionStemTransaction(state: EditorState, position: number, beside: boolean): Transaction | null {
  const question = state.doc.nodeAt(position), now = question && chalkLeeSubquestionsBesideStem(question);
  if (!question || now === null || now === beside) return null;
  let list = -1;
  question.forEach((child, offset) => { if (child.type.name === "subQuestionList") list = position + 1 + offset; });
  return state.tr.setNodeAttribute(list, "besideStem", beside || null);
}

/**
 * Enter between a stem and the first subquestion on its line starts the subquestions on a line of their own, and
 * Backspace before the first takes them back up, as between any words and the next. An empty first subquestion stays
 * where it is, or clearing one would move the row. `shown` tells of a list whether it is on the stem's line now: where
 * the stem already has its own, Enter adds a line to it as elsewhere.
 */
export function chalkLeeStemLineKeyTransaction(state: EditorState, key: "Enter" | "Backspace", shown: (list: number) => boolean): Transaction | null {
  const { selection } = state, caret = selection.$from;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  let depth = caret.depth;
  while (depth > 0 && caret.node(depth).type.name !== "questionGroup") depth--;
  if (!depth || chalkLeeSubquestionsBesideStem(caret.node(depth)) !== (key === "Enter")) return null;
  let list = -1;
  caret.node(depth).forEach((child, offset) => { if (child.type.name === "subQuestionList") list = caret.start(depth) + offset; });
  const first = TextSelection.findFrom(state.doc.resolve(list + 1), 1, true);
  if (!first) return null;
  const before = caret.pos === first.from;
  const after = caret.node(depth + 1).type.name === "questionMaterial" && caret.parentOffset === caret.parent.content.size;
  if (key === "Enter" ? !(before || after) || !shown(list) : !before || !caret.parent.content.size) return null;
  const transaction = chalkLeeSubquestionStemTransaction(state, caret.before(depth), key === "Backspace");
  return transaction && transaction.setSelection(TextSelection.create(transaction.doc, first.from));
}

const newId = () => `node_${crypto.randomUUID()}`;

/** Sets how many subquestions of the question at `position` go to a row, as one undoable step; null when nothing changes. */
export function chalkLeeSubquestionLayoutTransaction(state: EditorState, position: number, columns: SubquestionColumns): Transaction | null {
  const question = state.doc.nodeAt(position), now = question && chalkLeeSubquestionLayoutOf(question);
  if (!question || !now || now === columns) return null;
  if (now !== "written") {
    let list = -1;
    question.forEach((child, offset) => { if (child.type.name === "subQuestionList") list = position + 1 + offset; });
    return list < 0 ? null : state.tr.setNodeAttribute(list, "columns", columns > 1 ? columns : null);
  }
  const arranged = arrangedSubquestions(restoreChalkLeeGroupSolutions(question.toJSON()), columns, newId);
  if (!arranged) return null;
  let group: ProseMirrorNode;
  try {
    const used = new Set<string>();
    state.doc.descendants((node, at) => {
      if (at === position) return false;
      if (typeof node.attrs.id === "string") used.add(node.attrs.id);
      return true;
    });
    group = state.schema.nodeFromJSON(projectChalkLeeGroupSolutions(arranged as never, used, chalkLeeSolutionsUnderEach(state.doc.attrs.runtimeLayout)));
    group.check();
  } catch {
    return null;
  }
  const transaction = state.tr.replaceWith(position, position + question.nodeSize, group);
  return transaction.setSelection(TextSelection.near(transaction.doc.resolve(position + 1)));
}

const listNodes = new WeakMap<Element, ProseMirrorNode>();

/** The list keeps its element while its columns change, so the subquestions in it are not drawn anew. */
export const chalkLeeSubquestionListView: NodeViewRenderer = ({ node }) => {
  const dom = document.createElement("section");
  dom.dataset.chalkleeSubquestions = "";
  let shown: ProseMirrorNode["attrs"] | undefined;
  const sync = (next: ProseMirrorNode) => {
    listNodes.set(dom, next);
    if (next.attrs === shown) return;
    const columns = isSubquestionColumns(next.attrs.columns) && next.attrs.columns > 1 ? String(next.attrs.columns) : undefined;
    if (next.attrs.id == null) delete dom.dataset.nodeId; else dom.dataset.nodeId = String(next.attrs.id);
    if (columns !== dom.dataset.subColumns) {
      if (columns) { dom.dataset.subColumns = columns; dom.dataset.subFit = columns; }
      else { delete dom.dataset.subColumns; delete dom.dataset.subFit; delete dom.dataset.subUneven; delete dom.dataset.subRowsOverflow; }
    }
    // Whether it really goes beside the stem is measured with how many fit.
    if (next.attrs.besideStem) dom.dataset.subBesideStem = "";
    else { delete dom.dataset.subBesideStem; delete dom.dataset.subBeside; }
    shown = next.attrs;
  };
  sync(node);
  return {
    dom, contentDOM: dom,
    update(next: ProseMirrorNode) {
      if (next.type !== node.type) return false;
      sync(next);
      return true;
    },
    // How many fit and how pages break are measured on the paper, not edits.
    ignoreMutation: mutation => mutation.type === "attributes" && mutation.target === dom
  };
};

const ARRANGED = "[data-chalklee-subquestions][data-sub-columns]";
const partsOf = (list: Element) => Array.from(list.children).filter((child): child is HTMLElement => child.matches(".node-question"));

/** A box that goes on in the paper's next column spans both of them; each piece of it is one column wide. */
const widthOf = (element: Element) => element.getClientRects()[0]?.width ?? 0;
const sidesOf = (element: Element, side: "padding" | "margin") => {
  const style = getComputedStyle(element);
  return (parseFloat(style.getPropertyValue(`${side}-left`)) || 0) + (parseFloat(style.getPropertyValue(`${side}-right`)) || 0);
};

/** How wide a paragraph would be on one line, and the widest formula in it. */
function lineWidths(block: HTMLElement, scale: number): { whole: number; line: number } {
  let whole = 0, line = 0;
  for (const formula of block.querySelectorAll<HTMLElement>(".chalklee-math-render")) {
    const pieces = formula.hasAttribute("data-broken") ? Array.from(formula.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece")) : [formula];
    const around = formula.parentElement?.matches(".chalklee-math-node") ? sidesOf(formula.parentElement, "padding") : 0;
    const natural = pieces.reduce((sum, piece) => sum + piece.getBoundingClientRect().width / scale / (Number(piece.style.zoom) || 1), around);
    whole = Math.max(whole, natural);
    line += natural;
  }
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: text => text.parentElement?.closest("[data-chalklee-inline-math], [data-chalklee-block-math], [data-chalklee-blank], [data-chalklee-option]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
  const range = document.createRange();
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    range.selectNodeContents(text);
    for (const rect of range.getClientRects()) line += rect.width / scale;
  }
  for (const blank of block.querySelectorAll("[data-chalklee-blank]")) line += blank.getBoundingClientRect().width / scale + sidesOf(blank, "margin");
  return { whole, line };
}

/**
 * How wide the stem over a list is where its first row is to go on the stem's line, its number with it; null where it
 * takes a line of its own. A picture the question's lines go around leaves them no even columns beside the stem.
 */
function stemBeside(list: HTMLElement, scale: number): number | null {
  if (list.dataset.subBesideStem === undefined || list.querySelector(':scope > [data-chalklee-region="material"]') || list.closest("[data-image-flow]")) return null;
  const stem = list.parentElement?.querySelector<HTMLElement>(":scope > [data-chalklee-region='material']");
  const blocks = Array.from(stem?.children ?? []).filter(child => !child.matches(".chalklee-page-gap, .ProseMirror-widget"));
  if (blocks.length !== 1 || !blocks[0].matches("p") || blocks[0].querySelector("[data-chalklee-image], [data-chalklee-blank], br:not(.ProseMirror-trailingBreak)")) return null;
  const { line } = lineWidths(blocks[0] as HTMLElement, scale);
  if (!line) return null;
  // The words start after the number, drawn before them, however wide it is.
  const range = document.createRange();
  range.selectNodeContents(blocks[0]);
  const words = Array.from(range.getClientRects()).find(rect => rect.width), start = blocks[0].getClientRects()[0];
  return line + (words && start ? Math.max(0, words.left - start.left) / scale : 0);
}

/**
 * Chooses how many subquestions really go to a row: as many as the teacher asked for, in columns of one width or, where
 * one is too long for that, each as wide as it needs; or fewer. Chooses too whether the first row has room on the stem's
 * line. Reckoned from the widths of what they hold, not from how it is laid out now, so measuring again gives the same.
 */
export function fitChalkLeeSubquestionColumns(content: HTMLElement, scale: number): boolean {
  const changes: { list: HTMLElement; look: Record<"subFit" | "subBeside" | "subUneven", string | undefined>; stem: number }[] = [];
  for (const list of content.querySelectorAll<HTMLElement>(ARRANGED)) {
    // Beside its stem the list is narrower than the question it is in, which gives it its width.
    const wanted = Number(list.dataset.subColumns), width = widthOf(list.dataset.subBeside && list.parentElement || list) / scale;
    if (!width) continue;
    // Labels hung to the left of each column take the room between them, as far as the columns stand in from the margin.
    const hangs = list.closest('.chalklee-paper[data-solution-labels="number"][data-solutions-under="each"][data-sub-indent="true"]') !== null;
    const gap = Math.max(SUBQUESTION_GAP_PT * 4 / 3, hangs ? parseFloat(getComputedStyle(list).marginInlineStart) || 0 : 0);
    const questions = listNodes.get(list)?.children.flatMap((child, index, children) => child.type.name === "question"
      ? [{ child, startsRow: children[index - 1]?.type.name === "questionMaterial" }] : []);
    let beside = 0;
    const parts = partsOf(list).map((part, index): SubquestionWidths => {
      const outer = widthOf(part) / scale;
      let whole = 0;
      const lines: number[] = [];
      for (const block of part.querySelectorAll<HTMLElement>("p, [data-chalklee-block-math]")) {
        // The number stands in the paragraph's padding.
        const inner = widthOf(block) / scale - sidesOf(block, "padding");
        if (inner <= 0 || block.closest("td, th, [data-chalklee-option]")) continue;
        beside = Math.max(beside, outer - inner);
        const own = lineWidths(block, scale);
        whole = Math.max(whole, own.whole - .5);
        lines.push(own.line + 1);
      }
      questions?.[index]?.child.descendants(child => {
        if (child.type.name === "image" || child.type.name === "imageInline") whole = Math.max(whole, (Number(child.attrs.widthPt) || 0) * 4 / 3);
        return child.type.name !== "table";
      });
      return { whole, lines, startsRow: questions?.[index]?.startsRow, fills: Boolean(part.querySelector("table, [data-chalklee-option]")) };
    });
    const holds = (columns: number, room: number, below?: readonly number[]) => subquestionColumnWidths(parts, columns, room, gap, beside, below);
    let fit = wanted, columns = holds(fit, width);
    while (!columns && --fit > 1) columns = holds(fit, width);
    // As many to a row as below the stem, or it keeps its own line: the teacher asked for the columns first.
    const stem = fit > 1 ? stemBeside(list, scale) : null;
    const onLine = stem !== null && stem <= width * SUBQUESTION_STEM_SHARE ? holds(fit, width - stem - SUBQUESTION_STEM_GAP_PT * 4 / 3, columns?.widths) : null;
    const look = { subFit: String(fit), subBeside: onLine ? "true" : undefined, subUneven: (onLine ?? columns)?.even === false ? "true" : undefined };
    const stemPx = onLine ? Math.round(stem!) : 0;
    if (Object.entries(look).some(([name, value]) => list.dataset[name] !== value) || onLine && list.style.getPropertyValue("--chalklee-sub-stem") !== `${stemPx}px`) changes.push({ list, look, stem: stemPx });
  }
  for (const { list, look, stem } of changes) {
    for (const [name, value] of Object.entries(look)) if (value) list.dataset[name] = value; else delete list.dataset[name];
    if (stem) list.style.setProperty("--chalklee-sub-stem", `${stem}px`); else list.style.removeProperty("--chalklee-sub-stem");
  }
  return changes.length > 0;
}

/** The same for a question off the paper, on a card or the board, drawn at its size by a transform. */
export function fitChalkLeeSubquestionColumnsIn(host: HTMLElement) {
  if (!host.offsetWidth || !host.querySelector(ARRANGED)) return;
  const scale = host.getBoundingClientRect().width / host.offsetWidth;
  fitChalkLeeSubquestionColumns(host, scale);
  alignSubquestionLines(host.querySelectorAll<HTMLElement>(ARRANGED), scale);
}

/** The subquestions set side by side, row by row; none for a list set one under another. */
export function chalkLeeSubquestionRowElements(list: HTMLElement): HTMLElement[][] {
  const columns = Number(list.dataset.subFit) || 1;
  if (columns < 2 || list.dataset.subRowsOverflow === "true") return [];
  const visible = Array.from(list.children).filter((child): child is HTMLElement =>
    child.matches('.node-question, [data-chalklee-region="material"]') && !!child.getClientRects().length);
  return subquestionRuns(visible, item => !item.matches(".node-question")).flatMap(run => Array.isArray(run) ? subquestionRows(run, columns) : []);
}

/** The writing area of a subquestion, independent of its stem and options. */
export const subquestionLines = (part: HTMLElement) => part.querySelector<HTMLElement>(
  '[data-node-view-content-react] > .node-answerLines, [data-chalklee-region="stem"] > .node-answerLines:last-child'
);

/** Keep the first baselines aligned by the grid. Fractions or wrapped stems can end at different heights below it. */
function alignSubquestionLines(lists: Iterable<HTMLElement>, scale: number) {
  if (!scale) return;
  const property = "--chalklee-sub-lines-offset";
  const changes: { part: HTMLElement; offset: number }[] = [];
  for (const list of lists) {
    for (const row of chalkLeeSubquestionRowElements(list)) {
      const parts = row.map(part => {
        const lines = subquestionLines(part), previous = parseFloat(part.style.getPropertyValue(property)) || 0;
        const rect = lines?.getBoundingClientRect();
        return { part, previous, top: rect?.height ? rect.top / scale - previous : null };
      });
      const start = Math.max(...parts.map(({ top }) => top ?? -Infinity));
      for (const { part, previous, top } of parts) {
        const offset = top === null ? 0 : Math.round((start - top) * 64) / 64;
        if (Math.abs(offset - previous) > .02) changes.push({ part, offset });
      }
    }
  }
  for (const { part, offset } of changes) {
    if (offset) part.style.setProperty(property, `${offset}px`);
    else part.style.removeProperty(property);
  }
}

/** Whether the first row stands on the line of the question's stem, on the paper as it is now. */
export const chalkLeeSubquestionsShownBesideStem = (list: HTMLElement) =>
  list.dataset.subBeside === "true" && chalkLeeSubquestionRowElements(list).length > 0;

/** The foot of a row: the lowest of its subquestions with the room under it. */
export const chalkLeeSubquestionRowBottom = (row: readonly HTMLElement[], scale: number) => Math.max(...row.map(part =>
  part.getBoundingClientRect().bottom + (part.hasAttribute("data-question-room") ? (parseFloat(getComputedStyle(part).marginBottom) || 0) * scale : 0)));

/**
 * A row goes to the next page whole. One too high for a page, as with a picture and much room, cannot: its list is set
 * one under another, which breaks as any other. Judged without that, or the paper would turn from one to the other.
 */
export function syncChalkLeeSubquestionRows(content: HTMLElement, scale: number, contentHeight: number) {
  const lists = Array.from(content.querySelectorAll<HTMLElement>(ARRANGED));
  if (!lists.length) return;
  const before = lists.map(list => list.dataset.subRowsOverflow);
  for (const list of lists) if (list.dataset.subRowsOverflow) delete list.dataset.subRowsOverflow;
  alignSubquestionLines(lists, scale);
  const overflow = lists.map(list => chalkLeeSubquestionRowElements(list).some(row => {
    const gaps = Math.max(...row.map(part => Array.from(part.querySelectorAll(".chalklee-page-gap")).reduce((sum, gap) => sum + gap.getBoundingClientRect().height, 0)));
    return (chalkLeeSubquestionRowBottom(row, scale) - Math.min(...row.map(part => part.getBoundingClientRect().top)) - gaps) / scale > contentHeight + .5;
  }));
  lists.forEach((list, index) => { if (overflow[index]) list.dataset.subRowsOverflow = "true"; else if (before[index]) delete list.dataset.subRowsOverflow; });
}

/** How many rows of its list, on the page the last of them is on, end with the row this subquestion is in; 1 where it is in none. */
export function chalkLeeSubquestionRowsAbove(host: HTMLElement, pageTop: number): number {
  const list = host.parentElement;
  if (!list?.matches(ARRANGED)) return 1;
  const rows = chalkLeeSubquestionRowElements(list), alone = rows.length ? rows : partsOf(list).map(part => [part]);
  const at = alone.findIndex(row => row.includes(host));
  return Math.max(1, alone.slice(0, at + 1).filter(row => row[0].getBoundingClientRect().bottom > pageTop).length);
}

/** The subquestion above this one on the paper, in its own column where they are set side by side. */
export function chalkLeeBlockAbove(block: Element): Element | null {
  const list = block.parentElement;
  const rows = list instanceof HTMLElement && list.matches(ARRANGED) && block.matches(".node-question") ? chalkLeeSubquestionRowElements(list) : [];
  if (!rows.length) return block.previousElementSibling;
  const row = rows.findIndex(parts => parts.includes(block as HTMLElement));
  return rows[row - 1]?.[rows[row].indexOf(block as HTMLElement)] ?? null;
}

/**
 * The other subquestions of a list the teacher set in columns, for room to be given to them all alike: what is left
 * under one is what its row and the rows under it leave.
 */
export function chalkLeeArrangedWith(doc: ProseMirrorNode, position: number): string[] {
  const { parent: list } = doc.resolve(position);
  if (list.type.name !== "subQuestionList" || !(Number(list.attrs.columns) > 1)) return [];
  const own = doc.nodeAt(position)?.attrs.id;
  return list.children.filter(child => child.type.name === "question").map(child => String(child.attrs.id)).filter(id => id !== String(own));
}
