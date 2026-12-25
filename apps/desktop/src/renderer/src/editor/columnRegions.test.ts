import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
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
  const paper = () => state([h("期末试卷", 1), p("note", "考试时间 90 分钟"), h("一、单选题（每小题 3 分，共 24 分）"), q("q1"), q("q2"), h("二、计算题"), q("q3", "计算：（1）3+4 （2）5+6"), p("free", "说明")]);

  it("offers the nearest first: the subquestions, the section by its heading, then the whole paper", () => {
    expect(labels(at(paper(), "q1"))).toEqual(["一、单选题", "整份文档"]);
    expect(labels(at(paper(), "q3"))).toEqual(["第 3 题的小题", "二、计算题", "整份文档"]);
    expect(labels(at(paper(), "free"))).toEqual(["二、计算题", "整份文档"]);
    // Under the paper's own title there is no section.
    expect(labels(at(paper(), "note"))).toEqual(["整份文档"]);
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
    const columned = state([h("二、计算题"), q("q3", "计算：（1）3+4 （2）5+6"), q("q4")], undefined, { columnCount: 2, columnGapPt: 30 });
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
    // Ticked in a run that holds others, they are set with it.
    const held = state([h("一"), run("r1", [q("q1"), q("q2"), q("q3")]), q("q4")], { boxStyles: COLS });
    expect(chalkLeeTickedRanges(held, id => id === "q1" || id === "q2")).toMatchObject({ ids: ["q1", "q2"], wider: true });
    expect(labels(at(held, "q4"), id => id === "q1" || id === "q2")[0]).toBe("勾选的题所在的这一段");
  });
});
