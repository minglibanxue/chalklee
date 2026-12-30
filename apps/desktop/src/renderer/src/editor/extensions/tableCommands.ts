import { Extension, type Editor } from "@tiptap/core";
import type { NodeViewProps } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, type Node as ProseMirrorNode, type Slice } from "@tiptap/pm/model";
import { Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap, __pastedCells, addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, deleteColumn, deleteRow, fixTables, goToNextCell, isInTable, mergeCells, selectedRect, splitCell, tableEditing, type Rect } from "@tiptap/pm/tables";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { chalkLeeHeldBlocks } from "../pastePlacement";
import { insertChalkLeeTableColumnWidth, removeChalkLeeTableColumnWidth, resizeChalkLeeTableRowHeight } from "../editing";
import { QuestionNumberStep } from "../questionNumberStep";
import { dispatchChalkLeeFreeAuthoringStatus } from "./authoringShared";

export type ChalkLeeTablePasteMatrix = {
  rows: string[][];
  rowCount: number;
  columnCount: number;
};

export type ChalkLeeTablePasteResult = {
  tableId: string | null;
  startRow: number;
  startColumn: number;
  rowCount: number;
  columnCount: number;
  addedRows: number;
  addedColumns: number;
};

const CHALKLEE_TABLE_PASTE_MAX_ROWS = 200;
const CHALKLEE_TABLE_PASTE_MAX_COLUMNS = 50;
const CHALKLEE_TABLE_PASTE_META = "chalkLeeTablePaste";

/** Parse only an actual rectangular TSV/newline grid. A single text segment and ragged rows fall through to normal paste. */
export function parseChalkLeeTablePaste(text: string): ChalkLeeTablePasteMatrix | null {
  if (!text || text.includes("\0")) return null;
  let normalized = text.replace(/\r\n?/g, "\n");
  if (normalized.endsWith("\n")) normalized = normalized.slice(0, -1);
  if (!normalized.includes("\t") && !normalized.includes("\n")) return null;
  const rows = normalized.split("\n").map((row) => row.split("\t"));
  const columnCount = rows[0]?.length ?? 0;
  if (!rows.length || !columnCount || rows.length > CHALKLEE_TABLE_PASTE_MAX_ROWS || columnCount > CHALKLEE_TABLE_PASTE_MAX_COLUMNS) return null;
  if (rows.some((row) => row.length !== columnCount) || !rows.some((row) => row.some((cell) => cell.length > 0))) return null;
  return { rows, rowCount: rows.length, columnCount };
}

/**
 * Replace cells from the current cell with a rectangular plain-text grid.
 * Simple tables grow to fit the grid; merged/row-spanning tables deliberately fall through to native paste.
 */
export function distributeChalkLeeTablePaste(
  state: EditorState,
  text: string,
  transaction: Transaction = state.tr
): ChalkLeeTablePasteResult | null {
  const matrix = parseChalkLeeTablePaste(text);
  if (!matrix) return null;
  if (state.selection instanceof CellSelection
    && state.selection.$anchorCell.pos !== state.selection.$headCell.pos) return null;

  let rect;
  try {
    rect = selectedRect(state);
  } catch {
    return null;
  }
  const table = rect.table;
  if (!table || table.type.name !== "table" || table.childCount === 0) return null;
  let hasMergedCell = false;
  table.descendants((child) => {
    if (child.type.name !== "tableCell") return;
    if (Number(child.attrs.colspan ?? 1) !== 1 || Number(child.attrs.rowspan ?? 1) !== 1) hasMergedCell = true;
  });
  if (hasMergedCell) return null;

  const schema = transaction.doc.type.schema;
  const paragraphType = schema.nodes.paragraph;
  const cellType = schema.nodes.tableCell;
  const rowType = schema.nodes.tableRow;
  if (!paragraphType || !cellType || !rowType) return null;

  const startRow = rect.top;
  const startColumn = rect.left;
  const sourceRowCount = table.childCount;
  const sourceColumnCount = table.firstChild?.childCount ?? 0;
  if (!sourceColumnCount || table.content.content.some((row) => row.childCount !== sourceColumnCount)) return null;
  const finalRowCount = Math.max(sourceRowCount, startRow + matrix.rowCount);
  const finalColumnCount = Math.max(sourceColumnCount, startColumn + matrix.columnCount);
  const id = () => `node_${crypto.randomUUID()}`;
  const paragraphForText = (value: string, sourceCell?: ProseMirrorNode, textAlign?: unknown) => {
    const sourceParagraph = sourceCell?.firstChild?.type.name === "paragraph" ? sourceCell.firstChild : null;
    const attributes = sourceParagraph ? sourceParagraph.attrs : { id: id(), ...(textAlign ? { textAlign } : {}) };
    return paragraphType.create(attributes, value ? schema.text(value) : undefined, sourceParagraph?.marks);
  };
  const cellForText = (value: string, sourceCell?: ProseMirrorNode, textAlign?: unknown) => cellType.create(
    sourceCell ? sourceCell.attrs : { id: id(), colspan: 1, rowspan: 1 },
    paragraphForText(value, sourceCell, textAlign),
    sourceCell?.marks
  );

  const rows: ProseMirrorNode[] = [];
  for (let rowIndex = 0; rowIndex < finalRowCount; rowIndex += 1) {
    const sourceRow = rowIndex < sourceRowCount ? table.child(rowIndex) : null;
    const cells: ProseMirrorNode[] = [];
    for (let columnIndex = 0; columnIndex < finalColumnCount; columnIndex += 1) {
      const sourceCell = sourceRow && columnIndex < sourceColumnCount ? sourceRow.child(columnIndex) : undefined;
      const pasteRow = rowIndex - startRow;
      const pasteColumn = columnIndex - startColumn;
      const pastedValue = matrix.rows[pasteRow]?.[pasteColumn];
      // Cells the paste adds line up like the cell above (or to the left), as added rows and columns do.
      const textAlign = sourceCell ? undefined
        : (rowIndex > 0 ? rows[rowIndex - 1].child(columnIndex) : cells[columnIndex - 1])?.firstChild?.attrs.textAlign;
      cells.push(pastedValue === undefined
        ? sourceCell ?? cellForText("", undefined, textAlign)
        : cellForText(pastedValue, sourceCell, textAlign));
    }
    rows.push(rowType.create(
      sourceRow ? sourceRow.attrs : { id: id(), heightPt: null, repeatAsHeader: null },
      cells,
      sourceRow?.marks
    ));
  }

  let columnWidthsPt: unknown = table.attrs.columnWidthsPt;
  for (let columnCount = sourceColumnCount; columnCount < finalColumnCount; columnCount += 1) {
    columnWidthsPt = insertChalkLeeTableColumnWidth(columnWidthsPt, columnCount, columnCount);
  }
  const nextTable = table.type.create({ ...table.attrs, columnWidthsPt }, rows, table.marks);
  const tablePosition = rect.tableStart - 1;
  transaction.replaceWith(tablePosition, tablePosition + table.nodeSize, nextTable);
  const nextMap = TableMap.get(nextTable);
  const activeCellPosition = tablePosition + 1 + nextMap.positionAt(startRow, startColumn, nextTable);
  transaction.setSelection(TextSelection.near(transaction.doc.resolve(activeCellPosition + 1), 1));
  const result: ChalkLeeTablePasteResult = {
    tableId: typeof table.attrs.id === "string" ? table.attrs.id : null,
    startRow,
    startColumn,
    rowCount: matrix.rowCount,
    columnCount: matrix.columnCount,
    addedRows: finalRowCount - sourceRowCount,
    addedColumns: finalColumnCount - sourceColumnCount
  };
  transaction.setMeta(CHALKLEE_TABLE_PASTE_META, result);
  return result;
}

export function handleChalkLeeTablePaste(
  view: Pick<EditorView, "state" | "dispatch">,
  event: Pick<ClipboardEvent, "clipboardData" | "preventDefault">
): boolean {
  const text = event.clipboardData?.getData("text/plain");
  if (!text) return false;
  const transaction = view.state.tr;
  if (!distributeChalkLeeTablePaste(view.state, text, transaction)) return false;
  event.preventDefault();
  view.dispatch(transaction.scrollIntoView());
  return true;
}

/** When thousands of question wrappers change together, comparing their old
 * and new siblings to discover tables is quadratic. Check the tables in the
 * current paper directly. The stock plugin still handles cell selections and
 * uses its normal repair path if it finds a malformed table. */
function paperTableEditing() {
  const editing = tableEditing();
  const append = editing.spec.appendTransaction!;
  return new Plugin({ ...editing.spec,
    props: { ...editing.spec.props, handlePaste(view, _event, slice) {
      const transaction = pasteChalkLeeCells(view.state, slice);
      if (transaction) view.dispatch(transaction.setMeta("paste", true).setMeta("uiEvent", "paste"));
      return Boolean(transaction);
    } },
    appendTransaction(transactions, previous, state) {
      const brought = (tr: Transaction) => tr.getMeta("paste") || tr.getMeta("uiEvent") === "drop";
      if (transactions.some(tr => brought(tr.getMeta("appendedTransaction") ?? tr))) {
        const repaired = fixTables(state) ?? pastedChalkLeeTables(state);
        if (repaired) return repaired;
      }
      const renumbered = transactions.some(tr => tr.steps.some(step => step instanceof QuestionNumberStep && step.changes.length >= 128));
      const checked = renumbered && !fixTables(state);
      return append.call(this, transactions, checked ? state : previous, state);
    }
  });
}

export const ChalkLeeTableKeyboardExtension = Extension.create({
  name: "chalkLeeTableKeyboard",
  addKeyboardShortcuts() {
    const clear = () => clearChalkLeeSelectedCells(this.editor.state, (transaction) => this.editor.view.dispatch(transaction.scrollIntoView()));
    // As in Word, Backspace removes whole rows, columns or the whole table once they are selected; Delete empties them.
    const remove = () => {
      const removed = deleteChalkLeeSelectedTableParts(this.editor);
      if (!removed) return clear();
      dispatchChalkLeeFreeAuthoringStatus(this.editor.view, "part-deleted", removed);
      return true;
    };
    return {
      Tab: () => moveBetweenTableCells(this.editor, 1),
      "Shift-Tab": () => moveBetweenTableCells(this.editor, -1),
      Backspace: remove,
      "Mod-Backspace": clear,
      Delete: clear,
      "Mod-Delete": clear
    };
  },
  addProseMirrorPlugins() {
    return [paperTableEditing(), new Plugin({
      key: new PluginKey("chalkLeeActiveTableCell"),
      appendTransaction(transactions, _previous, state) {
        if (!transactions.some((transaction) => transaction.selectionSet)) return null;
        if (transactions.some((transaction) => transaction.getMeta(CHALKLEE_TABLE_EXACT_SELECTION))) return null;
        const whole = wholeChalkLeeCellSelection(state.selection);
        return whole ? state.tr.setSelection(whole) : null;
      },
      props: {
        handlePaste(view, event) {
          return handleChalkLeeTablePaste(view, event);
        },
        handleDOMEvents: {
          // Cutting cells copies them as usual, then empties them the way Delete does, keeping how they line up.
          cut(view, event) {
            if (!(view.state.selection instanceof CellSelection) || !event.clipboardData) return false;
            const { dom, text } = view.serializeForClipboard(view.state.selection.content());
            event.preventDefault();
            event.clipboardData.clearData();
            event.clipboardData.setData("text/html", dom.innerHTML);
            event.clipboardData.setData("text/plain", text);
            clearChalkLeeSelectedCells(view.state, (transaction) => view.dispatch(transaction.scrollIntoView().setMeta("uiEvent", "cut")));
            return true;
          }
        },
        decorations(state) {
          if (state.selection instanceof CellSelection) {
            const selectedCells: Decoration[] = [];
            state.selection.forEachCell((node, position) => {
              selectedCells.push(Decoration.node(position, position + node.nodeSize, { "aria-selected": "true" }));
            });
            return DecorationSet.create(state.doc, selectedCells);
          }
          const resolved = state.selection.$from;
          for (let depth = resolved.depth; depth > 0; depth -= 1) {
            if (resolved.node(depth).type.name !== "tableCell") continue;
            const from = resolved.before(depth);
            return DecorationSet.create(state.doc, [Decoration.node(
              from,
              from + resolved.node(depth).nodeSize,
              { "data-chalklee-active-cell": "" }
            )]);
          }
          return DecorationSet.empty;
        }
      }
    })];
  }
});

/**
 * Empties the selected cells as Word does: the text goes, and each cell keeps its first paragraph with its
 * alignment and spacing, so a centred table stays centred. Returns false for any other selection.
 */
/**
 * Removes what a selection of whole rows, whole columns or the whole table covers, returning what went ("表格",
 * "所选行", "所选列"); null for any other selection, whose cells are only emptied.
 */
export function deleteChalkLeeSelectedTableParts(editor: Editor): string | null {
  const { selection } = editor.state;
  if (!(selection instanceof CellSelection)) return null;
  const rows = selection.isRowSelection(), columns = selection.isColSelection();
  if (!rows && !columns) return null;
  let rect;
  try {
    rect = selectedRect(editor.state);
  } catch {
    return null;
  }
  const tablePosition = rect.tableStart - 1;
  if (rows && columns) {
    const transaction = chalkLeeDeleteTableTransaction(editor.state, tablePosition);
    if (!transaction) return null;
    editor.view.dispatch(transaction.scrollIntoView());
    return "表格";
  }
  if (rows) return runTableCommand(editor, deleteRow) ? "所选行" : null;
  return runTableColumnCommand(editor, tablePosition, "delete") ? "所选列" : null;
}

/** Takes the table out; where it was the only block, an empty line keeps the place valid. The caret goes where it was. */
export function chalkLeeDeleteTableTransaction(state: EditorState, tablePosition: number): Transaction | null {
  const table = state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table") return null;
  const transaction = state.tr;
  const $table = state.doc.resolve(tablePosition);
  const end = tablePosition + table.nodeSize;
  if ($table.parent.childCount === 1 && $table.parent.type.contentMatch.matchType(state.schema.nodes.paragraph)) {
    transaction.replaceWith(tablePosition, end, state.schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}` }));
    return transaction.setSelection(TextSelection.create(transaction.doc, tablePosition + 1));
  }
  transaction.delete(tablePosition, end);
  return transaction.setSelection(Selection.near(transaction.doc.resolve(Math.min(tablePosition, transaction.doc.content.size))));
}

export function clearChalkLeeSelectedCells(state: EditorState, dispatch?: (transaction: Transaction) => void) {
  const { selection, schema } = state;
  if (!(selection instanceof CellSelection)) return false;
  const paragraph = schema.nodes.paragraph;
  const transaction = state.tr;
  selection.forEachCell((cell, position) => {
    const first = cell.firstChild;
    if (cell.childCount === 1 && first?.type === paragraph && first.content.size === 0) return;
    const blank = first?.type === paragraph
      ? paragraph.create(first.attrs, null, first.marks)
      : paragraph.create({ id: `node_${crypto.randomUUID()}`, textAlign: first?.attrs.textAlign ?? null });
    transaction.replaceWith(transaction.mapping.map(position + 1), transaction.mapping.map(position + cell.nodeSize - 1), blank);
  });
  if (transaction.docChanged) dispatch?.(transaction);
  return true;
}

/**
 * Marks a transaction whose cell selection is meant exactly as made: whole rows or columns picked on the bars along
 * the table, kept for inserting or deleting just those, and a selection a table command puts back as it was.
 */
const CHALKLEE_TABLE_EXACT_SELECTION = "chalkLeeTableExactSelection";

/** The grid rectangle a cell selection covers, grown until no merged cell sticks out of it. */
function wholeChalkLeeCellRect(map: TableMap, rect: Rect): Rect {
  let current = rect;
  for (;;) {
    let { left, top, right, bottom } = current;
    for (let row = current.top; row < current.bottom; row += 1) {
      for (let column = current.left; column < current.right; column += 1) {
        const cell = map.findCell(map.map[row * map.width + column]);
        left = Math.min(left, cell.left);
        top = Math.min(top, cell.top);
        right = Math.max(right, cell.right);
        bottom = Math.max(bottom, cell.bottom);
      }
    }
    if (left === current.left && top === current.top && right === current.right && bottom === current.bottom) return current;
    current = { left, top, right, bottom };
  }
}

/** A cell selection over the grid rectangle, from the corner on the side of `anchor` to the opposite one. */
function chalkLeeCellSelectionOver(
  doc: ProseMirrorNode,
  tableStart: number,
  map: TableMap,
  rect: Rect,
  anchor: Rect = { left: rect.left, top: rect.top, right: rect.left + 1, bottom: rect.top + 1 },
  head: Rect = { left: rect.right - 1, top: rect.bottom - 1, right: rect.right, bottom: rect.bottom }
) {
  const anchorRow = anchor.top <= head.top ? rect.top : rect.bottom - 1;
  const anchorColumn = anchor.left <= head.left ? rect.left : rect.right - 1;
  const headRow = anchorRow === rect.top ? rect.bottom - 1 : rect.top;
  const headColumn = anchorColumn === rect.left ? rect.right - 1 : rect.left;
  return new CellSelection(
    doc.resolve(tableStart + map.map[anchorRow * map.width + anchorColumn]),
    doc.resolve(tableStart + map.map[headRow * map.width + headColumn])
  );
}

/**
 * Cells dragged over or Shift-selected that cut through a merged cell take in the whole of it, as Word and WPS do,
 * so the selection stays a rectangle that can be merged. Null when nothing needs to grow.
 */
export function wholeChalkLeeCellSelection(selection: Selection): CellSelection | null {
  if (!(selection instanceof CellSelection)) return null;
  const { $anchorCell, $headCell } = selection;
  const map = TableMap.get($anchorCell.node(-1));
  const tableStart = $anchorCell.start(-1);
  const anchor = map.findCell($anchorCell.pos - tableStart);
  const head = map.findCell($headCell.pos - tableStart);
  const rect = map.rectBetween($anchorCell.pos - tableStart, $headCell.pos - tableStart);
  const whole = wholeChalkLeeCellRect(map, rect);
  if (whole.left === rect.left && whole.top === rect.top && whole.right === rect.right && whole.bottom === rect.bottom) return null;
  return chalkLeeCellSelectionOver($anchorCell.node(0), tableStart, map, whole, anchor, head);
}

/**
 * Splits every merged cell in the selection back into single cells, or the merged cell holding the caret. Several
 * cells split in one change, and the same stretch of the table stays selected.
 */
export function splitChalkLeeCells(state: EditorState, dispatch?: (transaction: Transaction) => void) {
  const { selection } = state;
  if (!(selection instanceof CellSelection) || selection.$anchorCell.pos === selection.$headCell.pos) return splitCell(state, dispatch);
  const merged: number[] = [];
  selection.forEachCell((cell, position) => {
    if (Number(cell.attrs.colspan ?? 1) > 1 || Number(cell.attrs.rowspan ?? 1) > 1) merged.push(position);
  });
  if (!merged.length) return false;
  if (!dispatch) return true;
  const tableStart = selection.$anchorCell.start(-1);
  const rect = selectedRect(state);
  const transaction = state.tr;
  let current = state;
  // From the last cell back: splitting a cell only adds cells after it, so the positions before it stay put.
  for (const position of merged.sort((a, b) => b - a)) {
    const single = current.apply(current.tr.setSelection(new CellSelection(current.doc.resolve(position))));
    splitCell(single, (split) => {
      split.steps.forEach((step) => transaction.step(step));
      current = single.apply(split);
    });
  }
  const table = transaction.doc.nodeAt(tableStart - 1);
  if (table) transaction.setSelection(chalkLeeCellSelectionOver(transaction.doc, tableStart, TableMap.get(table), rect));
  dispatch(transaction.setMeta(CHALKLEE_TABLE_EXACT_SELECTION, true));
  return true;
}

/** Merges the selected cells and leaves the caret at the end of what they held, ready to type on. */
export function mergeChalkLeeCells(state: EditorState, dispatch?: (transaction: Transaction) => void) {
  if (!dispatch) return mergeCells(state);
  return mergeCells(state, (transaction) => {
    const { selection } = transaction;
    if (selection instanceof CellSelection) {
      const cell = selection.$anchorCell;
      const end = cell.pos + (cell.nodeAfter?.nodeSize ?? 2) - 1;
      transaction.setSelection(TextSelection.near(transaction.doc.resolve(end), -1));
    }
    dispatch(transaction);
  });
}

/** How many rows and columns the selected cells cover, for "insert 2 rows above" and the like; 1 × 1 for the caret. */
export function chalkLeeTableSelectionSize(state: EditorState) {
  if (!(state.selection instanceof CellSelection)) return { rows: 1, columns: 1 };
  try {
    const rect = selectedRect(state);
    return { rows: rect.bottom - rect.top, columns: rect.right - rect.left };
  } catch {
    return { rows: 1, columns: 1 };
  }
}

/** Runs a table command several times as one change, so one undo takes back all of it. */
function repeatTableCommand(state: EditorState, command: Command, times: number): Transaction | null {
  const transaction = state.tr;
  let current = state;
  for (let index = 0; index < Math.max(1, times); index += 1) {
    let produced: Transaction | null = null;
    if (!command(current, (next) => { produced = next; })) break;
    const next = produced as Transaction | null;
    if (!next) break;
    next.steps.forEach((step) => transaction.step(step));
    current = current.apply(next);
  }
  if (!transaction.docChanged) return null;
  transaction.setSelection(Selection.fromJSON(transaction.doc, current.selection.toJSON()));
  return transaction.setMeta(CHALKLEE_TABLE_EXACT_SELECTION, true);
}

/** Inserts as many rows as are selected, above or below them, the way Word inserts "2 rows above". */
export function insertChalkLeeTableRows(editor: Editor, side: "before" | "after") {
  const transaction = repeatTableCommand(editor.state, side === "before" ? addRowBefore : addRowAfter, chalkLeeTableSelectionSize(editor.state).rows);
  if (!transaction) return false;
  normalizeChalkLeeTableRepeatHeaders(transaction);
  alignBlankChalkLeeTableCells(transaction);
  editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
  return true;
}

function selectionCellInTable(editor: Editor, tablePosition: number) {
  const selection = editor.state.selection;
  if (selection instanceof CellSelection) {
    let depth = selection.$anchorCell.depth;
    while (depth > 0 && selection.$anchorCell.node(depth).type.name !== "table") depth -= 1;
    return depth > 0 && selection.$anchorCell.before(depth) === tablePosition ? selection.$anchorCell : null;
  }
  for (let depth = selection.$from.depth; depth > 0; depth -= 1) {
    if (selection.$from.node(depth).type.name !== "tableCell") continue;
    const cell = editor.state.doc.resolve(selection.$from.before(depth));
    let tableDepth = cell.depth;
    while (tableDepth > 0 && cell.node(tableDepth).type.name !== "table") tableDepth -= 1;
    return tableDepth > 0 && cell.before(tableDepth) === tablePosition ? cell : null;
  }
  return null;
}

export function selectTableAxis(editor: Editor, tablePosition: number, axis: "row" | "column", index: number, extend: boolean) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table") return false;
  const map = TableMap.get(table);
  const row = axis === "row" ? Math.max(0, Math.min(map.height - 1, index)) : 0;
  const column = axis === "column" ? Math.max(0, Math.min(map.width - 1, index)) : 0;
  const target = editor.state.doc.resolve(tablePosition + 1 + map.positionAt(row, column, table));
  const anchor = extend ? selectionCellInTable(editor, tablePosition) ?? target : target;
  const selection = axis === "row"
    ? CellSelection.rowSelection(anchor, target)
    : CellSelection.colSelection(anchor, target);
  editor.view.dispatch(editor.state.tr.setSelection(selection).setMeta(CHALKLEE_TABLE_EXACT_SELECTION, true).scrollIntoView());
  return true;
}

export function selectWholeTable(editor: Editor, tablePosition: number) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table") return false;
  const map = TableMap.get(table);
  const tableStart = tablePosition + 1;
  // The cells covering the corners: the bottom right one may reach down from a row above.
  const first = editor.state.doc.resolve(tableStart + map.map[0]);
  const last = editor.state.doc.resolve(tableStart + map.map[map.map.length - 1]);
  editor.view.dispatch(editor.state.tr.setSelection(CellSelection.rowSelection(first, last)).scrollIntoView());
  return true;
}

export function tableRepeatHeaderRowCount(table: ProseMirrorNode) {
  let count = 0;
  while (count < table.childCount && table.child(count).attrs.repeatAsHeader === true) count += 1;
  return count;
}

export function tableCanRepeatHeaderRows(table: ProseMirrorNode, requestedCount: number) {
  const count = Math.max(0, Math.min(table.childCount, Math.floor(requestedCount)));
  if (count === 0) return true;
  for (let rowIndex = 0; rowIndex < count; rowIndex += 1) {
    const row = table.child(rowIndex);
    for (let cellIndex = 0; cellIndex < row.childCount; cellIndex += 1) {
      const rowspan = Number(row.child(cellIndex).attrs.rowspan ?? 1);
      if (!Number.isFinite(rowspan) || rowspan === 0 || rowIndex + Math.max(1, Math.floor(rowspan)) > count) return false;
    }
  }
  return true;
}

export function setTableRepeatHeaderRows(editor: Editor, tablePosition: number, requestedCount: number) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table") return false;
  const count = Math.max(0, Math.min(table.childCount, Math.floor(requestedCount)));
  if (!tableCanRepeatHeaderRows(table, count)) return false;
  const transaction = editor.state.tr;
  let rowPosition = tablePosition + 1;
  for (let rowIndex = 0; rowIndex < table.childCount; rowIndex += 1) {
    const row = table.child(rowIndex);
    const repeatAsHeader = rowIndex < count ? true : null;
    if (row.attrs.repeatAsHeader !== repeatAsHeader) {
      transaction.setNodeMarkup(rowPosition, undefined, { ...row.attrs, repeatAsHeader }, row.marks);
    }
    rowPosition += row.nodeSize;
  }
  if (!transaction.docChanged) return false;
  editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
  return true;
}

export function setTableRowHeight(editor: Editor, tablePosition: number, rowIndex: number, heightPt: number | null) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table" || rowIndex < 0 || rowIndex >= table.childCount) return false;
  let rowPosition = tablePosition + 1;
  for (let index = 0; index < rowIndex; index += 1) rowPosition += table.child(index).nodeSize;
  const row = editor.state.doc.nodeAt(rowPosition);
  if (!row || row.type.name !== "tableRow") return false;
  const normalized = heightPt == null ? null : resizeChalkLeeTableRowHeight(heightPt, 0);
  editor.view.dispatch(editor.state.tr.setNodeMarkup(rowPosition, undefined, {
    ...row.attrs,
    heightPt: normalized
  }, row.marks).scrollIntoView());
  return true;
}

/** Sets attributes of the table and, where given, the height of every row (null for automatic) as one step to undo. */
export function setTableSize(editor: Editor, tablePosition: number, attrs: Record<string, unknown>, heightsPt: Array<number | null> | null) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (table?.type.name !== "table") return;
  const transaction = editor.state.tr, next = { ...table.attrs, ...attrs };
  if (!table.hasMarkup(table.type, next, table.marks)) transaction.setNodeMarkup(tablePosition, undefined, next, table.marks);
  if (heightsPt?.length === table.childCount) table.forEach((row, offset, index) => {
    if ((row.attrs.heightPt ?? null) !== heightsPt[index]) transaction.setNodeAttribute(tablePosition + 1 + offset, "heightPt", heightsPt[index]);
  });
  if (!transaction.docChanged) return;
  // Successive drags of a column line and the outer edge are separate edits, even within the history delay.
  editor.view.dispatch(closeHistory(transaction));
  editor.view.dispatch(closeHistory(editor.state.tr));
}

export function resetTableRowHeights(editor: Editor, tablePosition: number, top: number, bottom: number) {
  const table = editor.state.doc.nodeAt(tablePosition);
  if (!table || table.type.name !== "table") return false;
  const firstRow = Math.max(0, Math.min(table.childCount, top));
  const lastRow = Math.max(firstRow, Math.min(table.childCount, bottom));
  const transaction = editor.state.tr;
  let rowPosition = tablePosition + 1;
  for (let rowIndex = 0; rowIndex < table.childCount; rowIndex += 1) {
    const row = table.child(rowIndex);
    if (rowIndex >= firstRow && rowIndex < lastRow && row.attrs.heightPt != null) {
      transaction.setNodeMarkup(rowPosition, undefined, { ...row.attrs, heightPt: null }, row.marks);
    }
    rowPosition += row.nodeSize;
  }
  if (!transaction.docChanged) return false;
  editor.view.dispatch(transaction.scrollIntoView());
  editor.view.focus();
  return true;
}

/**
 * Cells a command has just made (blank, not yet given an id) in the table around the selection take the alignment
 * of the cell above or to the left, or below or to the right when added along the top or left edge, so rows and
 * columns added to a centred table stay centred. Blank cells the teacher already had keep their own alignment.
 */
export function alignBlankChalkLeeTableCells(transaction: Transaction) {
  const { $from } = transaction.selection;
  let depth = $from.depth;
  while (depth > 0 && $from.node(depth).type.spec.tableRole !== "table") depth -= 1;
  if (depth <= 0) return;
  const table = $from.node(depth), tableStart = $from.start(depth);
  const map = TableMap.get(table);
  const assigned = new Map<number, string>();
  const alignmentAt = (row: number, column: number) => {
    if (row < 0 || column < 0 || row >= map.height || column >= map.width) return null;
    const offset = map.map[row * map.width + column];
    return assigned.get(offset) ?? table.nodeAt(offset)?.firstChild?.attrs.textAlign ?? null;
  };
  const isNew = (offset: number) => {
    const cell = table.nodeAt(offset), paragraph = cell?.firstChild;
    return cell?.childCount === 1 && paragraph?.type.name === "paragraph" && !paragraph.content.size
      && !paragraph.attrs.textAlign && paragraph.attrs.id == null;
  };
  const pass = (rows: number[], columns: number[], neighbours: Array<[number, number]>) => {
    for (const row of rows) {
      for (const column of columns) {
        const offset = map.map[row * map.width + column];
        if (assigned.has(offset) || !isNew(offset)) continue;
        for (const [rowStep, columnStep] of neighbours) {
          const alignment = alignmentAt(row + rowStep, column + columnStep);
          if (alignment) { assigned.set(offset, alignment); break; }
        }
      }
    }
  };
  const rows = Array.from({ length: map.height }, (_, index) => index);
  const columns = Array.from({ length: map.width }, (_, index) => index);
  pass(rows, columns, [[-1, 0], [0, -1]]);
  pass([...rows].reverse(), [...columns].reverse(), [[1, 0], [0, 1]]);
  for (const [offset, textAlign] of assigned) {
    const paragraph = table.nodeAt(offset)!.firstChild!;
    transaction.setNodeMarkup(tableStart + offset + 1, undefined, { ...paragraph.attrs, textAlign });
  }
}

export function runTableCommand(editor: Editor, command: Command): boolean {
  const changed = command(editor.state, (transaction) => {
    normalizeChalkLeeTableRepeatHeaders(transaction);
    alignBlankChalkLeeTableCells(transaction);
    editor.view.dispatch(transaction.scrollIntoView());
  }, editor.view);
  if (changed) editor.view.focus();
  return changed;
}

/**
 * Keep Word's repeated-header rows as a contiguous prefix after row insertion/deletion, and let them take in every
 * row a header cell reaches down to, so merging or adding rows inside a header never leaves a cell half repeated.
 */
export function normalizeChalkLeeTableRepeatHeaders(transaction: Transaction) {
  transaction.doc.descendants((node, position) => {
    if (node.type.name !== "table") return;
    let lastHeaderRow = -1;
    for (let rowIndex = 0; rowIndex < node.childCount; rowIndex += 1) {
      if (node.child(rowIndex).attrs.repeatAsHeader === true) lastHeaderRow = rowIndex;
    }
    if (lastHeaderRow < 0) return false;
    for (let rowIndex = 0; rowIndex <= lastHeaderRow && rowIndex < node.childCount; rowIndex += 1) {
      node.child(rowIndex).forEach((cell) => {
        const rowspan = Math.max(1, Math.floor(Number(cell.attrs.rowspan ?? 1)) || 1);
        lastHeaderRow = Math.min(node.childCount - 1, Math.max(lastHeaderRow, rowIndex + rowspan - 1));
      });
    }
    let rowPosition = position + 1;
    for (let rowIndex = 0; rowIndex < node.childCount; rowIndex += 1) {
      const row = transaction.doc.nodeAt(rowPosition);
      if (!row) break;
      if (rowIndex <= lastHeaderRow && row.attrs.repeatAsHeader !== true) {
        transaction.setNodeMarkup(rowPosition, undefined, { ...row.attrs, repeatAsHeader: true }, row.marks);
      }
      rowPosition += row.nodeSize;
    }
    return false;
  });
  return transaction;
}

type Cells = NonNullable<ReturnType<typeof __pastedCells>>;

/** Copied cells cut off at a width and height, or repeated up to them. */
function fitCells({ width, height, rows }: Cells, toWidth: number, toHeight: number): Cells {
  const taken = new Set<number>(), placed: { row: number; column: number; cell: ProseMirrorNode }[] = [];
  rows.forEach((cells, row) => {
    let column = 0;
    cells.forEach(cell => {
      while (taken.has(row * width + column)) column += 1;
      placed.push({ row, column, cell });
      for (let down = 0; down < cell.attrs.rowspan; down += 1) for (let along = 0; along < cell.attrs.colspan; along += 1) taken.add((row + down) * width + column + along);
    });
  });
  const fitted = Array.from({ length: toHeight }, (): { column: number; cell: ProseMirrorNode }[] => []);
  for (let top = 0; top < toHeight; top += height) for (let left = 0; left < toWidth; left += width) for (const { row, column, cell } of placed) {
    const across = toWidth - left - column, down = toHeight - top - row;
    if (across > 0 && down > 0) fitted[top + row].push({ column: left + column, cell: cell.type.create(
      { ...cell.attrs, colspan: Math.min(cell.attrs.colspan, across), rowspan: Math.min(cell.attrs.rowspan, down) }, cell.content) });
  }
  return { width: toWidth, height: toHeight, rows: fitted.map(cells => Fragment.from(cells.sort((a, b) => a.column - b.column).map(({ cell }) => cell))) };
}

/** Adds rows and columns to a table until it has this many. */
function growTable(transaction: Transaction, tableStart: number, width: number, height: number) {
  const table = transaction.doc.nodeAt(tableStart - 1)!, map = TableMap.get(table), { tableCell, tableRow } = table.type.schema.nodes;
  const blank = (count: number) => Array.from({ length: count }, () => tableCell.createAndFill()!);
  if (height > map.height) transaction.insert(tableStart + table.content.size,
    Array.from({ length: height - map.height }, () => tableRow.create(null, blank(Math.max(width, map.width)))));
  if (width <= map.width) return;
  const ends = table.children.map((row, index) => table.children.slice(0, index).reduce((sum, above) => sum + above.nodeSize, 0) + row.nodeSize - 1);
  for (const end of ends.reverse()) transaction.insert(tableStart + end, blank(width - map.width));
}

/** Splits the cells merged across the top edge of `row`, or the left edge of `column`, between two lines of the other: what they hold stays before it. */
function splitMergedCells(transaction: Transaction, tableStart: number, edge: { row: number } | { column: number }, from: number, to: number) {
  const table = transaction.doc.nodeAt(tableStart - 1)!, map = TableMap.get(table), across = "row" in edge;
  const at = across ? edge.row : edge.column;
  if (at <= 0 || at >= (across ? map.height : map.width)) return;
  const cellAt = (line: number, along: number) => map.map[across ? line * map.width + along : along * map.width + line];
  for (let along = to - 1; along >= from; along -= 1) {
    const position = cellAt(at, along);
    if (cellAt(at - 1, along) !== position) continue;
    const cell = table.nodeAt(position)!, rect = map.findCell(position), span = across ? "rowspan" : "colspan";
    const [start, end] = across ? [rect.top, rect.bottom] : [rect.left, rect.right];
    transaction.insert(tableStart + (across ? map.positionAt(at, rect.left, table) : position + cell.nodeSize),
      cell.type.createAndFill({ ...cell.attrs, id: null, [span]: end - at })!);
    transaction.setNodeMarkup(tableStart + position, undefined, { ...cell.attrs, [span]: at - start });
    along = across ? rect.left : rect.top;
  }
}

/**
 * Cells pasted over those from the caret's on, or over the selected ones, which anything else pasted fills too. In place
 * of the paste of prosemirror-tables 1.8.5: where that splits a cell merged down several rows, it puts the new cell
 * outside the table, and it fails on cells whose last one is merged down from the row above.
 */
function pasteChalkLeeCells(state: EditorState, slice: Slice): Transaction | null {
  if (!isInTable(state) || !slice.size) return null;
  const { tableStart, left, top, ...selected } = selectedRect(state), chosen = state.selection instanceof CellSelection;
  const copied = __pastedCells(slice) ?? (chosen
    ? { width: 1, height: 1, rows: [Fragment.from(state.schema.nodes.tableCell.createAndFill(null, chalkLeeHeldBlocks(slice, state.schema.nodes.tableCell))!)] } : null);
  if (!copied) return null;
  const cells = chosen ? fitCells(copied, selected.right - left, selected.bottom - top) : copied;
  const right = left + cells.width, bottom = top + cells.height, transaction = state.tr;
  growTable(transaction, tableStart, right, bottom);
  for (const row of [top, bottom]) splitMergedCells(transaction, tableStart, { row }, left, right);
  for (const column of [left, right]) splitMergedCells(transaction, tableStart, { column }, top, bottom);
  const before = transaction.doc.nodeAt(tableStart - 1)!, places = TableMap.get(before);
  for (let row = bottom - 1; row >= top; row -= 1)
    transaction.replaceWith(tableStart + places.positionAt(row, left, before), tableStart + places.positionAt(row, right, before), cells.rows[row - top]);
  const map = TableMap.get(transaction.doc.nodeAt(tableStart - 1)!);
  const first = map.map[top * map.width + left], last = map.map[(bottom - 1) * map.width + right - 1];
  if (first && last) transaction.setSelection(CellSelection.create(transaction.doc, tableStart + first, tableStart + last));
  alignBlankChalkLeeTableCells(transaction);
  return transaction;
}

/** A paste can bring part of a table, or add columns to one: its widths are those of the columns it has now, its header rows start at its top. */
function pastedChalkLeeTables(state: EditorState): Transaction | null {
  const transaction = state.tr;
  state.doc.descendants((node, position) => {
    if (node.type.name !== "table") return !node.isTextblock;
    const saved: unknown = node.attrs.columnWidthsPt, { width } = TableMap.get(node);
    if (!Array.isArray(saved) || saved.length === width) return false;
    let widths: number[] | null = saved.length < width ? saved : null;
    for (let count = saved.length; widths && count < width; count += 1) widths = insertChalkLeeTableColumnWidth(widths, count, count);
    transaction.setNodeAttribute(position, "columnWidthsPt", widths);
    return false;
  });
  normalizeChalkLeeTableRepeatHeaders(transaction);
  return transaction.docChanged ? transaction : null;
}

/** Inserts as many columns as are selected (or deletes the selected ones), keeping the saved column widths in step. */
export function runTableColumnCommand(editor: Editor, tablePosition: number, action: "add-before" | "add-after" | "delete"): boolean {
  let rect;
  try {
    rect = selectedRect(editor.state);
  } catch {
    return false;
  }
  if (rect.tableStart - 1 !== tablePosition) return false;
  const columnCount = rect.map.width;
  let nextColumnWidths: number[] | null = null;
  let command: Command;
  if (action === "add-before" || action === "add-after") {
    const insertionIndex = action === "add-before" ? rect.left : rect.right;
    const count = chalkLeeTableSelectionSize(editor.state).columns;
    let widths: unknown = rect.table.attrs.columnWidthsPt;
    for (let index = 0; index < count; index += 1) widths = insertChalkLeeTableColumnWidth(widths, columnCount + index, insertionIndex);
    nextColumnWidths = Array.isArray(widths) ? widths : null;
    const single = action === "add-before" ? addColumnBefore : addColumnAfter;
    command = (state, dispatch) => {
      const transaction = repeatTableCommand(state, single, count);
      if (!transaction) return false;
      dispatch?.(transaction);
      return true;
    };
  } else {
    let remainingCount = columnCount;
    let widths: unknown = rect.table.attrs.columnWidthsPt;
    for (let index = rect.left; index < rect.right; index += 1) {
      widths = removeChalkLeeTableColumnWidth(widths, remainingCount, rect.left);
      remainingCount -= 1;
    }
    nextColumnWidths = Array.isArray(widths) ? widths : null;
    command = deleteColumn;
  }
  const changed = command(editor.state, (transaction) => {
    if (nextColumnWidths) {
      const mappedTablePosition = transaction.mapping.map(tablePosition);
      const table = transaction.doc.nodeAt(mappedTablePosition);
      if (table?.type.name === "table") {
        transaction.setNodeMarkup(mappedTablePosition, undefined, {
          ...table.attrs,
          columnWidthsPt: nextColumnWidths
        }, table.marks);
      }
    }
    alignBlankChalkLeeTableCells(transaction);
    editor.view.dispatch(transaction.scrollIntoView());
  }, editor.view);
  if (changed) editor.view.focus();
  return changed;
}

export function tableLogicalColumnCount(table: NodeViewProps["node"]): number {
  let columns = 0;
  table.firstChild?.forEach((cell) => { columns += Number(cell.attrs.colspan ?? 1); });
  return columns;
}

export function tableColumnPercentages(widths: number[]): number[] {
  const total = widths.reduce((sum, width) => sum + width, 0);
  if (!Number.isFinite(total) || total <= 0) return widths.map(() => 100 / Math.max(1, widths.length));
  return widths.map((width) => Math.round(width * 100000 / total) / 1000);
}

export function parseTableColumnWidths(value: string | null): number[] | null {
  if (!value) return null;
  const widths = value.split(",").map(Number);
  return widths.length > 0 && widths.every((width) => Number.isFinite(width) && width > 0) ? widths : null;
}

export const CHALKLEE_TABLE_CLICK_SLOP_PX = 3;

/**
 * Where a grid line really runs, as [start, end) runs: the rows along the line after column `boundary`, or with
 * axis "row" the columns along the line under row `boundary`. A merged cell has no line through its middle, so
 * the handles for dragging widths and heights leave it alone.
 */
export function chalkLeeTableLineRuns(table: ProseMirrorNode, axis: "column" | "row", boundary: number): Array<[number, number]> {
  const map = TableMap.get(table);
  const length = axis === "column" ? map.height : map.width;
  const runs: Array<[number, number]> = [];
  for (let index = 0; index < length; index += 1) {
    const drawn = axis === "column"
      ? boundary + 1 >= map.width || map.map[index * map.width + boundary] !== map.map[index * map.width + boundary + 1]
      : boundary + 1 >= map.height || map.map[boundary * map.width + index] !== map.map[(boundary + 1) * map.width + index];
    if (!drawn) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] === index) last[1] = index + 1;
    else runs.push([index, index + 1]);
  }
  return runs;
}

/** The table cell under a point on screen, looking beneath the table's own handles drawn over it. */
export function chalkLeeTableCellElementAt(editor: Editor, x: number, y: number) {
  return document.elementsFromPoint(x, y).find((element): element is HTMLElement =>
    (element.tagName === "TD" || element.tagName === "TH") && editor.view.dom.contains(element)) ?? null;
}

/**
 * Puts the caret at the end of the cell under the pointer, looking beneath the table's own overlays.
 * With Shift held it selects from the current cell to that one instead, as a Shift-click inside the cell does.
 */
export function placeChalkLeeCaretInCellAt(editor: Editor, x: number, y: number, extend = false) {
  const cell = chalkLeeTableCellElementAt(editor, x, y);
  if (!cell) return;
  let inside: number;
  try { inside = editor.view.posAtDOM(cell, 0); } catch { return; }
  const $inside = editor.state.doc.resolve(inside);
  for (let depth = $inside.depth; depth > 0; depth -= 1) {
    const role = $inside.node(depth).type.spec.tableRole;
    if (role !== "cell" && role !== "header_cell") continue;
    const $cell = editor.state.doc.resolve($inside.before(depth));
    const $anchor = extend ? selectionAnchorCell(editor.state) : null;
    if ($anchor && $anchor.pos !== $cell.pos && $anchor.node(-1) === $cell.node(-1)) {
      editor.view.dispatch(editor.state.tr.setSelection(new CellSelection($anchor, $cell)));
    } else {
      const end = $inside.after(depth) - 1;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(end), -1)));
    }
    editor.view.focus();
    return;
  }
}

/** The cell a Shift-click extends from: the selection's anchor cell, or the cell holding the caret. */
function selectionAnchorCell(state: EditorState) {
  const { selection } = state;
  if (selection instanceof CellSelection) return selection.$anchorCell;
  const $anchor = selection.$anchor;
  for (let depth = $anchor.depth; depth > 0; depth -= 1) {
    const role = $anchor.node(depth).type.spec.tableRole;
    if (role === "cell" || role === "header_cell") return state.doc.resolve($anchor.before(depth));
  }
  return null;
}

function moveBetweenTableCells(editor: Editor, direction: -1 | 1): boolean {
  if (runTableCommand(editor, goToNextCell(direction))) return true;
  if (direction < 0) return false;
  let rect;
  try {
    rect = selectedRect(editor.state);
  } catch {
    return false;
  }
  if (rect.bottom !== rect.map.height || rect.right !== rect.map.width) return false;
  if (!runTableCommand(editor, addRowAfter)) return false;
  runTableCommand(editor, goToNextCell(1));
  return true;
}
