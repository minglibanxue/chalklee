import type { NodeViewRenderer } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { arrangedSubquestions, canSplitQuestionParts, groupSubquestionColumns, isSubquestionColumns, SUBQUESTION_COLUMNS, SUBQUESTION_GAP_PT, subquestionLineFits, subquestionRows, type SubquestionColumns } from "../../../shared/document/subquestionColumns";
import { projectChalkLeeGroupSolutions, restoreChalkLeeGroupSolutions } from "./groupSolutionContent";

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
    group = state.schema.nodeFromJSON(projectChalkLeeGroupSolutions(arranged as never, used));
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
      else { delete dom.dataset.subColumns; delete dom.dataset.subFit; delete dom.dataset.subRowsOverflow; }
    }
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

/**
 * Chooses how many subquestions really go to a row: as many as the teacher asked for, or fewer where a formula or a
 * picture is wider than its column, or words would run on in a narrow one. Reckoned from the widths of what they hold,
 * not from how it is laid out now, so measuring again gives the same.
 */
export function fitChalkLeeSubquestionColumns(content: HTMLElement, scale: number): boolean {
  const changes: { list: HTMLElement; fit: string }[] = [];
  for (const list of content.querySelectorAll<HTMLElement>(ARRANGED)) {
    const wanted = Number(list.dataset.subColumns), width = widthOf(list) / scale;
    if (!width) continue;
    const gap = SUBQUESTION_GAP_PT * 4 / 3;
    const node = listNodes.get(list);
    const parts = partsOf(list).map((part, index) => {
      const outer = widthOf(part) / scale;
      let whole = 0, beside = 0;
      const lines: number[] = [];
      for (const block of part.querySelectorAll<HTMLElement>("p, [data-chalklee-block-math]")) {
        // The number stands in the paragraph's padding.
        const inner = widthOf(block) / scale - sidesOf(block, "padding");
        if (inner <= 0 || block.closest("td, th, [data-chalklee-option]")) continue;
        beside = Math.max(beside, outer - inner);
        let line = 0;
        for (const formula of block.querySelectorAll<HTMLElement>(".chalklee-math-render")) {
          const pieces = formula.hasAttribute("data-broken") ? Array.from(formula.querySelectorAll<HTMLElement>(":scope > .chalklee-math-piece")) : [formula];
          const around = formula.parentElement?.matches(".chalklee-math-node") ? sidesOf(formula.parentElement, "padding") : 0;
          const natural = pieces.reduce((sum, piece) => sum + piece.getBoundingClientRect().width / scale / (Number(piece.style.zoom) || 1), around);
          whole = Math.max(whole, natural);
          line += natural;
        }
        if (wanted > 2) {
          const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: text => text.parentElement?.closest("[data-chalklee-inline-math], [data-chalklee-block-math], [data-chalklee-blank], [data-chalklee-option]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
          const range = document.createRange();
          for (let text = walker.nextNode(); text; text = walker.nextNode()) {
            range.selectNodeContents(text);
            for (const rect of range.getClientRects()) line += rect.width / scale;
          }
          for (const blank of block.querySelectorAll("[data-chalklee-blank]")) line += blank.getBoundingClientRect().width / scale + sidesOf(blank, "margin");
          lines.push(line);
        }
      }
      node?.maybeChild(index)?.descendants(child => {
        if (child.type.name === "image" || child.type.name === "imageInline") whole = Math.max(whole, (Number(child.attrs.widthPt) || 0) * 4 / 3);
        return child.type.name !== "table";
      });
      return { whole, lines, beside };
    });
    let fit = wanted;
    for (; fit > 1; fit--) {
      const column = (width - gap * (fit - 1)) / fit;
      if (parts.every(part => part.whole <= column - part.beside + .5 && (fit <= 2 || part.lines.every(line => subquestionLineFits(line, column - part.beside - 1))))) break;
    }
    if (list.dataset.subFit !== String(fit)) changes.push({ list, fit: String(fit) });
  }
  for (const { list, fit } of changes) list.dataset.subFit = fit;
  return changes.length > 0;
}

/** The same for a question off the paper, on a card or the board, drawn at its size by a transform. */
export function fitChalkLeeSubquestionColumnsIn(host: HTMLElement) {
  if (host.offsetWidth && host.querySelector(ARRANGED)) fitChalkLeeSubquestionColumns(host, host.getBoundingClientRect().width / host.offsetWidth);
}

/** The subquestions set side by side, row by row; none for a list set one under another. */
export function chalkLeeSubquestionRowElements(list: HTMLElement): HTMLElement[][] {
  const columns = Number(list.dataset.subFit) || 1;
  if (columns < 2 || list.dataset.subRowsOverflow === "true") return [];
  return subquestionRows(partsOf(list).filter(part => part.getClientRects().length), columns);
}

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
  return list.children.map(child => String(child.attrs.id)).filter(id => id !== String(own));
}
