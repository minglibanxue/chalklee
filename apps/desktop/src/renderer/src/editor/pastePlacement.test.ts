import { getSchema, type JSONContent } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import { Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import type { EditorView } from "@tiptap/pm/view";
import { describe, expect, it } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { ChalkLeeTableKeyboardExtension } from "./extensions/tableCommands";
import { placeChalkLeePaste } from "./pastePlacement";

const schema = getSchema(chalkLeeExtensions as never);
const line = (text: string): JSONContent => ({ type: "paragraph", content: [{ type: "text", text }] });
const heading = (text: string): JSONContent => ({ ...line(text), type: "heading" });
const cell = (text: string, attrs = {}): JSONContent => ({ type: "tableCell", attrs, content: [line(text)] });
const row = (cells: JSONContent[], attrs = {}): JSONContent => ({ type: "tableRow", attrs, content: cells });
const table = (rows: JSONContent[], attrs = {}): JSONContent => ({ type: "table", attrs, content: rows });
const option = (label: string, text: string): JSONContent => ({ type: "option", attrs: { label }, content: [line(text)] });
const question = (stem: string, ...parts: JSONContent[]): JSONContent => ({ type: "question", content: [{ type: "questionStem", content: [line(stem)] }, ...parts] });
const options = (...content: JSONContent[]): JSONContent => ({ type: "optionGroup", content });
const answer = (text: string): JSONContent => ({ type: "questionAnswer", content: [line(text)] });
const doc = (...content: JSONContent[]) => schema.nodeFromJSON({ type: "doc", content });

/** Where `text` is in the document. */
function find(node: ProseMirrorNode, text: string) {
  let found = -1;
  node.descendants((child, position) => { if (found < 0 && child.isText && child.text!.includes(text)) found = position + child.text!.indexOf(text); });
  return found;
}
const at = (node: ProseMirrorNode, text: string) => EditorState.create({ doc: node, selection: TextSelection.create(node, find(node, text) + text.length) });
const dragged = (node: ProseMirrorNode, from: string, to: string) => node.slice(find(node, from), find(node, to) + to.length, true);
const whole = (...content: JSONContent[]) => new Slice(doc(...content).content, 0, 0);
function pasted(state: EditorState, slice: Slice) {
  const transaction = state.tr;
  expect(placeChalkLeePaste(transaction, slice)).toBe(true);
  transaction.doc.check();
  return transaction.doc;
}
const names = (node: ProseMirrorNode) => node.children.map(child => child.type.name);

describe("a paste that does not fit where the caret is", () => {
  const paper = doc(table([row([cell("甲"), cell("乙")]), row([cell("丙"), cell("丁")])]), question("题干", options(option("A", "一"), option("B", "二"))), line("末尾"));

  it("puts a heading or a question into a table cell as lines, with the table still whole", () => {
    const titled = pasted(at(paper, "甲"), whole(heading("标题")));
    expect(names(titled)).toEqual(names(paper));
    expect(titled.firstChild!.firstChild!.firstChild!.textContent).toBe("甲标题");
    const asked = pasted(at(paper, "甲"), whole(question("新题", options(option("A", "对"), option("B", "错")))));
    expect(names(asked)).toEqual(names(paper));
    expect(asked.firstChild!.firstChild!.firstChild!.children.map(child => child.textContent)).toEqual(["甲新题", "A. 对", "B. 错"]);
  });

  it("puts a whole question after the one the caret is in", () => {
    for (const spot of ["题干", "一"]) {
      const placed = pasted(at(paper, spot), whole(question("新题", answer("答"))));
      expect(names(placed)).toEqual(["table", "question", "question", "paragraph"]);
      expect(placed.child(1).eq(paper.child(1))).toBe(true);
      expect(placed.child(2).textContent).toBe("新题答");
    }
  });

  it("keeps the words of a question copied without its stem, and the whole ones after it", () => {
    const source = doc(question("第一题", options(option("A", "甲一"), option("B", "甲二")), answer("甲答")), question("第二题"));
    const placed = pasted(at(paper, "题干"), dragged(source, "二", "第二题"));
    expect(placed.child(1).eq(paper.child(1))).toBe(true);
    expect(placed.children.slice(2).map(child => [child.type.name, child.textContent]))
      .toEqual([["paragraph", "B. 二"], ["paragraph", "甲答"], ["question", "第二题"], ["paragraph", "末尾"]]);
  });

  it("keeps a question, or a group, dragged over from its stem into its other parts, and words of a stem words", () => {
    const source = doc(line("前"), { type: "questionGroup", content: [
      { type: "questionMaterial", content: [line("材料一"), line("材料二")] },
      { type: "subQuestionList", content: [question("甲问"), question("乙问", options(option("A", "对"), option("B", "错"))), question("丙问")] }
    ] });
    for (const spot of ["末尾", "题干", "一"]) {
      const group = pasted(at(paper, spot), dragged(source, "材料一", "丙问")).children.find(node => node.type.name === "questionGroup")!;
      expect(names(group)).toEqual(["questionMaterial", "subQuestionList"]);
      expect(group.eq(source.child(1))).toBe(true);
    }
    const some = pasted(at(paper, "末尾"), dragged(source, "二", "甲")).lastChild!;
    expect([some.type.name, some.textContent]).toEqual(["questionGroup", "二甲"]);
    const one = pasted(at(paper, "末尾"), dragged(source, "乙问", "错")).lastChild!;
    expect(one.eq(source.child(1).child(1).child(1))).toBe(true);
    const both = doc(question("第一题", options(option("A", "甲一"), option("B", "甲二"))), question("第二题", options(option("A", "乙一"), option("B", "乙二"))));
    const two = pasted(at(paper, "末尾"), dragged(both, "第一题", "乙二"));
    expect([two.child(3), two.child(4)].every((node, index) => node.eq(both.child(index)))).toBe(true);
    expect(placeChalkLeePaste(at(paper, "末尾").tr, dragged(source, "材料一", "材料二"))).toBe(false);
  });

  it("gives options pasted into a question letters of their own and leaves its own as they were", () => {
    const source = doc(question("别的题", options(option("A", "三"), option("B", "四"))));
    const group = pasted(at(paper, "一"), dragged(source, "三", "四")).child(1).child(1);
    expect(group.children.map(child => `${child.attrs.label}${child.textContent}`)).toEqual(["A一", "C三", "D四", "B二"]);
  });

  it("keeps cells a table in text, and words from one cell words", () => {
    const placed = pasted(at(paper, "末尾"), dragged(paper, "乙", "丙"));
    expect(names(placed)).toEqual([...names(paper), "table"]);
    expect(placed.lastChild!.children.map(child => child.textContent)).toEqual(["乙", "丙"]);
    const cells = (from: string, to: string) => CellSelection.create(paper, find(paper, from) - 2, find(paper, to) - 2).content();
    for (const [from, to, rows] of [["甲", "丙", ["甲", "丙"]], ["丙", "丁", ["丙丁"]]] as const)
      expect(pasted(at(paper, "题干"), cells(from, to)).child(1).firstChild!.lastChild!.children.map(child => child.textContent)).toEqual(rows);
    expect(pasted(at(paper, "末尾"), cells("甲", "甲")).lastChild!.textContent).toBe("末尾甲");
    const words = doc(table([row([{ type: "tableCell", content: [line("上"), line("下")] }])]));
    expect(names(at(paper, "末尾").tr.replaceSelection(dragged(words, "上", "下")).doc)).toEqual([...names(paper), "paragraph"]);
    expect(placeChalkLeePaste(at(paper, "末尾").tr, dragged(words, "上", "下"))).toBe(false);
  });

  it("leaves to the editor what fits as it is", () => {
    expect(placeChalkLeePaste(at(paper, "甲").tr, whole(line("一行")))).toBe(false);
    expect(placeChalkLeePaste(at(paper, "末尾").tr, whole(question("新题")))).toBe(false);
    expect(placeChalkLeePaste(at(paper, "题干").tr, whole(table([row([cell("a")])])))).toBe(false);
  });
});

describe("cells pasted into a table", () => {
  const widths = (node: ProseMirrorNode) => [node.attrs.columnWidthsPt?.length, TableMap.get(node).width];
  const paste = (from: ProseMirrorNode | EditorState, spot: string, slice: Slice) => {
    const plugins = ChalkLeeTableKeyboardExtension.config.addProseMirrorPlugins!.call({} as never);
    const view = {
      state: EditorState.create({ ...(from instanceof EditorState ? { doc: from.doc, selection: from.selection } : { doc: from, selection: TextSelection.create(from, find(from, spot)) }), plugins: [history(), ...plugins] }),
      dispatch(transaction: Transaction) { view.state = view.state.apply(transaction); }
    };
    for (const plugin of plugins) if (plugin.props.handlePaste?.call(plugin, view as unknown as EditorView, undefined as never, slice)) return view;
    throw new Error("the table took no paste");
  };
  const merged = doc(line("前面一段"), line("前面二段"), line("前面三段"),
    table([row([cell("高", { rowspan: 3 }), cell("a")]), row([cell("b")]), row([cell("c")])], { columnWidthsPt: [50, 70] }), line("后面"));

  it("splits a cell merged down past them in place, and one undo brings it back", () => {
    const view = paste(merged, "高", whole(table([row([cell("1"), cell("2")])])));
    const { doc: after, selection } = view.state;
    after.check();
    expect(after.childCount).toBe(merged.childCount);
    [0, 1, 2, 4].forEach(index => expect(after.child(index).eq(merged.child(index))).toBe(true));
    expect(after.child(3).children.map(child => child.children.map(item => [item.textContent, item.attrs.rowspan])))
      .toEqual([[["1", 1], ["2", 1]], [["", 2], ["b", 1]], [["c", 1]]]);
    expect(selection).toBeInstanceOf(CellSelection);
    undo(view.state, view.dispatch);
    expect(view.state.doc.eq(merged)).toBe(true);
  });

  it("takes cells whose last one is merged down from the row above", () => {
    const small = doc(table([row([cell("a"), cell("b")]), row([cell("c"), cell("d")])]), line("后面"));
    const view = paste(small, "b", whole(table([row([cell("1"), cell("2", { rowspan: 2 })]), row([cell("3")])])));
    expect(view.state.doc.firstChild!.children.map(child => child.children.map(item => [item.textContent, item.attrs.rowspan])))
      .toEqual([[["a", 1], ["1", 1], ["2", 2]], [["c", 1], ["3", 1]]]);
  });

  it("fills the selected cells, and only those", () => {
    const grid = doc(table([row([cell("a"), cell("b"), cell("c")]), row([cell("d"), cell("e"), cell("f")])]));
    const over = (slice: Slice) => {
      const state = EditorState.create({ doc: grid, selection: CellSelection.create(grid, find(grid, "a") - 2, find(grid, "e") - 2) });
      return paste(state, "", slice).state.doc.firstChild!.children.map(child => child.children.map(item => item.textContent));
    };
    expect(over(whole(heading("标题")))).toEqual([["标题", "标题", "c"], ["标题", "标题", "f"]]);
    expect(over(whole(table([row([cell("1"), cell("2"), cell("3")])])))).toEqual([["1", "2", "c"], ["1", "2", "f"]]);
    expect(over(whole(table([row([cell("长", { colspan: 3 })])])))).toEqual([["长", "c"], ["长", "f"]]);
  });

  it("gives columns a paste adds a width, and keeps header rows at the top", () => {
    const small = doc(table([row([cell("a"), cell("b")], { repeatAsHeader: true }), row([cell("c"), cell("d")], { repeatAsHeader: true }), row([cell("e"), cell("f")])],
      { columnWidthsPt: [60, 60] }));
    const view = paste(small, "b", whole(table([row([cell("1"), cell("2"), cell("3")])])));
    const after = view.state.doc.firstChild!;
    expect(widths(after)).toEqual([4, 4]);
    expect(after.children.map(child => Boolean(child.attrs.repeatAsHeader))).toEqual([true, true, false]);
  });
});
