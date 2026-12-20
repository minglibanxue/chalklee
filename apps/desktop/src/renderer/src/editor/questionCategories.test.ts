import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo, undoDepth } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  chalkLeeAddQuestionKindTransaction, chalkLeeCategoryAtSelection, chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn, chalkLeeDocumentCategories, chalkLeePrefixOwner,
  chalkLeeQuestionKindChoiceTransaction, chalkLeeQuestionPrefixTransaction, chalkLeeQuestionsOfKindTransaction, chalkLeeRemoveCategoryTransaction, chalkLeeRenameQuestionKindTransaction,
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

describe("a document's kinds of question", () => {
  it("are 普通题, 例题 and 练习, and any the sheet lists or questions carry after them, each by its own name", () => {
    expect(chalkLeeDocumentCategories(paper([question("a")]).doc)).toEqual([1, 2, 3]);
    const listed = paper([question("a", 6), question("b", 2)], 0, { version: 1, paragraphs: {}, categories: { 4: { label: "变式", numberStyle: "sub" } } });
    expect(chalkLeeDocumentCategories(listed.doc)).toEqual([1, 2, 3, 4, 6]);
    expect(chalkLeeDocumentCategories(listed.doc).map(kind => chalkLeeCategoryNameIn(listed.doc, kind))).toEqual(["普通题", "例题", "练习", "变式", "六类题"]);
  });

  it("takes another by its name, printing it before its numbers, and looks as the style for such a name does", () => {
    const styled = { version: 1 as const, paragraphs: { "q.3": { id: "q.3", name: "三类题", look: { color: "#aa0000" } } }, categories: { 3: { numberLook: "duo" as const } } };
    const before = paper([question("a"), question("b")], 0, styled);
    // 变式 counts on from the question before it; 跟踪训练 is for 练习's look.
    const first = before.apply(chalkLeeAddQuestionKindTransaction(before, "变式")!.transaction);
    expect(stylesOf(first)?.categories?.["4"]).toMatchObject({ label: "变式", numberStyle: "sub" });
    const added = chalkLeeAddQuestionKindTransaction(first, " 跟踪训练 ")!;
    expect(added).toMatchObject({ category: 5, added: true });
    const after = first.apply(added.transaction);
    expect(stylesOf(after)?.categories?.["5"]).toMatchObject({ label: "跟踪训练", numberLook: "duo" });
    expect(stylesOf(after)?.paragraphs["q.5"]?.look).toEqual({ color: "#aa0000" });
    expect(chalkLeeCategoryFirstNumber(after.doc, 5)).toBe("跟踪训练1");
    // The one it has by that name is given back; a name with no letters is none.
    expect(chalkLeeAddQuestionKindTransaction(after, "跟踪训练")).toMatchObject({ category: 5, added: false });
    expect(chalkLeeAddQuestionKindTransaction(after, "  ")).toBeNull();
  });

  it("is added and given to the question in one step to undo", () => {
    const before = paper([question("a"), question("b")]);
    const after = before.apply(chalkLeeQuestionKindChoiceTransaction(before, "kind:question:跟踪训练", (state, category) => chalkLeeSetCategoryTransaction(state, category))!);
    expect(categoriesOf(after)).toEqual([4, null]);
    expect(undoDepth(after)).toBe(1);
    let back = after;
    undo(back, tr => { back = back.apply(tr); });
    expect(back.doc.eq(before.doc)).toBe(true);
  });

  it("keeps its name when its prefix is changed or cleared, and its look and count with it", () => {
    const before = paper([question("a", 2), question("b", 2)]);
    expect(chalkLeeCategoryFirstNumber(before.doc, 2)).toBe("例1");
    const renamed = before.apply(chalkLeeQuestionPrefixTransaction(before, 2, "典例")!);
    expect([chalkLeeCategoryNameIn(renamed.doc, 2), chalkLeeCategoryFirstNumber(renamed.doc, 2)]).toEqual(["例题", "典例1"]);
    const bare = before.apply(chalkLeeQuestionPrefixTransaction(before, 2, "")!);
    expect([chalkLeeCategoryNameIn(bare.doc, 2), chalkLeeCategoryFirstNumber(bare.doc, 2)]).toEqual(["例题", "1"]);
    // Two kinds printing one prefix would both count a 练习1.
    expect(chalkLeePrefixOwner(before, 2, "练习")).toBe(3);
    expect(chalkLeePrefixOwner(before, 2, "典例")).toBeNull();
    // Those questions can all be made that kind instead, the others left as they are.
    const some = paper([question("a", 2), question("b"), question("c", 2, { mode: "fixed", label: "例5" }), question("d", 3)]);
    const joined = some.apply(chalkLeeQuestionsOfKindTransaction(some, 2, 3)!);
    expect(joined.doc.content.content.map(node => [node.attrs.category, node.attrs.number.mode])).toEqual([[3, "auto"], [null, "auto"], [3, "auto"], [3, "auto"]]);
    expect(chalkLeeQuestionsOfKindTransaction(joined, 2, 3)).toBeNull();
    // What an ordinary question prints is the paper's numbering.
    expect(chalkLeeQuestionPrefixTransaction(before, 1, "题")).toBeNull();
  });

  it("is called something else, printing the new name where it printed its own", () => {
    const start = paper([question("a")]);
    const before = start.apply(chalkLeeAddQuestionKindTransaction(start, "跟踪训练")!.transaction);
    const after = before.apply(chalkLeeRenameQuestionKindTransaction(before, 4, "课堂检测")!);
    expect([chalkLeeCategoryNameIn(after.doc, 4), chalkLeeCategoryFirstNumber(after.doc, 4)]).toEqual(["课堂检测", "课堂检测1"]);
    // A name another kind has is refused.
    expect(chalkLeeRenameQuestionKindTransaction(after, 4, "例题")).toBeNull();
  });

  it("takes one off: its questions are 普通题 again, its looks go", () => {
    const styles = { version: 1 as const, paragraphs: { "q.4": { id: "q.4", name: "四类题", look: { color: "#aa0000" } } }, categories: { 4: { label: "变式" } } };
    const before = paper([question("a", 4), question("b", 2)], 0, styles);
    const after = before.apply(chalkLeeRemoveCategoryTransaction(before, 4)!);
    expect(categoriesOf(after)).toEqual([null, 2]);
    expect(stylesOf(after)).toBeUndefined();
    // 一类 cannot be taken off.
    expect(chalkLeeRemoveCategoryTransaction(before, 1)).toBeNull();
  });
});
