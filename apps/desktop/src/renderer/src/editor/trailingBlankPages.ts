import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import type { ChalkLeePaginationBreak } from "./pagination";

type BlankLines = { from: number; to: number };

/** The empty paragraphs the paper ends in, before the solutions collected there for output. */
export function chalkLeeTrailingBlankLines(doc: Node): BlankLines | null {
  let index = doc.childCount, to = doc.content.size;
  while (index && (doc.child(index - 1).type.name === "outputAppendix" || doc.child(index - 1).attrs.runtimeAuto === true)) {
    to -= doc.child(--index).nodeSize;
  }
  let from = to;
  while (index) {
    const node = doc.child(index - 1);
    let blank = node.type.name === "paragraph" && !node.attrs.listType && !node.textContent.trim();
    node.forEach(child => { blank &&= child.isText || child.type.name === "hardBreak"; });
    if (!blank) break;
    from -= node.nodeSize;
    index--;
  }
  return from < to ? { from, to } : null;
}

/**
 * Page breaks without the sheets that would hold only the empty lines at the end of the paper. Those lines run on
 * into the margin of the last written page. A page asked for there, by a page break or a style, stays. Collected
 * solutions then follow the last written page: `roomPx` is how far the lines can run past it before they would move them.
 */
export function withoutChalkLeeBlankPages(
  doc: Node, breaks: ChalkLeePaginationBreak[], lines: BlankLines | null, roomPx: number
): ChalkLeePaginationBreak[] {
  if (!lines) return breaks;
  // A line that ran over breaks inside its paragraph; a requested page begins before one.
  const overflows = ({ pos }: ChalkLeePaginationBreak) => pos > lines.from && pos < lines.to && doc.resolve(pos).depth > 0;
  let end = breaks.length;
  while (end && breaks[end - 1].pos >= lines.to) end--;
  let first = end;
  while (first && overflows(breaks[first - 1])) first--;
  if (first === end) return breaks;
  const next = breaks[end];
  if (!next) return breaks.slice(0, first);
  const fillPx = breaks[first].startPx + breaks[first].fillPx - next.startPx;
  return fillPx < -roomPx ? breaks : [...breaks.slice(0, first), { ...next, fillPx }, ...breaks.slice(end + 1)];
}

type BlankPages = { found: boolean; shown: boolean; output: boolean };
const states = new WeakMap<Editor, BlankPages>();

function blankPages(editor: Editor) {
  let state = states.get(editor);
  if (!state) {
    states.set(editor, state = { found: false, shown: false, output: false });
    editor.on("selectionUpdate", () => refresh(editor));
  }
  return state;
}

/** The caret never stands in a page's foot: while it is on these lines they have their page. */
function wanted(editor: Editor, state: BlankPages) {
  const { $head } = editor.state.selection;
  const lines = state.output || $head.depth !== 1 ? null : chalkLeeTrailingBlankLines(editor.state.doc);
  return Boolean(lines && $head.pos > lines.from && $head.pos < lines.to);
}

function refresh(editor: Editor) {
  const paper = editor.isDestroyed ? null : editor.view.dom.closest(".chalklee-paper");
  if (!paper || !chalkLeeBlankPagesChanged(editor)) return;
  // The caret goes to the top of a page that is not there yet: bring it into view once the sheet is drawn.
  if (!states.get(editor)!.shown) paper.addEventListener("chalklee:pagination-change", () => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!editor.isDestroyed && chalkLeeBlankPagesShown(editor)) editor.commands.scrollIntoView();
    }));
  }, { once: true });
  paper.dispatchEvent(new Event("chalklee:full-layout"));
}

/** The pages to lay out, given those with and without the sheets of empty lines at the end. */
export function chooseChalkLeeBlankPages<T>(editor: Editor, all: T, written: T): T {
  if (written === all && !states.has(editor)) return all;
  const state = blankPages(editor);
  state.found = written !== all;
  state.shown = state.found && wanted(editor, state);
  editor.view.dom.closest(".chalklee-paper-viewport")?.toggleAttribute("data-blank-lines-run-over", state.found && !state.shown);
  return state.shown ? all : written;
}

export function chalkLeeBlankPagesShown(editor: Editor) {
  return states.get(editor)?.shown ?? false;
}

/** Whether the empty lines at the end should now be laid out otherwise than they are. */
export function chalkLeeBlankPagesChanged(editor: Editor) {
  const state = states.get(editor);
  return Boolean(state?.found && wanted(editor, state) !== state.shown);
}

/** Printing and export leave these sheets out wherever the caret is. */
export function setChalkLeeBlankPageOutput(editor: Editor, output: boolean) {
  blankPages(editor).output = output;
  refresh(editor);
}
