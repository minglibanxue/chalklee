import { getSchema, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Step } from "@tiptap/pm/transform";
import { GapCursor } from "@tiptap/pm/gapcursor";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap, addColumnAfter, addRowAfter, addRowBefore, mergeCells, splitCell } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { ChalkLeeBlockMathNode, ChalkLeeDocumentNode, ChalkLeeInlineMathNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode } from "./extensions/nodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { chalkLeeStructuralExtensions, insertChalkLeeParagraphAtGap } from "./extensions/questionNodes";
import { chalkLeeMathDraftIsPending, chalkLeeMathEditorKeyAction, chalkLeeMathEditorShouldStopKeyPropagation, readChalkLeeMathFieldValue, requestSelectedChalkLeeMathEdit, setChalkLeeMathFieldValue } from "./mathEditing";
import { chalkLeeOptionHasRenderableContent, chalkLeeOptionPreview } from "./extensions/authoringShared";
import { distributeChalkLeeTablePaste, handleChalkLeeTablePaste, normalizeChalkLeeTableRepeatHeaders, parseChalkLeeTablePaste, splitChalkLeeCells, wholeChalkLeeCellSelection } from "./extensions/tableCommands";
import { chalkLeeDeleteQuestionInTransaction, renumberFixedQuestionsAfterDeletion, duplicateQuestion, isChalkLeeGapCursorValid, makeChalkLeeSequentialNumbersAuto, moveQuestion } from "./extensions/questionCommands";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode,
  ChalkLeeTableNode,
  ChalkLeeTableRowNode,
  ChalkLeeTableCellNode
]);

const questionSchema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode,
  ...chalkLeeStructuralExtensions
]);

const mathSchema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode,
  ChalkLeeParagraphNode,
  ChalkLeeBlockMathNode,
  ChalkLeeInlineMathNode
]);

function tableDocument() {
  const paragraph = (id: string, text = "") => schema.nodes.paragraph.create(
    { id },
    text ? schema.text(text) : undefined
  );
  const cell = (id: string, text = "") => schema.nodes.tableCell.create(
    { id, colspan: 1, rowspan: 1 },
    paragraph(`${id}_paragraph`, text)
  );
  const rows = Array.from({ length: 3 }, (_, row) => schema.nodes.tableRow.create(
    { id: `row_${row}` },
    Array.from({ length: 3 }, (_, column) => cell(`cell_${row}_${column}`, row === 0 && column === 0 ? "甲" : ""))
  ));
  return schema.nodes.doc.create(null, schema.nodes.table.create(
    { id: "table_1", columnWidthsPt: [120, 210, 90] },
    rows
  ));
}

function cellPosition(table: NonNullable<ReturnType<typeof tableDocument>["firstChild"]>, rowIndex: number, columnIndex: number) {
  let position = 1;
  for (let row = 0; row < rowIndex; row += 1) position += table.child(row).nodeSize;
  position += 1;
  for (let column = 0; column < columnIndex; column += 1) position += table.child(rowIndex).child(column).nodeSize;
  return position;
}

describe("ChalkLee table selection model", () => {
  it("exposes the table roles required for rectangular cell selection", () => {
    expect(schema.nodes.table.spec.tableRole).toBe("table");
    expect(schema.nodes.tableRow.spec.tableRole).toBe("row");
    expect(schema.nodes.tableCell.spec.tableRole).toBe("cell");
    expect(tableDocument().firstChild?.firstChild?.attrs.heightPt).toBeNull();
    expect(tableDocument().firstChild?.firstChild?.attrs.repeatAsHeader).toBeNull();
  });

  it("persists an exact row height without changing the table grid", () => {
    let state = EditorState.create({ schema, doc: tableDocument() });
    state = state.apply(state.tr.setNodeMarkup(1, undefined, { id: "row_0", heightPt: 42.5 }));
    expect(state.doc.firstChild?.firstChild?.attrs.heightPt).toBe(42.5);
    expect(TableMap.get(state.doc.firstChild!).height).toBe(3);
    expect(TableMap.get(state.doc.firstChild!).width).toBe(3);
  });

  it("persists repeated-header semantics on a source row without duplicating model rows", () => {
    let state = EditorState.create({ schema, doc: tableDocument() });
    state = state.apply(state.tr.setNodeMarkup(1, undefined, {
      ...state.doc.firstChild?.firstChild?.attrs,
      repeatAsHeader: true
    }));

    expect(state.doc.firstChild?.childCount).toBe(3);
    expect(state.doc.firstChild?.firstChild?.attrs.repeatAsHeader).toBe(true);
    expect(state.doc.firstChild?.child(1).attrs.repeatAsHeader).toBeNull();
    expect(TableMap.get(state.doc.firstChild!).height).toBe(3);
  });

  it("keeps repeated headers contiguous when a row is inserted above them", () => {
    const doc = tableDocument();
    let state = EditorState.create({ schema, doc });
    state = state.apply(state.tr.setNodeMarkup(1, undefined, {
      ...state.doc.firstChild?.firstChild?.attrs,
      repeatAsHeader: true
    }));
    const table = state.doc.firstChild!;
    state = state.apply(state.tr.setSelection(CellSelection.create(state.doc, cellPosition(table, 0, 0))));

    expect(addRowBefore(state, (transaction) => {
      normalizeChalkLeeTableRepeatHeaders(transaction);
      state = state.apply(transaction);
    })).toBe(true);

    expect(state.doc.firstChild?.childCount).toBe(4);
    expect(state.doc.firstChild?.child(0).attrs.repeatAsHeader).toBe(true);
    expect(state.doc.firstChild?.child(1).attrs.repeatAsHeader).toBe(true);
    expect(state.doc.firstChild?.child(2).attrs.repeatAsHeader).toBeNull();
  });

  it("merges a 2 × 2 rectangle, edits its structure, and splits it again", () => {
    const doc = tableDocument();
    const table = doc.firstChild!;
    let state = EditorState.create({
      schema,
      doc,
      selection: CellSelection.create(doc, cellPosition(table, 0, 0), cellPosition(table, 1, 1))
    });
    const dispatch = (transaction: Transaction) => { state = state.apply(transaction); };

    expect(mergeCells(state, dispatch)).toBe(true);
    expect(state.doc.firstChild?.firstChild?.firstChild?.attrs).toMatchObject({ colspan: 2, rowspan: 2 });

    expect(addRowAfter(state, dispatch)).toBe(true);
    expect(addColumnAfter(state, dispatch)).toBe(true);
    expect(TableMap.get(state.doc.firstChild!).height).toBe(4);
    expect(TableMap.get(state.doc.firstChild!).width).toBe(4);
    expect(state.doc.firstChild?.firstChild?.firstChild?.attrs).toMatchObject({ colspan: 2, rowspan: 2 });

    expect(splitCell(state, dispatch)).toBe(true);
    expect(state.doc.firstChild?.firstChild?.firstChild?.attrs).toMatchObject({ colspan: 1, rowspan: 1 });
    expect(TableMap.get(state.doc.firstChild!).height).toBe(4);
    expect(TableMap.get(state.doc.firstChild!).width).toBe(4);
  });

  function mergedState(...rectangles: Array<[number, number, number, number]>) {
    let state = EditorState.create({ schema, doc: tableDocument() });
    for (const [top, left, bottom, right] of rectangles) {
      const table = state.doc.firstChild!;
      const map = TableMap.get(table);
      state = state.apply(state.tr.setSelection(CellSelection.create(
        state.doc,
        1 + map.positionAt(top, left, table),
        1 + map.positionAt(bottom, right, table)
      )));
      expect(mergeCells(state, (transaction) => { state = state.apply(transaction); })).toBe(true);
    }
    return state;
  }

  function cellSelection(state: EditorState, [anchorRow, anchorColumn]: [number, number], [headRow, headColumn]: [number, number]) {
    const table = state.doc.firstChild!;
    const map = TableMap.get(table);
    return CellSelection.create(state.doc, 1 + map.map[anchorRow * map.width + anchorColumn], 1 + map.map[headRow * map.width + headColumn]);
  }

  function selectionRect(state: EditorState) {
    const selection = state.selection as CellSelection;
    const table = state.doc.firstChild!;
    const map = TableMap.get(table);
    return map.rectBetween(selection.$anchorCell.pos - 1, selection.$headCell.pos - 1);
  }

  it("takes in the whole of a merged cell that a dragged selection cuts through, so it can be merged", () => {
    let state = mergedState([0, 0, 1, 1]);
    const cut = cellSelection(state, [1, 2], [2, 1]);
    expect(mergeCells(state.apply(state.tr.setSelection(cut)))).toBe(false);

    const whole = wholeChalkLeeCellSelection(cut)!;
    state = state.apply(state.tr.setSelection(whole));
    expect(selectionRect(state)).toEqual({ left: 0, top: 0, right: 3, bottom: 3 });
    // Still dragged from the top right towards the bottom left.
    const map = TableMap.get(state.doc.firstChild!);
    expect(whole.$anchorCell.pos - 1).toBe(map.map[2]);
    expect(whole.$headCell.pos - 1).toBe(map.map[2 * map.width]);
    expect(mergeCells(state)).toBe(true);

    expect(wholeChalkLeeCellSelection(cellSelection(state, [2, 1], [2, 2]))).toBeNull();
    expect(wholeChalkLeeCellSelection(TextSelection.create(state.doc, 3))).toBeNull();
  });

  it("splits every merged cell in the selection in one change and keeps the same cells selected", () => {
    let state = mergedState([0, 0, 0, 1], [1, 2, 2, 2]);
    expect(splitCell(state.apply(state.tr.setSelection(cellSelection(state, [0, 0], [2, 2]))))).toBe(false);
    state = state.apply(state.tr.setSelection(cellSelection(state, [0, 0], [2, 2])));
    const dispatched: Transaction[] = [];
    expect(splitChalkLeeCells(state)).toBe(true);
    expect(splitChalkLeeCells(state, (transaction) => { dispatched.push(transaction); state = state.apply(transaction); })).toBe(true);

    expect(dispatched).toHaveLength(1);
    const table = state.doc.firstChild!;
    table.forEach((row) => row.forEach((cell) => expect(cell.attrs).toMatchObject({ colspan: 1, rowspan: 1 })));
    expect(TableMap.get(table).map).toHaveLength(9);
    expect(new Set(TableMap.get(table).map).size).toBe(9);
    expect(table.child(0).child(0).textContent).toBe("甲");
    expect(state.selection).toBeInstanceOf(CellSelection);
    expect(selectionRect(state)).toEqual({ left: 0, top: 0, right: 3, bottom: 3 });

    expect(splitChalkLeeCells(state)).toBe(false);
  });
});

describe("ChalkLee rectangular table paste", () => {
  function selectedState(rowIndex: number, columnIndex: number, doc = tableDocument()) {
    const table = doc.firstChild!;
    return EditorState.create({
      schema,
      doc,
      selection: CellSelection.create(doc, cellPosition(table, rowIndex, columnIndex))
    });
  }

  function tableTexts(doc: ReturnType<typeof tableDocument>) {
    const table = doc.firstChild!;
    return Array.from({ length: table.childCount }, (_, row) =>
      Array.from({ length: table.child(row).childCount }, (_, column) => table.child(row).child(column).textContent)
    );
  }

  it("distributes a 3 × 3 TSV grid across nine cells", () => {
    let state = selectedState(0, 0);
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "1\t2\t3\n4\t5\t6\n7\t8\t9", transaction)).toMatchObject({
      startRow: 0,
      startColumn: 0,
      rowCount: 3,
      columnCount: 3,
      addedRows: 0,
      addedColumns: 0
    });
    state = state.apply(transaction);
    expect(state.selection.$from.parent.type.name).toBe("paragraph");
    expect(tableTexts(state.doc)).toEqual([
      ["1", "2", "3"],
      ["4", "5", "6"],
      ["7", "8", "9"]
    ]);
  });

  it("handles the paste once and prevents ProseMirror from inserting the raw TSV again", () => {
    const state = selectedState(0, 0);
    let dispatchedState: EditorState | null = null;
    let dispatchCount = 0;
    let preventDefaultCount = 0;
    const handled = handleChalkLeeTablePaste({
      state,
      dispatch: (transaction) => {
        dispatchCount += 1;
        dispatchedState = state.apply(transaction);
      }
    }, {
      clipboardData: { getData: () => "1\t2\t3\n4\t5\t6\n7\t8\t9" } as unknown as DataTransfer,
      preventDefault: () => { preventDefaultCount += 1; }
    });

    expect(handled).toBe(true);
    expect(dispatchCount).toBe(1);
    expect(preventDefaultCount).toBe(1);
    expect(tableTexts((dispatchedState as unknown as EditorState).doc)).toEqual([
      ["1", "2", "3"],
      ["4", "5", "6"],
      ["7", "8", "9"]
    ]);
    expect((dispatchedState as unknown as EditorState).doc.textContent).not.toContain("\t");
  });

  it("grows a simple table when a rectangular paste crosses its bottom-right boundary", () => {
    let state = selectedState(2, 2);
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "甲\t乙\n丙\t丁", transaction)).toMatchObject({
      startRow: 2,
      startColumn: 2,
      addedRows: 1,
      addedColumns: 1
    });
    state = state.apply(transaction);
    const table = state.doc.firstChild!;
    expect(TableMap.get(table)).toMatchObject({ width: 4, height: 4 });
    expect(table.attrs.columnWidthsPt).toHaveLength(4);
    expect(tableTexts(state.doc).slice(2)).toEqual([
      ["", "", "甲", "乙"],
      ["", "", "丙", "丁"]
    ]);
  });

  it("distributes newline rows from a text cursor inside the current cell", () => {
    const doc = tableDocument();
    const table = doc.firstChild!;
    let state = EditorState.create({
      schema,
      doc,
      selection: TextSelection.create(doc, cellPosition(table, 1, 0) + 2)
    });
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "上\n下", transaction)).toMatchObject({
      startRow: 1,
      startColumn: 0,
      rowCount: 2,
      columnCount: 1
    });
    state = state.apply(transaction);
    expect(tableTexts(state.doc).map((row) => row[0])).toEqual(["甲", "上", "下"]);
  });

  it("leaves a single text segment and an irregular grid to native paste", () => {
    expect(parseChalkLeeTablePaste("普通单段文本")).toBeNull();
    expect(parseChalkLeeTablePaste("A\tB\nC")).toBeNull();
    const state = selectedState(0, 0);
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "普通单段文本", transaction)).toBeNull();
    expect(transaction.docChanged).toBe(false);
  });

  it("fails closed for a table with merged cells", () => {
    let state = selectedState(0, 0);
    expect(mergeCells(state, (transaction) => { state = state.apply(transaction); })).toBe(false);
    const table = state.doc.firstChild!;
    state = state.apply(state.tr.setSelection(CellSelection.create(
      state.doc,
      cellPosition(table, 0, 0),
      cellPosition(table, 1, 1)
    )));
    expect(mergeCells(state, (transaction) => { state = state.apply(transaction); })).toBe(true);
    const mergedTable = state.doc.firstChild!;
    const map = TableMap.get(mergedTable);
    state = state.apply(state.tr.setSelection(CellSelection.create(
      state.doc,
      1 + map.positionAt(2, 2, mergedTable)
    )));
    const transaction = state.tr;
    expect(distributeChalkLeeTablePaste(state, "A\tB\nC\tD", transaction)).toBeNull();
    expect(transaction.docChanged).toBe(false);
  });
});

describe("ChalkLee visual math-field bridge", () => {
  it("reads the canonical MathLive value instead of the HTML attribute", () => {
    const field = {
      getValue: () => "\\frac{1}{2}",
      getAttribute: () => "stale"
    } as unknown as Parameters<typeof readChalkLeeMathFieldValue>[0];

    expect(readChalkLeeMathFieldValue(field)).toBe("\\frac{1}{2}");
  });

  it("updates MathLive through setValue when the LaTeX source changes", () => {
    let value = "";
    const field = {
      setValue: (next: string) => { value = next; }
    } as unknown as Parameters<typeof setChalkLeeMathFieldValue>[0];

    setChalkLeeMathFieldValue(field, "\\sqrt{x^2+y^2}");
    expect(value).toBe("\\sqrt{x^2+y^2}");
  });

  it("keeps keyboard commit and cancel behavior explicit for both editor surfaces", () => {
    expect(chalkLeeMathEditorKeyAction({ key: "Enter", metaKey: false, ctrlKey: false }, "visual")).toBe("commit");
    expect(chalkLeeMathEditorKeyAction({ key: "Enter", metaKey: false, ctrlKey: false }, "source")).toBeNull();
    expect(chalkLeeMathEditorKeyAction({ key: "Enter", metaKey: true, ctrlKey: false }, "source")).toBe("commit");
    expect(chalkLeeMathEditorKeyAction({ key: "Enter", metaKey: false, ctrlKey: true }, "source")).toBe("commit");
    expect(chalkLeeMathEditorKeyAction({ key: "Escape", metaKey: false, ctrlKey: false }, "source")).toBe("cancel");
    expect(chalkLeeMathEditorKeyAction({ key: "x", metaKey: false, ctrlKey: false }, "visual")).toBeNull();
  });

  it("lets the global save shortcut escape the formula dialog and detects transient drafts", () => {
    expect(chalkLeeMathEditorShouldStopKeyPropagation({ key: "s", metaKey: true, ctrlKey: false })).toBe(false);
    expect(chalkLeeMathEditorShouldStopKeyPropagation({ key: "S", metaKey: false, ctrlKey: true })).toBe(false);
    expect(chalkLeeMathEditorShouldStopKeyPropagation({ key: "Enter", metaKey: false, ctrlKey: false })).toBe(true);
    expect(chalkLeeMathEditorShouldStopKeyPropagation({ key: "s", metaKey: false, ctrlKey: false })).toBe(true);
    expect(chalkLeeMathDraftIsPending("x^2 + 1", "x^2")).toBe(true);
    expect(chalkLeeMathDraftIsPending("  x^2  ", "x^2")).toBe(false);
  });

  it("opens the selected formula editor through the keyboard request path", () => {
    const formula = mathSchema.nodes.blockMath.create({ id: "math_1", latex: "x^2" });
    const doc = mathSchema.nodes.doc.create(null, formula);
    const state = EditorState.create({
      schema: mathSchema,
      doc,
      selection: NodeSelection.create(doc, 0)
    });
    let requestCount = 0;
    const target = {
      dispatchEvent: () => {
        requestCount += 1;
        return true;
      }
    };
    const editor = {
      state,
      view: { dom: target }
    } as unknown as Editor;

    expect(requestSelectedChalkLeeMathEdit(editor)).toBe(true);
    expect(requestCount).toBe(1);
  });
});

describe("ChalkLee option empty-state detection", () => {
  const optionSchema = getSchema([
    StarterKit.configure({ document: false, paragraph: false }),
    ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeInlineMathNode,
    ChalkLeeImageNode, ChalkLeeInlineImageNode, ...chalkLeeStructuralExtensions
  ]);
  const option = (type?: string) => optionSchema.nodes.option.create({ label: "A" },
    type === "image" ? optionSchema.nodes.image.create({ assetId: "diagram" })
      : optionSchema.nodes.paragraph.create(null, [
        optionSchema.text(" "),
        ...(type ? [optionSchema.nodes[type].create({ assetId: "diagram", latex: "x^2" })] : [])
      ]));

  it.each(["mathInline", "image", "imageInline"])("treats a %s-only option as authored content", type => {
    const node = option(type);
    node.check();
    expect(chalkLeeOptionHasRenderableContent(node)).toBe(true);
    expect(chalkLeeOptionPreview(node)).toBe(type === "mathInline" ? "x^2" : "[图片]");
  });

  it("keeps the empty hint for a whitespace-only paragraph", () => {
    const node = option();
    expect(chalkLeeOptionHasRenderableContent(node)).toBe(false);
    expect(chalkLeeOptionPreview(node)).toBe("空白选项");
  });
});

describe("ChalkLee question/outside-text boundary", () => {
  function question(id: string, text: string) {
    const paragraph = questionSchema.nodes.paragraph.create(
      { id: `${id}_paragraph` },
      questionSchema.text(text)
    );
    const stem = questionSchema.nodes.questionStem.create({ id: `${id}_stem` }, paragraph);
    return questionSchema.nodes.question.create({
      id,
      kind: "general",
      number: { mode: "auto" }
    }, stem);
  }

  it("uses a gap cursor after a question and turns Enter into a free paragraph", () => {
    const first = question("question_1", "第一题");
    const second = question("question_2", "第二题");
    const document = questionSchema.nodes.doc.create(null, [first, second]);
    const gapPosition = first.nodeSize;
    let state = EditorState.create({
      schema: questionSchema,
      doc: document,
      selection: new GapCursor(document.resolve(gapPosition))
    });

    expect(isChalkLeeGapCursorValid(document.resolve(gapPosition))).toBe(true);
    const transaction = state.tr;
    expect(insertChalkLeeParagraphAtGap(transaction)).toBe(true);
    state = state.apply(transaction);
    expect(state.doc.content.content.map((node) => node.type.name)).toEqual([
      "question",
      "paragraph",
      "question"
    ]);
    expect(state.selection.$from.parent.type.name).toBe("paragraph");
  });
});

describe("ChalkLee pasted question numbers", () => {
  const numberedPaper = (...numbers: Array<Record<string, unknown>>) => questionSchema.nodes.doc.create(null, numbers.map((number, index) =>
    questionSchema.nodes.question.create({ id: `q${index}`, number }, questionSchema.nodes.questionStem.create(
      { id: `stem${index}` },
      questionSchema.nodes.paragraph.create({ id: `body${index}` }, questionSchema.text(`第 ${index + 1} 题`))
    ))
  ));
  const numbersAfter = (doc: ReturnType<typeof numberedPaper>) => {
    const transaction = EditorState.create({ doc }).tr;
    const changed = makeChalkLeeSequentialNumbersAuto(transaction);
    const numbers: unknown[] = [];
    transaction.doc.forEach(node => numbers.push(node.attrs.number));
    return { changed, numbers, undoable: transaction.steps.length };
  };

  it("become automatic when they continue the paper's 1, 2, 3…", () => {
    const result = numbersAfter(numberedPaper({ mode: "auto" }, { mode: "auto" }, { mode: "fixed", label: "3" }, { mode: "fixed", label: "4" }));
    expect(result.changed).toBe(true);
    expect(result.numbers).toEqual([{ mode: "auto" }, { mode: "auto" }, { mode: "auto" }, { mode: "auto" }]);
    expect(result.undoable).toBe(2);
  });

  it("stay as pasted when the paper does not read 1, 2, 3…", () => {
    const result = numbersAfter(numberedPaper({ mode: "auto" }, { mode: "fixed", label: "13" }, { mode: "fixed", label: "14" }));
    expect(result.changed).toBe(false);
    expect(result.numbers.slice(1)).toEqual([{ mode: "fixed", label: "13" }, { mode: "fixed", label: "14" }]);
    expect(result.undoable).toBe(0);
  });

  const numbersAfterPaste = (doc: ReturnType<typeof numberedPaper>, pastedFrom: number, pastedCount: number) => {
    const transaction = EditorState.create({ doc }).tr;
    const positions: number[] = [];
    doc.forEach((_node, position) => positions.push(position));
    const to = positions[pastedFrom + pastedCount] ?? doc.content.size;
    const changed = makeChalkLeeSequentialNumbersAuto(transaction, { from: positions[pastedFrom], to });
    const numbers: unknown[] = [];
    transaction.doc.forEach(node => numbers.push(node.attrs.number?.mode === "fixed" ? node.attrs.number.label : "auto"));
    return { changed, numbers };
  };
  const fixed = (label: string) => ({ mode: "fixed", label });

  it("continue the paper's numbering when another paper's 1, 2, 3 is pasted after its questions", () => {
    expect(numbersAfterPaste(numberedPaper({ mode: "auto" }, { mode: "auto" }, { mode: "auto" }, fixed("1"), fixed("2"), fixed("3")), 3, 3))
      .toEqual({ changed: true, numbers: ["auto", "auto", "auto", "auto", "auto", "auto"] });
    expect(numbersAfterPaste(numberedPaper({ mode: "auto" }, fixed("1"), fixed("2"), { mode: "auto" }), 1, 2))
      .toEqual({ changed: true, numbers: ["auto", "auto", "auto", "auto"] });
  });

  it("keeps the continuation, caret and history when a long numbered batch is pasted", () => {
    const complete = numberedPaper(fixed("1"), ...Array.from({ length: 32 }, (_, i) => fixed(String(i + 1))), fixed("34"));
    const before = questionSchema.nodes.doc.create(null, [complete.firstChild!, complete.lastChild!]);
    const batch = complete.content.cut(complete.firstChild!.nodeSize, complete.content.size - complete.lastChild!.nodeSize);
    const from = before.firstChild!.nodeSize;
    let state = EditorState.create({ doc: before, selection: TextSelection.create(before, from + 3), plugins: [history()] });
    const tr = state.tr.insert(from, batch);
    const caret = tr.selection.from;
    expect(makeChalkLeeSequentialNumbersAuto(tr, { from, to: from + batch.size })).toBe(true);
    const apply = (change: Transaction) => { state = state.apply(change); };
    apply(tr);
    const edited = state.doc;
    expect(edited.content.content.every(question => question.attrs.number.mode === "auto")).toBe(true);
    expect(state.selection.from).toBe(caret);
    expect(undo(state, apply)).toBe(true);
    expect(state.doc.eq(before)).toBe(true);
    expect(redo(state, apply)).toBe(true);
    expect(state.doc.eq(edited)).toBe(true);
  });

  it("become automatic after an excerpt too, so the excerpt's run takes them in, but stay when they do not restart at 1", () => {
    expect(numbersAfterPaste(numberedPaper(fixed("13"), fixed("14"), fixed("1"), fixed("2")), 2, 2))
      .toEqual({ changed: true, numbers: ["13", "14", "auto", "auto"] });
    expect(numbersAfterPaste(numberedPaper({ mode: "auto" }, fixed("7"), fixed("8")), 1, 2))
      .toEqual({ changed: false, numbers: ["auto", "7", "8"] });
  });

  it("follow their place when questions are moved or duplicated, section by section", () => {
    const heading = questionSchema.nodes.paragraph.create({ id: "heading" }, questionSchema.text("二、填空题"));
    const paper = numberedPaper(fixed("1"), fixed("2"), fixed("3"), fixed("1"), fixed("2"));
    let state = EditorState.create({ doc: questionSchema.nodes.doc.create(null, [paper.child(0), paper.child(1), paper.child(2), heading, paper.child(3), paper.child(4)]) });
    const editor = { get state() { return state; }, schema: questionSchema, view: { dispatch: (tr: Transaction) => { state = state.apply(tr); } } } as unknown as Editor;
    const shown = () => {
      const numbers: string[] = [];
      state.doc.forEach(node => { if (node.type.name === "question") numbers.push(`${node.textContent.replace(/[第 题]/g, "")}:${node.attrs.number.label}`); });
      return numbers.join(" ");
    };
    moveQuestion(editor, 0, 1);
    expect(shown()).toBe("2:1 1:2 3:3 4:1 5:2");
    duplicateQuestion(editor, 0);
    expect(shown()).toBe("2:1 2:2 1:3 3:4 4:1 5:2");
    // A copy of 例1 is 例2, not another 例1.
    state = EditorState.create({ doc: numberedPaper(fixed("例1"), fixed("例2")) });
    duplicateQuestion(editor, 0);
    expect(shown()).toBe("1:例1 1:例2 2:例3");
  });

  it("keeps the caret and intervening text edits when undoing a long run of fixed numbers", () => {
    const doc = numberedPaper(...Array.from({ length: 64 }, (_, i) => fixed(String(101 + i))));
    const caret = doc.content.size - 4;
    let state = EditorState.create({ doc, selection: TextSelection.create(doc, caret), plugins: [history()] });
    const apply = (tr: Transaction) => { state = state.apply(tr); };
    const removedSize = doc.firstChild!.nodeSize;
    const deletion = state.tr.delete(0, removedSize);
    renumberFixedQuestionsAfterDeletion(deletion, 0, 101);
    // A serialized transaction must produce the same paper, including the unedited prompts.
    const replay = state.tr;
    for (const step of deletion.steps) replay.step(Step.fromJSON(questionSchema, JSON.parse(JSON.stringify(step))));
    expect(replay.doc.eq(deletion.doc)).toBe(true);
    apply(closeHistory(deletion));
    expect(state.selection.from).toBe(caret - removedSize);
    expect(state.doc.lastChild!.attrs.number).toEqual(fixed("163"));
    apply(state.tr.insertText("甲").setMeta("addToHistory", false));
    expect(undo(state, apply)).toBe(true);
    expect(state.doc.childCount).toBe(64);
    expect(state.doc.lastChild!.attrs.number).toEqual(fixed("164"));
    expect(state.doc.lastChild!.textContent).toContain("甲");
    expect(redo(state, apply)).toBe(true);
    expect(state.doc.childCount).toBe(63);
    expect(state.doc.lastChild!.textContent).toContain("甲");
    expect(state.doc.lastChild!.attrs.number).toEqual(fixed("163"));
  });

  it("keeps a deleted group and the remaining fixed run together through undo and redo", () => {
    const items = numberedPaper(...Array.from({ length: 15 }, (_, i) => fixed("例" + (i + 10))), fixed("例1"));
    const group = questionSchema.nodes.questionGroup.create({ id: "group", number: fixed("例10") }, [
      questionSchema.nodes.questionMaterial.create({ id: "material" }, questionSchema.nodes.paragraph.create({ id: "body" })),
      questionSchema.nodes.subQuestionList.create({ id: "list" }, items.child(0))
    ]);
    const doc = items.copy(items.content.replaceChild(0, group));
    let state = EditorState.create({ doc, plugins: [history(), chalkLeeFixedNumberRunsPlugin()] });
    const apply = (tr: Transaction) => { state = state.apply(tr); };
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, 0, true)).toBe(true);
    apply(closeHistory(tr));
    const deleted = state.doc;
    expect(deleted.firstChild!.attrs.number).toEqual(fixed("例10"));
    expect(deleted.child(13).attrs.number).toEqual(fixed("例23"));
    expect(deleted.lastChild).toBe(items.lastChild);
    expect(undo(state, apply)).toBe(true);
    expect(state.doc.eq(doc)).toBe(true);
    expect(redo(state, apply)).toBe(true);
    expect(state.doc.eq(deleted)).toBe(true);
  });

  it("includes additional removals made before the deletion is dispatched", () => {
    const doc = numberedPaper(fixed("A4"), fixed("A5"), fixed("A6"), fixed("A7"));
    const state = EditorState.create({ doc, plugins: [chalkLeeFixedNumberRunsPlugin()] });
    const tr = state.tr;
    expect(chalkLeeDeleteQuestionInTransaction(state, tr, 0, true)).toBe(true);
    tr.delete(0, tr.doc.firstChild!.nodeSize);
    const next = state.apply(tr);
    expect(next.doc.firstChild!.attrs.number).toEqual(fixed("A4"));
    expect(next.doc.lastChild!.attrs.number).toEqual(fixed("A5"));
  });

  it("follow a fixed-number excerpt through inserting, deleting, undo and redo", () => {
    let state = EditorState.create({ doc: numberedPaper(fixed("4"), fixed("5"), fixed("6"), fixed("7")), plugins: [history(), chalkLeeFixedNumberRunsPlugin()] });
    const apply = (transaction: Transaction) => { state = state.apply(transaction); };
    const shown = () => {
      const numbers: string[] = [];
      state.doc.forEach(node => numbers.push(node.attrs.number?.mode === "fixed" ? node.attrs.number.label : "auto"));
      return numbers;
    };
    const after = (index: number) => {
      let position = 0;
      state.doc.forEach((node, at, childIndex) => { if (childIndex === index) position = at + node.nodeSize; });
      return position;
    };
    const fresh = questionSchema.nodes.question.create({ id: "new", number: { mode: "auto" } }, questionSchema.nodes.questionStem.create(
      { id: "new-stem" }, questionSchema.nodes.paragraph.create({ id: "new-body" }, questionSchema.text("新题"))
    ));

    apply(closeHistory(state.tr.insert(after(1), fresh)));
    expect(shown()).toEqual(["4", "5", "6", "7", "8"]);
    const second = state.doc.child(1);
    apply(closeHistory(state.tr.delete(after(0), after(0) + second.nodeSize)));
    expect(shown()).toEqual(["4", "5", "6", "7"]);
    undo(state, apply);
    expect(shown()).toEqual(["4", "5", "6", "7", "8"]);
    undo(state, apply);
    expect(shown()).toEqual(["4", "5", "6", "7"]);
    expect(state.doc.textContent).not.toContain("新题");
    redo(state, apply);
    expect(shown()).toEqual(["4", "5", "6", "7", "8"]);
  });
});
