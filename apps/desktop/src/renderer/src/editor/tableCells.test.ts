import { getSchema, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CellSelection, TableMap, addColumnAfter, addRowAfter, tableEditing } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import { ChalkLeeBlockMathNode, ChalkLeeDocumentNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { ChalkLeeTableKeyboardExtension, alignBlankChalkLeeTableCells, chalkLeeTableLineRuns, clearChalkLeeSelectedCells, deleteChalkLeeSelectedTableParts, distributeChalkLeeTablePaste, insertChalkLeeTableRows, mergeChalkLeeCells, normalizeChalkLeeTableRepeatHeaders, runTableColumnCommand, setTableSize, tableCanRepeatHeaderRows } from "./extensions/tableCommands";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { setQuestionNumbers } from "./questionNumberStep";
import { createTableTemplate } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeBoldActive, chalkLeeToggleBold } from "./boldToggle";
import { chalkLeeSelectsLettersOnly, setTextAlignment, setTextFontFamily, setTextStyleAttribute } from "./textFormatting";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlockMathNode, ChalkLeeInlineMathNode, ChalkLeeTableNode, ChalkLeeTableRowNode, ChalkLeeTableCellNode, ...chalkLeeStructuralExtensions]);

describe("table cells", () => {
  it("edits and extends an inner grid without changing its containing row", () => {
    const inner = schema.nodeFromJSON(createTableTemplate(1, 2));
    const { table, tableRow, tableCell, paragraph, doc } = schema.nodes;
    const before = paragraph.create(null, schema.text("表前")), after = paragraph.create(null, schema.text("表后"));
    const outer = table.create(null, tableRow.create(null, tableCell.create(null, [before, inner, after])));
    const paper = doc.create(null, outer);
    paper.check();
    let at = 0;
    paper.descendants((node, pos) => { if (node === inner) at = pos; });
    let state = EditorState.create({ doc: paper, selection: TextSelection.create(paper, at + 4), plugins: [tableEditing()] });
    state = state.apply(state.tr.insertText("甲"));
    expect(addRowAfter(state, tr => { state = state.apply(tr); })).toBe(true);
    const reopened = schema.nodeFromJSON(state.doc.toJSON());
    reopened.check();
    const first = reopened.firstChild!, cell = first.firstChild!.firstChild!;
    expect(TableMap.get(first)).toMatchObject({ height: 1, width: 1 });
    expect(TableMap.get(cell.child(1))).toMatchObject({ height: 2, width: 2 });
    expect(cell.textContent).toBe("表前甲表后");
  });

  it("new rows and columns get empty paragraphs to type into, not empty formulas", () => {
    const doc = schema.nodeFromJSON({ type: "doc", content: [createTableTemplate(1, 1)] });
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 4) });
    addRowAfter(state, transaction => { state = state.apply(transaction); });
    addColumnAfter(state, transaction => { state = state.apply(transaction); });
    const cells: string[] = [];
    state.doc.descendants(node => { if (node.type.name === "tableCell") cells.push(node.firstChild!.type.name); });
    expect(cells).toEqual(["paragraph", "paragraph", "paragraph", "paragraph"]);
  });

  it.each([false, true])("normalizes cell selections and repairs changed tables during bulk renumbering (missing cell: %s)", missing => {
    const table = schema.nodeFromJSON(createTableTemplate(2, 2));
    const questions = Array.from({ length: 128 }, (_, i) => schema.nodes.question.create({ id: "q" + i },
      schema.nodes.questionStem.create(null, schema.nodes.paragraph.create())));
    const doc = schema.nodes.doc.create(null, [table, ...questions]);
    const apply = (plugin: ReturnType<typeof tableEditing>) => {
      const state = EditorState.create({ doc, plugins: [plugin] }), tr = state.tr;
      if (missing) {
        const at = 1 + TableMap.get(table).positionAt(1, 1, table);
        tr.delete(at, at + tr.doc.nodeAt(at)!.nodeSize);
      }
      const changes: Array<{ pos: number; number: unknown }> = [];
      tr.doc.forEach((node, pos) => {
        if (node.type.name === "question") changes.push({ pos, number: { mode: "fixed", label: String(101 + changes.length) } });
      });
      setQuestionNumbers(tr, changes);
      tr.setSelection(NodeSelection.create(tr.doc, 2));
      return state.apply(tr);
    };
    const plugins = ChalkLeeTableKeyboardExtension.config.addProseMirrorPlugins!.call({} as never);
    const actual = apply(plugins[0]), expected = apply(tableEditing());
    expect(actual.doc.eq(expected.doc)).toBe(true);
    expect(TableMap.get(actual.doc.firstChild!).problems).toBeNull();
    expect(actual.selection).toBeInstanceOf(CellSelection);
    expect(actual.selection.eq(expected.selection)).toBe(true);
  });

  it("still accepts cells that start with a formula", () => {
    const cell = schema.nodes.tableCell.create(null, [schema.nodes.blockMath.create({ latex: "x" })]);
    expect(() => cell.check()).not.toThrow();
  });

  it("a new table is centred and stays centred as rows and columns are added", () => {
    const doc = schema.nodeFromJSON({ type: "doc", content: [createTableTemplate(1, 2)] });
    let state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 4) });
    const aligned = (command: typeof addRowAfter) => command(state, transaction => { alignBlankChalkLeeTableCells(transaction); state = state.apply(transaction); });
    aligned(addRowAfter);
    aligned(addColumnAfter);
    const alignments: unknown[] = [];
    state.doc.descendants(node => { if (node.type.name === "tableCell") alignments.push(node.firstChild!.attrs.textAlign); });
    expect(alignments).toEqual(Array(6).fill("center"));
  });

  it("cells added by pasting a larger grid line up with the centred cells above", () => {
    const doc = schema.nodeFromJSON({ type: "doc", content: [createTableTemplate(1, 2)] });
    const state = EditorState.create({ schema, doc, selection: TextSelection.create(doc, 4) });
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "a\tb\tc\nd\te\tf", transaction)).not.toBeNull();
    const alignments: unknown[] = [];
    transaction.doc.descendants(node => { if (node.type.name === "tableCell") alignments.push(node.firstChild!.attrs.textAlign); });
    expect(alignments).toEqual(Array(6).fill("center"));
  });
});

const fullSchema = getSchema(chalkLeeExtensions);

/** A 3 × 3 table of centred numbers; cell (row, column) holds `${row}${column}`. */
function numberTable(extra: { columnWidthsPt?: number[] } = {}) {
  let next = 0;
  const table = createTableTemplate(3, 3, () => `id_${next++}`);
  table.attrs = { ...table.attrs, ...extra };
  table.content!.forEach((row, rowIndex) => row.content!.forEach((cell, columnIndex) => {
    cell.content![0].content = [{ type: "text", text: `${rowIndex}${columnIndex}` }];
  }));
  return fullSchema.nodeFromJSON({ type: "doc", content: [table] });
}

function cellAt(doc: ProseMirrorNode, row: number, column: number) {
  const table = doc.firstChild!;
  return 1 + TableMap.get(table).positionAt(row, column, table);
}

/** Just enough of an editor for the toolbar commands: they read the state and dispatch to the view. */
function fakeEditor(initial: EditorState) {
  let state = initial;
  return {
    get state() { return state; },
    view: { dispatch: (transaction: Transaction) => { state = state.apply(transaction); }, focus: () => {} }
  } as unknown as Editor;
}

function paragraphs(doc: ProseMirrorNode) {
  const found: ProseMirrorNode[] = [];
  doc.descendants(node => { if (node.type.name === "paragraph") found.push(node); });
  return found;
}

it("undoes fitting the table to the line separately from the preceding column resize", () => {
  const doc = numberTable();
  const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, plugins: [history()] }));
  setTableSize(editor, 0, { widthPt: 240, columnWidthsPt: [60, 80, 100] }, null);
  const resized = editor.state.doc;
  setTableSize(editor, 0, { widthPt: null, columnWidthsPt: [90, 120, 150] }, null);
  expect(editor.state.doc.firstChild!.attrs.widthPt).toBeNull();
  undo(editor.state, editor.view.dispatch);
  expect(editor.state.doc.eq(resized)).toBe(true);
  undo(editor.state, editor.view.dispatch);
  expect(editor.state.doc.eq(doc)).toBe(true);
});

describe("selected table cells", () => {
  it("take a Chinese face for the digits alone in them", () => {
    const doc = numberTable();
    const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, selection: CellSelection.create(doc, cellAt(doc, 0, 0), cellAt(doc, 0, 1)) }));
    expect(chalkLeeSelectsLettersOnly(editor.state)).toBe(true);
    setTextFontFamily(editor, "Kaiti SC, KaiTi, STKaiti, serif", "letters");
    expect(paragraphs(editor.state.doc).slice(0, 3).map(paragraph => paragraph.firstChild!.marks.find(mark => mark.type.name === "textStyle")?.attrs.fontFamily ?? null))
      .toEqual(["ChalkLee Same As Chinese, Kaiti SC, KaiTi, STKaiti, serif", "ChalkLee Same As Chinese, Kaiti SC, KaiTi, STKaiti, serif", null]);
  });

  it("tell digits selected by themselves from digits beside Chinese text", () => {
    const line = fullSchema.nodes.doc.create(null, fullSchema.nodes.paragraph.create(null, fullSchema.text("（2024）年期末")));
    const selects = (from: number, to: number) => chalkLeeSelectsLettersOnly(EditorState.create({ schema: fullSchema, doc: line, selection: TextSelection.create(line, from, to) }));
    // 2024, （2024）, 2024）年, （, and a caret.
    expect([selects(2, 6), selects(1, 7), selects(2, 8), selects(1, 2), selects(3, 3)]).toEqual([true, true, false, false, false]);
  });

  it("take alignment, size and bold together, not only the cell clicked last", () => {
    const doc = numberTable();
    const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, selection: CellSelection.create(doc, cellAt(doc, 0, 0), cellAt(doc, 1, 1)) }));
    setTextAlignment(editor, "right");
    setTextStyleAttribute(editor, "fontSizePt", 14);
    expect(chalkLeeBoldActive(editor.state)).toBe(false);
    chalkLeeToggleBold(editor.state, editor.view.dispatch);
    expect(chalkLeeBoldActive(editor.state)).toBe(true);
    const looks = paragraphs(editor.state.doc).map(paragraph => [paragraph.textContent, paragraph.attrs.textAlign,
      paragraph.firstChild!.marks.find(mark => mark.type.name === "textStyle")?.attrs.fontSizePt ?? null,
      paragraph.firstChild!.marks.some(mark => mark.type.name === "bold")]);
    expect(looks).toEqual([
      ["00", "right", 14, true], ["01", "right", 14, true], ["02", "center", null, false],
      ["10", "right", 14, true], ["11", "right", 14, true], ["12", "center", null, false],
      ["20", "center", null, false], ["21", "center", null, false], ["22", "center", null, false]
    ]);
  });

  it("empty with Delete but keep their alignment and paragraphs", () => {
    const doc = numberTable();
    let state = EditorState.create({ schema: fullSchema, doc, selection: CellSelection.create(doc, cellAt(doc, 0, 1), cellAt(doc, 1, 2)) });
    expect(clearChalkLeeSelectedCells(state, transaction => { state = state.apply(transaction); })).toBe(true);
    const cleared = paragraphs(state.doc).map(paragraph => [paragraph.textContent, paragraph.attrs.textAlign]);
    expect(cleared).toEqual([["00", "center"], ["", "center"], ["", "center"], ["10", "center"], ["", "center"], ["", "center"], ["20", "center"], ["21", "center"], ["22", "center"]]);
    expect(paragraphs(state.doc).map(paragraph => paragraph.attrs.id)).toEqual(paragraphs(doc).map(paragraph => paragraph.attrs.id));
    expect(state.selection).toBeInstanceOf(CellSelection);
  });

  it("go with Backspace when they are whole rows, whole columns or the whole table; other cells only empty", () => {
    const texts = (doc: ProseMirrorNode) => paragraphs(doc).map(paragraph => paragraph.textContent);
    const run = (selection: (doc: ProseMirrorNode) => CellSelection) => {
      const doc = schemaDoc();
      const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, selection: selection(doc) }));
      return { removed: deleteChalkLeeSelectedTableParts(editor), doc: editor.state.doc, selection: editor.state.selection };
    };
    // A table with a line after it, as on the page.
    const schemaDoc = () => fullSchema.node("doc", null, [numberTable().firstChild!, fullSchema.nodes.paragraph.create(null, fullSchema.text("后"))]);
    const rows = run(doc => CellSelection.rowSelection(doc.resolve(cellAt(doc, 1, 0)), doc.resolve(cellAt(doc, 1, 2))));
    expect([rows.removed, texts(rows.doc)]).toEqual(["所选行", ["00", "01", "02", "20", "21", "22", "后"]]);
    const columns = run(doc => CellSelection.colSelection(doc.resolve(cellAt(doc, 0, 2)), doc.resolve(cellAt(doc, 2, 2))));
    expect([columns.removed, texts(columns.doc)]).toEqual(["所选列", ["00", "01", "10", "11", "20", "21", "后"]]);
    const table = run(doc => CellSelection.rowSelection(doc.resolve(cellAt(doc, 0, 0)), doc.resolve(cellAt(doc, 2, 2))));
    expect([table.removed, texts(table.doc), table.doc.childCount]).toEqual(["表格", ["后"], 1]);
    expect(table.selection).toBeInstanceOf(TextSelection);
    const some = run(doc => CellSelection.create(doc, cellAt(doc, 0, 0), cellAt(doc, 1, 1)));
    expect([some.removed, texts(some.doc)]).toEqual([null, texts(schemaDoc())]);
  });

  it("leave an empty line where the whole table was the only thing there", () => {
    const doc = numberTable();
    const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, selection: CellSelection.rowSelection(doc.resolve(cellAt(doc, 0, 0)), doc.resolve(cellAt(doc, 2, 2))) }));
    expect(deleteChalkLeeSelectedTableParts(editor)).toBe("表格");
    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.firstChild!.type.name).toBe("paragraph");
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("merge with the caret left in the merged cell, and a merged header cell takes its rows into the header", () => {
    const doc = numberTable();
    let state = EditorState.create({ schema: fullSchema, doc });
    state = state.apply(state.tr.setNodeMarkup(1, undefined, { ...doc.firstChild!.firstChild!.attrs, repeatAsHeader: true }));
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellAt(state.doc, 0, 0), cellAt(state.doc, 1, 0))));
    expect(mergeChalkLeeCells(state, transaction => { state = state.apply(normalizeChalkLeeTableRepeatHeaders(transaction)); })).toBe(true);
    const table = state.doc.firstChild!;
    expect(table.firstChild!.firstChild!.attrs.rowspan).toBe(2);
    expect([0, 1, 2].map(row => table.child(row).attrs.repeatAsHeader)).toEqual([true, true, null]);
    expect(tableCanRepeatHeaderRows(table, 2)).toBe(true);
    expect(state.selection).toBeInstanceOf(TextSelection);
    expect(state.selection.$from.parent.textContent).toBe("10");
  });

  it("insert as many rows or columns as are selected, as one change", () => {
    const doc = numberTable({ columnWidthsPt: [100, 100, 100] });
    const editor = fakeEditor(EditorState.create({ schema: fullSchema, doc, selection: CellSelection.create(doc, cellAt(doc, 0, 0), cellAt(doc, 1, 1)) }));
    const before = editor.state;
    expect(insertChalkLeeTableRows(editor, "before")).toBe(true);
    expect(editor.state.doc.firstChild!.childCount).toBe(5);
    // Rows added along the top edge line up with the centred row below them.
    expect(paragraphs(editor.state.doc).slice(0, 6).map(paragraph => [paragraph.textContent, paragraph.attrs.textAlign]))
      .toEqual(Array(6).fill(["", "center"]));
    expect(runTableColumnCommand(editor, 0, "add-after")).toBe(true);
    const table = editor.state.doc.firstChild!;
    expect(TableMap.get(table).width).toBe(5);
    expect(table.attrs.columnWidthsPt).toHaveLength(5);
    expect(before.doc.firstChild!.childCount).toBe(3);
  });

  it("have no width or height handles through a merged cell", () => {
    const doc = numberTable();
    let state = EditorState.create({ schema: fullSchema, doc, selection: CellSelection.create(doc, cellAt(doc, 0, 0), cellAt(doc, 1, 1)) });
    mergeChalkLeeCells(state, transaction => { state = state.apply(transaction); });
    const table = state.doc.firstChild!;
    expect(chalkLeeTableLineRuns(table, "column", 0)).toEqual([[2, 3]]);
    expect(chalkLeeTableLineRuns(table, "column", 1)).toEqual([[0, 3]]);
    expect(chalkLeeTableLineRuns(table, "row", 0)).toEqual([[2, 3]]);
    expect(chalkLeeTableLineRuns(table, "row", 2)).toEqual([[0, 3]]);
  });
});
