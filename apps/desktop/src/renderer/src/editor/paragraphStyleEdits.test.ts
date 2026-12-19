import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { history, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import type { ChalkLeeStyleTable } from "@chalklee/format";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import {
  chalkLeeCategoryNumberIn, chalkLeeCategoryNumberTransaction, chalkLeeOrdinaryWholeTransaction, chalkLeeParagraphKeysIn, chalkLeeRoleKeys, chalkLeeStyleKeyLabel,
  chalkLeeStyleIsOwn, chalkLeeStyleLookIn, chalkLeeStylePatchProblem, chalkLeeStyleRenameTransaction, chalkLeeStyleResetTransaction,
  chalkLeeStyleTableWith, chalkLeeStyleTransaction
} from "./paragraphStyleEdits";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (id: string, text = "", attrs: Record<string, unknown> = {}) => schema.nodes.paragraph.create({ id, ...attrs }, text ? schema.text(text) : undefined);
const heading = (id: string, level: number, text: string) => schema.nodes.heading.create({ id, level }, schema.text(text));
const styles: ChalkLeeStyleTable = {
  version: 1,
  paragraphs: {
    body: { id: "body", name: "正文", look: { lineHeight: 1.75 } },
    h2: { id: "h2", name: "标题 2", look: { fontSizePt: 14, spaceBeforePt: 12 } }
  }
};

function state(content: ReturnType<typeof paragraph>[], layout: ChalkLeeEditorLayout = { boxStyles: {}, styles }) {
  const doc = schema.nodes.doc.create({ runtimeLayout: layout }, content);
  return EditorState.create({ doc, selection: TextSelection.create(doc, 1), plugins: [history()] });
}
const layoutOf = (state: EditorState) => state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;

describe("paragraph styles in the editor", () => {
  it("writes one style in one undoable step, and every paragraph of that type follows", () => {
    const before = state([heading("a", 2, "一、知识梳理"), paragraph("p", "正文")]);
    const after = before.apply(chalkLeeStyleTransaction(before, "h2", { color: "#aa0000", spaceBeforePt: 18 })!);
    expect(layoutOf(after)?.styles?.paragraphs.h2.look).toEqual({ fontSizePt: 14, spaceBeforePt: 18, color: "#aa0000" });
    // Everything else is untouched.
    expect(layoutOf(after)?.styles?.paragraphs.body.look).toEqual({ lineHeight: 1.75 });
    let restored = after;
    undo(after, transaction => { restored = after.apply(transaction); });
    expect(restored.doc.attrs.runtimeLayout).toEqual(before.doc.attrs.runtimeLayout);
  });

  it("takes a field off again, and a style with nothing left says nothing", () => {
    const before = state([paragraph("p", "正文")]);
    const after = before.apply(chalkLeeStyleTransaction(before, "body", { lineHeight: null })!);
    expect(layoutOf(after)?.styles?.paragraphs.body).toBeUndefined();
    expect(layoutOf(after)?.styles?.paragraphs.h2.look.fontSizePt).toBe(14);
  });

  it("sets 普通题 as a whole without the other kinds, and is what they start from again once it is taken off", () => {
    const before = state([paragraph("p", "题干")], { boxStyles: {}, styles: { version: 1, paragraphs: { "q.stem": { id: "q.stem", name: "题干", look: { fontWeight: "bold" } } } } });
    const set = before.apply(chalkLeeOrdinaryWholeTransaction(before, { color: "#aa0000", pageBreakBefore: true })!);
    // Its stems were bold with everyone's, and are still.
    expect(layoutOf(set)?.styles?.paragraphs).toMatchObject({ "q.stem": { look: { fontWeight: "bold" } }, "q.1": { look: { color: "#aa0000", pageBreakBefore: true } }, "q.1.stem": { look: { fontWeight: "bold" } } });
    const one = set.apply(chalkLeeOrdinaryWholeTransaction(set, { color: null })!);
    expect(layoutOf(one)?.styles?.paragraphs["q.1"].look).toEqual({ pageBreakBefore: true });
    const off = one.apply(chalkLeeOrdinaryWholeTransaction(one, { pageBreakBefore: null })!);
    expect(layoutOf(off)).toEqual(layoutOf(before));
  });

  it("keeps 普通题's own parts when its whole is taken off", () => {
    const own: ChalkLeeStyleTable = { version: 1, paragraphs: { "q.1": { id: "q.1", name: "普通题", look: { color: "#aa0000" } }, "q.1.stem": { id: "q.1.stem", name: "普通题的题干", look: { italic: true } } } };
    const before = state([paragraph("p", "题干")], { boxStyles: {}, styles: own });
    const after = before.apply(chalkLeeOrdinaryWholeTransaction(before, { color: null })!);
    expect(Object.keys(layoutOf(after)!.styles!.paragraphs)).toEqual(["q.1.stem"]);
  });

  it("leaves the document without a style sheet when the last style goes", () => {
    const only: ChalkLeeStyleTable = { version: 1, paragraphs: { "q.stem": { id: "q.stem", name: "题干", look: { fontWeight: "bold" } } } };
    const before = state([paragraph("p", "题干")], { boxStyles: {}, styles: only });
    const after = before.apply(chalkLeeStyleTransaction(before, "q.stem", { fontWeight: null })!);
    expect(layoutOf(after)?.styles).toBeUndefined();
  });

  it("keeps a number outside the ranges the style sheet allows out of the file", () => {
    const before = state([paragraph("p", "正文")]);
    expect(chalkLeeStylePatchProblem({ fontSizePt: 999 })).toContain("字号");
    expect(chalkLeeStyleTransaction(before, "body", { fontSizePt: 999 })).toBeNull();
    expect(chalkLeeStyleTransaction(before, "body", { lineHeight: 9 })).toBeNull();
    expect(chalkLeeStyleTransaction(before, "body", { border: { style: "solid", widthPt: 500, color: "#000000" } })).toBeNull();
    expect(chalkLeeStylePatchProblem({ firstLineIndentPt: -21 })).toBeNull();
  });

  it("reads a style with what it is based on, and writes only what the style itself sets", () => {
    const based: ChalkLeeStyleTable = {
      version: 1,
      paragraphs: {
        body: { id: "body", name: "正文", look: { fontSizePt: 10.5, lineHeight: 1.5 } },
        note: { id: "note", name: "注", basedOn: "body", look: { color: "#666666" } }
      }
    };
    const before = state([paragraph("p", "注")], { boxStyles: {}, styles: based });
    expect(chalkLeeStyleLookIn(before, "note")).toEqual({ fontSizePt: 10.5, lineHeight: 1.5, color: "#666666" });
    const after = before.apply(chalkLeeStyleTransaction(before, "note", { color: null })!);
    expect(layoutOf(after)?.styles?.paragraphs.note).toEqual({ id: "note", name: "注", basedOn: "body", look: {} });
  });

  it("takes a style off the document, so its paragraphs show the template's look again", () => {
    const before = state([heading("a", 2, "标题")]);
    const after = before.apply(chalkLeeStyleResetTransaction(before, "h2")!);
    expect(layoutOf(after)?.styles?.paragraphs.h2).toBeUndefined();
    expect(chalkLeeStyleResetTransaction(before, "q.stem")).toBeNull();
  });

  it("renames a special paragraph, keeping the name through a reset and giving the use's name back when left blank", () => {
    const before = state([paragraph("n", "本题图形不按比例", { role: "note" })]);
    const renamed = before.apply(chalkLeeStyleRenameTransaction(before, "role.note", " 提示 ")!);
    expect(chalkLeeStyleKeyLabel("role.note", layoutOf(renamed)?.styles)).toBe("提示");
    // A name of its own is not a look: nothing to take off, and the look written later is taken off without the name.
    expect(chalkLeeStyleIsOwn(renamed, "role.note")).toBe(false);
    const red = renamed.apply(chalkLeeStyleTransaction(renamed, "role.note", { color: "#ce2c31" })!);
    const reset = red.apply(chalkLeeStyleResetTransaction(red, "role.note")!);
    expect(layoutOf(reset)?.styles?.paragraphs["role.note"]).toEqual({ id: "role.note", name: "提示", look: {} });
    const back = reset.apply(chalkLeeStyleRenameTransaction(reset, "role.note", "")!);
    expect(layoutOf(back)?.styles?.paragraphs["role.note"]).toBeUndefined();
    expect(chalkLeeStyleKeyLabel("role.note", layoutOf(back)?.styles)).toBe("说明");
    expect(chalkLeeStyleRenameTransaction(before, "h2", "大标题")).toBeNull();
  });

  it("names the paragraph types the panel lists", () => {
    expect(["h1", "h2", "h3", "h4", "h5", "h6", "body", "q.stem", "q.option", "role.byline", "role.motto"].map(key => chalkLeeStyleKeyLabel(key)))
      .toEqual(["大标题", "标题 1", "标题 2", "标题 3", "标题 4", "标题 5", "正文", "题干", "选项", "作者与日期", "motto"]);
    // A class's looks, and a class picked whole in 排版, are named after the class.
    expect(["q.2", "q.2.stem", "q.3.answer", "class.1", "class.4"].map(key => chalkLeeStyleKeyLabel(key)))
      .toEqual(["例题", "例题的题干", "练习的答案", "普通题", "四类题"]);
  });

  it("finds the 特殊段落 the document has named", () => {
    const before = state([paragraph("a", "作者", { role: "byline" }), paragraph("b", "关键词", { role: "key" }), paragraph("c", "正文")]);
    expect(chalkLeeRoleKeys(before.doc)).toEqual(["role.byline", "role.key"]);
    expect(chalkLeeRoleKeys(state([paragraph("c", "正文")]).doc)).toEqual([]);
  });

  it("tells which kinds of paragraph the document has", () => {
    const keys = chalkLeeParagraphKeysIn(state([heading("h", 2, "一、选择题"), paragraph("a", "注意事项", { role: "note" }), paragraph("b", "正文")]).doc);
    expect(["h1", "h2", "role.note", "role.quote"].map(key => keys.has(key))).toEqual([false, true, true, false]);
  });

  it("takes one style's look out of a sheet without touching the rest", () => {
    const table = chalkLeeStyleTableWith(styles, "h2", { fontSizePt: null, spaceBeforePt: null });
    expect(table?.paragraphs.h2).toBeUndefined();
    expect(table?.paragraphs.body).toEqual(styles.paragraphs.body);
    expect(chalkLeeStyleTableWith(undefined, "body", { lineHeight: 2 })?.paragraphs.body)
      .toEqual({ id: "body", name: "正文", look: { lineHeight: 2 } });
  });

  it("writes a class's numbering in one undoable step, on its own", () => {
    const before = state([paragraph("p", "正文")]);
    const after = before.apply(chalkLeeCategoryNumberTransaction(before, 3, { label: "练", labelColor: "#aa0000" })!);
    expect(chalkLeeCategoryNumberIn(after, 3)).toMatchObject({ label: "练", labelColor: "#aa0000", brackets: false });
    // The other classes keep the default wording, and the paragraph styles are untouched.
    expect(chalkLeeCategoryNumberIn(after, 2)?.label).toBe("例");
    expect(layoutOf(after)?.styles?.paragraphs).toEqual(styles.paragraphs);
    let restored = after;
    undo(after, transaction => { restored = after.apply(transaction); });
    expect(layoutOf(restored)?.styles).toEqual(styles);
    // 改回默认的写法，三类本来就在，不再写什么。
    const back = after.apply(chalkLeeCategoryNumberTransaction(after, 3, { label: "练习", labelColor: null })!);
    expect(layoutOf(back)?.styles).toEqual(styles);
  });
});
