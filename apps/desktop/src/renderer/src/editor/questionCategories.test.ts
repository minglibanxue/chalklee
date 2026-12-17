import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  chalkLeeAddCategoryTransaction, chalkLeeCategoryAtSelection, chalkLeeCategoryNameIn, chalkLeeDocumentCategories, chalkLeeRemoveCategoryTransaction,
  chalkLeeSetCategoryTransaction, chalkLeeSetQuestionsCategoryTransaction
} from "./questionCategories";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const question = (id: string, category: number | null = null, number: Record<string, unknown> = { mode: "auto" }) => schema.nodes.question.create(
  { id, number, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, `第 ${id} 题`))
);
const layout = (styles?: ChalkLeeEditorLayout["styles"]) => ({ boxStyles: {}, ...(styles ? { styles } : {}) }) as unknown as ChalkLeeEditorLayout;
/** A paper with the caret in the stem of its block at `at`. */
function paper(blocks: ReturnType<typeof question>[] | Array<ReturnType<typeof text> | ReturnType<typeof question>>, at = 0, styles?: ChalkLeeEditorLayout["styles"]) {
  const doc = schema.nodes.doc.create({ runtimeLayout: layout(styles) }, blocks);
  let position = 0;
  for (let index = 0; index < at; index += 1) position += doc.child(index).nodeSize;
  // Into the block, its stem and its first paragraph when it is a question.
  const inside = doc.child(at).type.name === "paragraph" ? position + 1 : position + 3;
  return EditorState.create({ doc, selection: TextSelection.create(doc, inside), plugins: [history()] });
}
const stylesOf = (state: EditorState) => (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles;
const categoriesOf = (state: EditorState) => {
  const found: unknown[] = [];
  state.doc.forEach(node => { if (node.type.name === "question") found.push(node.attrs.category); });
  return found;
};

describe("一类、二类、三类 set from the paragraph type menu", () => {
  it("sets the question the caret is in, as one step: numbered by its class from then on", () => {
    const before = paper([question("a", null, { mode: "fixed", label: "3" }), question("b")]);
    // A question of no class is 一类.
    expect(chalkLeeCategoryAtSelection(before)).toBe(1);
    const after = before.apply(chalkLeeSetCategoryTransaction(before, 2)!);
    expect(categoriesOf(after)).toEqual([2, null]);
    // A number the question printed as it was gives way to 例1.
    expect(after.doc.child(0).attrs.number).toEqual({ mode: "auto" });
    // 二类 is in every document: nothing needs writing for it.
    expect(stylesOf(after)).toBeUndefined();
    expect(chalkLeeCategoryAtSelection(after)).toBe(2);
    // 一类 makes it plain again.
    const plain = after.apply(chalkLeeSetCategoryTransaction(after, 1)!);
    expect(categoriesOf(plain)).toEqual([null, null]);
    expect(chalkLeeDocumentCategories(plain.doc)).toEqual([1, 2, 3]);
    expect(undoDepth(plain)).toBe(2);
  });

  it("makes a line that is not a question yet a question of the class", () => {
    const before = paper([text("p", "计算 1+1。")]);
    expect(chalkLeeCategoryAtSelection(before)).toBeUndefined();
    const after = before.apply(chalkLeeSetCategoryTransaction(before, 2)!);
    expect(after.doc.child(0).type.name).toBe("question");
    expect(categoriesOf(after)).toEqual([2]);
    // Taking it back is one undo.
    let back = after;
    undo(after, transaction => { back = after.apply(transaction); });
    expect(back.doc.eq(before.doc)).toBe(true);
  });

  it("sets ticked questions at once, saying how many changed", () => {
    const before = paper([question("a"), question("b", 2), question("c")]);
    const set = chalkLeeSetQuestionsCategoryTransaction(before, new Set(["a", "b", "c"]), 2)!;
    expect(set.changed).toBe(2);
    expect(categoriesOf(before.apply(set.transaction))).toEqual([2, 2, 2]);
    expect(chalkLeeSetQuestionsCategoryTransaction(before, new Set(["b"]), 2)).toBeNull();
    // 一类 is no class written.
    expect(categoriesOf(before.apply(chalkLeeSetQuestionsCategoryTransaction(before, new Set(["b"]), 1)!.transaction))).toEqual([null, null, null]);
  });
});

describe("a document's classes", () => {
  it("are 一类 to 三类, and any the sheet lists or questions carry after them", () => {
    expect(chalkLeeDocumentCategories(paper([question("a")]).doc)).toEqual([1, 2, 3]);
    const listed = paper([question("a", 6), question("b", 2)], 0, { version: 1, paragraphs: {}, categories: { 4: { label: "变式", numberStyle: "sub" } } });
    expect(chalkLeeDocumentCategories(listed.doc)).toEqual([1, 2, 3, 4, 6]);
    expect(chalkLeeDocumentCategories(listed.doc).map(kind => chalkLeeCategoryNameIn(listed.doc, kind))).toEqual(["一类题", "二类题", "三类题", "四类题", "六类题"]);
  });

  it("adds one after 三类 with the prefix it prints, and the next after it", () => {
    const before = paper([question("a")]);
    const added = chalkLeeAddCategoryTransaction(before, "变式", { numberStyle: "sub" })!;
    expect(added.category).toBe(4);
    const after = before.apply(added.transaction);
    expect(stylesOf(after)?.categories).toEqual({ 4: { label: "变式", numberStyle: "sub" } });
    expect(chalkLeeAddCategoryTransaction(after, "跟踪训练")?.category).toBe(5);
  });

  it("takes one off: its questions are 一类 again, its looks go", () => {
    const styles = { version: 1 as const, paragraphs: { "q.4": { id: "q.4", name: "四类题", look: { color: "#aa0000" } } }, categories: { 4: { label: "变式" } } };
    const before = paper([question("a", 4), question("b", 2)], 0, styles);
    const after = before.apply(chalkLeeRemoveCategoryTransaction(before, 4)!);
    expect(categoriesOf(after)).toEqual([null, 2]);
    expect(stylesOf(after)).toBeUndefined();
    // 一类 cannot be taken off.
    expect(chalkLeeRemoveCategoryTransaction(before, 1)).toBeNull();
  });
});
