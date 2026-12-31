import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { chalkLeePaperFrames } from "./paperFrames";
import {
  chalkLeeBlocksColumnsTransaction, chalkLeeBoxColumnsTransaction, chalkLeeColumnsOfScope, chalkLeeColumnsScopes, chalkLeeMappedColumnsScope, chalkLeeTickedRanges, type ChalkLeeColumnsScope
} from "./columnRegions";
import { ChalkLeeBoxNode, chalkLeeBoxStyleTransaction } from "./extensions/boxNodes";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const p = (id: string, text = "内容") => schema.nodes.paragraph.create({ id }, text ? schema.text(text) : undefined);
const h = (text: string, level = 2) => schema.nodes.heading.create({ level }, schema.text(text));
const q = (id: string, text = "题干") => schema.nodes.question.create({ id, number: { mode: "auto" } }, schema.nodes.questionStem.create(null, p(`${id}-stem`, text)));
const run = (id: string, blocks: Parameters<typeof schema.nodes.box.create>[1], columns = { count: 2 }) => schema.nodes.box.create({ id, kind: "分栏", styleRef: "box.cols", label: "", columns }, blocks);
const COLS = { "box.cols": { name: "分栏", appliesTo: ["分栏"] } };
const state = (blocks: Parameters<typeof schema.nodes.doc.create>[1], layout: Partial<ChalkLeeEditorLayout> = { boxStyles: {} }, page?: Record<string, unknown>) =>
  EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout, ...(page ? { runtimePage: page } : {}) }, blocks), plugins: [history()] });
const outline = (current: EditorState) => {
  const rows: string[] = [];
  current.doc.forEach(node => rows.push(node.type.name === "box" ? `${node.attrs.kind}[${node.content.content.map(child => child.attrs.id ?? child.textContent).join(",")}]` : node.attrs.id ?? node.textContent));
  return rows;
};
const whole = (current: EditorState) => [{ from: 0, to: current.doc.content.size }];
/** The caret in the block or question with this id, or a selection from there into another. */
const at = (current: EditorState, id: string, to = "") => {
  const place = (wanted: string, end: boolean) => {
    let found = -1;
    current.doc.descendants((node, position) => {
      if (found >= 0) return false;
      if (node.attrs.id === wanted) node.descendants((child, inner) => { if (found < 0 && child.isText) found = position + 1 + inner + (end ? child.nodeSize : 0); });
      return true;
    });
    return found;
  };
  return current.apply(current.tr.setSelection(TextSelection.create(current.doc, place(id, false), to ? place(to, true) : undefined)));
};
const labels = (current: EditorState, ticked?: (id: string) => boolean) => chalkLeeColumnsScopes(current, ticked).map(scope => scope.label);
const set = (current: EditorState, scope: ChalkLeeColumnsScope, columns: Parameters<typeof chalkLeeBlocksColumnsTransaction>[2]) => {
  const transaction = scope.kind === "blocks" ? chalkLeeBlocksColumnsTransaction(current, scope.ranges, columns) : null;
  return transaction ? current.apply(transaction) : current;
};
const undone = (current: EditorState) => { let next: Transaction | undefined; undo(current, transaction => { next = transaction; }); return current.apply(next!); };

describe("setting runs of the paper in columns", () => {
  it("keeps the box that carries a lesson's name when returning to a single column", () => {
    const knowledge = { title: "周长", tags: ["测量"] };
    const block = schema.nodes.box.create({ id: "lesson", kind: "分栏", knowledge, columns: { count: 2 } }, [p("one"), p("two")]);
    const before = at(state([block]), "one");
    expect(labels(before)[0]).toBe("这一块");
    const next = before.apply(chalkLeeBoxColumnsTransaction(before, 0, null)!);
    expect(next.doc.firstChild?.attrs).toMatchObject({ id: "lesson", knowledge, columns: null });
    expect(undone(next).doc.eq(before.doc)).toBe(true);
  });

  it("keeps a question's own titled frame in a columns run but not in a visible box", () => {
    const layout = { boxStyles: { ...COLS, "box.line": { name: "边框", backgroundColor: "#eeeeee" } } };
    const question = q("q");
    const titled = question.type.create({ ...question.attrs, title: "已知面积为 16", ownLook: { boxStyleRef: "box.line" } }, question.content);
    const before = state([titled], layout);
    const columns = before.apply(chalkLeeBlocksColumnsTransaction(before, whole(before), { count: 2 })!);
    const styled = columns.apply(chalkLeeBoxStyleTransaction(columns)!);
    const run = styled.doc.firstChild!;
    expect(run.firstChild!.attrs).toMatchObject({ title: "已知面积为 16", runtimeClassFrame: { name: "box.line" } });
    expect(chalkLeeBoxStyleTransaction(styled)).toBeNull();
    const boxed = styled.apply(styled.tr.setNodeMarkup(0, undefined, { ...run.attrs, styleRef: "box.line" }));
    const updated = boxed.apply(chalkLeeBoxStyleTransaction(boxed)!);
    expect(updated.doc.firstChild!.firstChild!.attrs.runtimeClassFrame).toBeNull();
  });

  it("puts each run between headings in a block of 分栏 without a frame, the headings across the page, in one step", () => {
    const before = state([p("a"), h("一"), p("b"), p("blank", ""), p("c"), p("under", ""), h("二"), p("d"), p("一、选择题", "一、选择题"), p("e")]);
    const after = before.apply(chalkLeeBlocksColumnsTransaction(before, whole(before), { count: 2, rule: { style: "dashed" } })!);
    // Empty lines at the edge of a run would start one column lower than the other.
    expect(outline(after)).toEqual(["分栏[a]", "一", "分栏[b,blank,c]", "under", "二", "分栏[d]", "一、选择题", "分栏[e]"]);
    const middle = after.doc.child(2);
    expect(middle.attrs).toMatchObject({ kind: "分栏", label: "", columns: { count: 2, rule: { style: "dashed" } } });
    const styles = (after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles;
    expect(styles[middle.attrs.styleRef]).toMatchObject({ appliesTo: ["分栏"] });
    expect(undone(after).doc.eq(before.doc)).toBe(true);
  });

  it("uses the template's own look for 分栏 where it has one", () => {
    const before = state([p("a"), p("b")], { boxStyles: { "box.cols": { name: "两栏", appliesTo: ["分栏"], spaceBeforePt: 12 } } });
    const after = before.apply(chalkLeeBlocksColumnsTransaction(before, whole(before), { count: 3 })!);
    expect(after.doc.firstChild!.attrs.styleRef).toBe("box.cols");
    expect(Object.keys((after.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles)).toEqual(["box.cols"]);
  });

  it("joins runs set apart into one, with what stands between them, and takes them all away", () => {
    const before = at(state([h("一、单选题"), run("r1", [q("q1")]), run("r2", [q("q2")], { count: 2 }), q("q3"), h("二、填空题"), q("q4")], { boxStyles: COLS }), "q1", "q3");
    const [selected] = chalkLeeColumnsScopes(before);
    expect(selected.label).toBe("选中的 3 道题");
    expect(chalkLeeColumnsOfScope(before, selected)).toEqual({ columns: { count: 2 }, mixed: true });
    const joined = set(before, selected, { count: 2 });
    expect(outline(joined)).toEqual(["一、单选题", "分栏[q1,q2,q3]", "二、填空题", "q4"]);
    expect(undone(joined).doc.eq(before.doc)).toBe(true);
    expect(outline(set(before, selected, null))).toEqual(["一、单选题", "q1", "q2", "q3", "二、填空题", "q4"]);
  });

  it("keeps the selection and the scope through one change after another", () => {
    let current = at(state([h("一、单选题"), q("q1", "第一题"), q("q2", "第二题"), h("二、填空题")]), "q2");
    let scope: ChalkLeeColumnsScope = chalkLeeColumnsScopes(current)[0];
    for (const columns of [{ count: 2 }, { count: 3, gapPt: 30 }, null, { count: 2, rule: { style: "solid" as const, widthPt: 1, color: "#ff0000" } }]) {
      const transaction: Transaction = chalkLeeBlocksColumnsTransaction(current, scope.kind === "blocks" ? scope.ranges : [], columns)!;
      current = current.apply(transaction);
      scope = chalkLeeMappedColumnsScope(scope, transaction.mapping)!;
      expect(chalkLeeColumnsOfScope(current, scope)).toEqual({ columns, mixed: false });
      expect(current.selection.$from.parent.textContent).toBe("第二题");
      expect(outline(current)).toEqual(columns ? ["一、单选题", "分栏[q1,q2]", "二、填空题"] : ["一、单选题", "q1", "q2", "二、填空题"]);
    }
    expect(chalkLeeBlocksColumnsTransaction(current, whole(current), { count: 2, rule: { style: "solid", widthPt: 1, color: "#ff0000" } })).toBeNull();
  });

  it("takes only the columns from a framed box, which stays, and leaves framed boxes across the page", () => {
    const framed = (columns: object | null) => schema.nodes.box.create({ id: "key", kind: "知识要点", styleRef: "box.key", columns }, [p("a"), p("b")]);
    const styles = { "box.key": { border: { style: "solid" as const, widthPt: 1, color: "#000000" } } };
    const before = state([framed({ count: 2 })], { boxStyles: styles });
    const after = before.apply(chalkLeeBoxColumnsTransaction(before, 0, null)!);
    expect(outline(after)).toEqual(["知识要点[a,b]"]);
    expect(after.doc.firstChild!.attrs.columns).toBeNull();
    const between = state([p("x"), framed(null), p("y")], { boxStyles: styles });
    expect(outline(between.apply(chalkLeeBlocksColumnsTransaction(between, whole(between), { count: 2 })!))).toEqual(["分栏[x]", "知识要点[a,b]", "分栏[y]"]);
  });
});

describe("what 分栏 is set for", () => {
  const grouped = () => schema.nodes.questionGroup.create({ id: "q3", number: { mode: "auto" } }, [
    schema.nodes.questionMaterial.create(null, p("lead", "计算：")),
    schema.nodes.subQuestionList.create(null, [q("p1", "3+4"), q("p2", "5+6")])
  ]);
  const paper = () => state([h("期末试卷", 1), p("note", "考试时间 90 分钟"), h("一、单选题（每小题 3 分，共 24 分）"), q("q1"), q("q2"), h("二、计算题"), grouped(), p("free", "说明")]);

  it("offers the nearest first: the subquestions, the section by its heading, then the whole paper", () => {
    expect(labels(at(paper(), "q1"))).toEqual(["一、单选题", "整份文档"]);
    expect(labels(at(paper(), "q3"))).toEqual(["第 3 题的小题", "二、计算题", "整份文档"]);
    expect(labels(at(paper(), "free"))).toEqual(["二、计算题", "整份文档"]);
    // Under the paper's own title there is no section.
    expect(labels(at(paper(), "note"))).toEqual(["整份文档"]);
  });

  it("does not offer subquestion columns for numbered text in an ordinary stem", () => {
    const current = state([h("二、计算题"), q("plain", "计算：（1）3+4 （2）5+6"), grouped()]);
    expect(labels(at(current, "plain"))).toEqual(["二、计算题", "整份文档"]);
    expect(labels(at(current, "p2"))[0]).toBe("第 2 题的小题");
  });

  it("takes a question selected whole as the caret in it, and several blocks as selected", () => {
    const current = paper(), position = current.doc.child(0).nodeSize + current.doc.child(1).nodeSize + current.doc.child(2).nodeSize;
    expect(labels(current.apply(current.tr.setSelection(NodeSelection.create(current.doc, position))))).toEqual(["一、单选题", "整份文档"]);
    expect(labels(at(current, "q1", "q2"))).toEqual(["选中的 2 道题", "一、单选题", "整份文档"]);
    expect(labels(at(current, "q3", "free"))).toEqual(["选中的内容", "二、计算题", "整份文档"]);
    expect(labels(at(current, "q2", "q3"))).toEqual(["选中的内容", "整份文档"]);
    expect(labels(at(current, "free", "free"))).toEqual(["选中的内容", "二、计算题", "整份文档"]);
  });

  it("offers a run by itself only where its section holds more, and a drawn box as it is", () => {
    const layout = { boxStyles: { ...COLS, "box.key": { border: { style: "solid" as const, widthPt: 1, color: "#000000" } } } };
    expect(labels(at(state([h("一、单选题"), run("r1", [q("q1"), q("q2")]), q("q3")], layout), "q1"))).toEqual(["已分栏的这一段", "一、单选题", "整份文档"]);
    expect(labels(at(state([h("一、单选题"), run("r1", [q("q1"), q("q2")])], layout), "q1"))).toEqual(["一、单选题", "整份文档"]);
    expect(labels(at(state([schema.nodes.box.create({ id: "key", kind: "知识要点", styleRef: "box.key" }, [p("a")])], layout), "a"))).toEqual(["这一块", "整份文档"]);
  });

  it("sets nothing apart on a paper already in columns but a question's own subquestions", () => {
    const columned = state([h("二、计算题"), grouped(), q("q4")], undefined, { columnCount: 2, columnGapPt: 30 });
    expect(labels(at(columned, "q3"))).toEqual(["第 1 题的小题", "整份文档"]);
    expect(labels(at(columned, "q3", "q4"))).toEqual(["整份文档"]);
    expect(chalkLeeColumnsOfScope(columned, { kind: "paper", label: "" })).toEqual({ columns: { count: 2, gapPt: 30 }, mixed: false });
  });

  it("takes ticked questions that stand together, leaving one by itself", () => {
    const current = state([h("一"), q("q1"), p("blank", ""), q("q2"), q("q3"), q("q4"), h("二"), q("q5")]);
    const ticked = (ids: string[]) => chalkLeeTickedRanges(current, id => ids.includes(id));
    expect(ticked(["q1", "q2", "q4", "q5"]).ids).toEqual(["q1", "q2"]);
    expect(outline(current.apply(chalkLeeBlocksColumnsTransaction(current, ticked(["q1", "q2", "q4", "q5"]).ranges, { count: 2 })!))).toEqual(["一", "分栏[q1,blank,q2]", "q3", "q4", "二", "q5"]);
    expect(ticked(["q2", "q4"]).ranges).toEqual([]);
    expect(labels(at(current, "q1"), id => id === "q1" || id === "q2")).toEqual(["勾选的 2 道题", "一", "整份文档"]);
  });

  it("changes just the checked neighbours across a column boundary, including on repeated changes", () => {
    const before = at(state([run("r", [q("q3"), q("q4")]), q("q5"), q("q6")], { boxStyles: COLS }), "q4");
    const checked = (id: string) => id === "q4" || id === "q5";
    const [scope] = chalkLeeColumnsScopes(before, checked);
    expect(scope.label).toBe("勾选的 2 道题");
    const after = set(before, scope, { count: 3 });
    expect(outline(after)).toEqual(["分栏[q3]", "分栏[q4,q5]", "q6"]);
    expect(after.doc.firstChild!.attrs.columns).toEqual({ count: 2 });
    expect(after.doc.child(1).attrs.columns).toEqual({ count: 3 });
    expect(after.selection.$from.parent.attrs.id).toBe("q4-stem");
    const [again] = chalkLeeColumnsScopes(after, checked);
    expect(outline(set(after, again, null))).toEqual(["分栏[q3]", "q4", "q5", "q6"]);
    expect(undone(after).doc.eq(before.doc)).toBe(true);
  });

  it("keeps the two sides of a run intact when only the middle is selected", () => {
    const before = at(state([run("r", [q("q1"), q("q2"), q("q3"), q("q4")])], { boxStyles: COLS }), "q2", "q3");
    const [scope] = chalkLeeColumnsScopes(before);
    expect(scope.label).toBe("选中的 2 道题");
    if (scope.kind !== "blocks") throw new Error("Expected a block selection");
    expect(chalkLeeBlocksColumnsTransaction(before, scope.ranges, { count: 2 })).toBeNull();
    const tr = chalkLeeBlocksColumnsTransaction(before, scope.ranges, { count: 4 })!;
    const after = before.apply(tr);
    expect(outline(after)).toEqual(["分栏[q1]", "分栏[q2,q3]", "分栏[q4]"]);
    expect(after.doc.content.content.map(node => node.attrs.columns.count)).toEqual([2, 4, 2]);
    expect(new Set(after.doc.content.content.map(node => node.attrs.id)).size).toBe(3);
    const following = chalkLeeMappedColumnsScope(scope, tr.mapping)!;
    expect(outline(set(after, following, null))).toEqual(["分栏[q1]", "q2", "q3", "分栏[q4]"]);
    expect(undone(after).doc.eq(before.doc)).toBe(true);
  });

  it("frames a checked right column and the next question without enclosing the unchecked left column", () => {
    const current = state([run("r", [q("q3"), q("q4")]), q("q5")], { boxStyles: COLS });
    const { ranges } = chalkLeeTickedRanges(current, id => id !== "q3");
    const { document, window } = parseHTML("<article><section><p id='q3'></p><p id='q4'></p></section><p id='q5'></p></article>");
    const paper = document.querySelector("article")!;
    const rect = (left: number, top: number, width: number) => ({ left, top, width, height: 20, right: left + width, bottom: top + 20 });
    paper.getBoundingClientRect = () => rect(0, 0, 400) as DOMRect;
    for (const [index, node] of [...paper.querySelectorAll("p")].entries()) {
      const box = [rect(0, 0, 180), rect(220, 0, 180), rect(0, 30, 400)][index];
      node.getClientRects = () => [box] as unknown as DOMRectList;
    }
    const view = { dom: paper, state: current, nodeDOM: (pos: number) => document.getElementById(current.doc.nodeAt(pos)!.attrs.id) };
    vi.stubGlobal("HTMLElement", window.HTMLElement);
    try {
      const frames = chalkLeePaperFrames(view as unknown as EditorView, ranges, paper, 1);
      expect(frames).toHaveLength(2);
      expect(frames[0].left).toBeGreaterThan(180);
      expect(frames[1].top).toBeGreaterThan(20);
    } finally { vi.unstubAllGlobals(); }
  });

  it("never substitutes the whole paper or a shared box for nonadjacent checked questions", () => {
    const before = state([run("r", [q("q1"), q("q2"), q("q3")]), q("q4")], { boxStyles: COLS });
    const checked = (id: string) => id === "q1" || id === "q3";
    const [scope] = chalkLeeColumnsScopes(before, checked);
    expect(scope).toMatchObject({ kind: "blocks", label: "勾选的 2 道题", ranges: [] });
    expect(set(before, scope, { count: 3 })).toBe(before);
    const removed = before.apply(chalkLeeBlocksColumnsTransaction(before, chalkLeeTickedRanges(before, checked, true).ranges, null)!);
    expect(outline(removed)).toEqual(["q1", "分栏[q2]", "q3", "q4"]);
    expect(undone(removed).doc.eq(before.doc)).toBe(true);
    expect(labels(at(state([q("q1"), q("q2"), q("q3")]), "q1"), checked)).toEqual(["勾选的 2 道题", "整份文档"]);
  });

  it("keeps checked questions in a teacher's own frame out of a new run without falling back to the whole paper", () => {
    const frame = schema.nodes.box.create({ id: "frame", kind: "例题", label: "例题" }, [q("a"), q("b"), q("c")]);
    const before = at(state([q("q1"), q("q2"), frame]), "q1");
    const [inside] = chalkLeeColumnsScopes(before, id => id === "a" || id === "c");
    expect(inside).toMatchObject({ kind: "blocks", ranges: [], picked: { total: 2, boxed: 2 } });
    const [both] = chalkLeeColumnsScopes(before, id => id !== "c");
    expect(both).toMatchObject({ kind: "blocks", picked: { total: 4, together: 2, boxed: 2 } });
    const after = set(before, both, { count: 3 });
    expect(outline(after)).toEqual(["分栏[q1,q2]", "例题[a,b,c]"]);
    expect(after.doc.lastChild!.eq(frame)).toBe(true);
  });
});
