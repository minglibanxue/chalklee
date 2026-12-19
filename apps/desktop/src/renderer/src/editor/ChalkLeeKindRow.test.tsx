import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeCategoryNumbering, chalkLeeParagraphLooks, chalkLeeQuestionSpacePt, chalkLeeQuestionStyleKeys } from "@chalklee/format";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutFromDocument, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeBoxKinds } from "./boxKinds";
import { ChalkLeeFramedKindRow, ChalkLeeQuestionKindRow } from "./ChalkLeeKindRow";
import { chalkLeeClassFrameTransaction } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionKindChangedParts, chalkLeeQuestionKindLookTransaction, chalkLeeQuestionKindStyleOf } from "./questionCategories";
import { ChalkLeeCategoryDetail } from "./ChalkLeeParagraphStyles";
import { chalkLeeCategoryNumberTransaction, chalkLeeStyleTransaction } from "./paragraphStyleEdits";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const template = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "线框") as ChalkLeeLayout;
const [EXAMPLE, PRACTICE, TRACKING] = [2, 3, 4];

/** An editor with a paper in the template, 跟踪训练 added after 例题 and 练习, and one framed block. */
function fakeEditor(kind = "记忆口诀", styleRef: string | null = null) {
  const layout = {
    ...template, boxStyles: structuredClone(template.boxStyles ?? {}),
    styles: { ...structuredClone(template.styles), categories: { ...structuredClone(template.styles?.categories), "4": { kind: "跟踪训练", label: "跟踪训练" } } }
  } as unknown as ChalkLeeEditorLayout;
  const box = schema.nodes.box.create({ id: "k", kind, label: kind, styleRef }, schema.nodes.paragraph.create({ id: "p" }, schema.text("同底数幂相乘")));
  let state = EditorState.create({ doc: schema.nodes.doc.create({ runtimeLayout: layout, runtimeDesign: template.design ?? null }, [box]) });
  const listeners = new Set<() => void>();
  return {
    get state() { return state; },
    isEditable: true,
    on(_event: string, listener: () => void) { listeners.add(listener); },
    off(_event: string, listener: () => void) { listeners.delete(listener); },
    view: { dispatch(transaction: Transaction) { state = state.apply(transaction); for (const listener of listeners) listener(); } }
  };
}
type Fake = ReturnType<typeof fakeEditor>;
const dispatch = (editor: Fake, transaction: Transaction | null) => { expect(transaction).not.toBeNull(); editor.view.dispatch(transaction!); };
const take = (editor: Fake, category: number, from: number) => dispatch(editor, chalkLeeQuestionKindLookTransaction(editor.state, category, template, from));
const styleOf = (editor: Fake, category: number) => chalkLeeQuestionKindStyleOf(editor.state.doc, category, template);

describe("the template's style a kind of question is in", () => {
  it("names the style each kind is in", () => {
    const editor = fakeEditor();
    take(editor, TRACKING, 3);
    expect([1, EXAMPLE, PRACTICE, TRACKING].map(category => styleOf(editor, category))).toEqual([
      { from: 1, changed: false }, { from: 2, changed: false }, { from: 3, changed: false }, { from: 3, changed: false }
    ]);
  });

  it("stays at the style a kind was changed from", () => {
    const editor = fakeEditor();
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, EXAMPLE, { numberLook: "filled" }));
    expect(styleOf(editor, EXAMPLE)).toEqual({ from: 2, changed: true });
    // Another style taken by hand, then changed: the one it was taken in, not the one for its name.
    take(editor, EXAMPLE, 3);
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, EXAMPLE, { numberLook: "filled" }));
    expect(styleOf(editor, EXAMPLE)).toEqual({ from: 3, changed: true });
    // In another frame it is as near one style as the other: the one for its name. With none it looks just as 一类.
    dispatch(editor, chalkLeeClassFrameTransaction(editor.state, PRACTICE, { name: "own", style: { frame: { label: "框" }, borderWidthPt: 3 } as never }));
    expect(styleOf(editor, PRACTICE)).toEqual({ from: 3, changed: true });
    dispatch(editor, chalkLeeClassFrameTransaction(editor.state, PRACTICE, null));
    expect(styleOf(editor, PRACTICE)).toEqual({ from: 1, changed: false });
  });
});

describe("the parts of a style changed since", () => {
  it("names them as the kind's page does", () => {
    const editor = fakeEditor(), parts = () => [...chalkLeeQuestionKindChangedParts(editor.state.doc, EXAMPLE, template)];
    expect(parts()).toEqual([]);
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, EXAMPLE, { numberLook: "filled", color: "#3b5b92" }));
    expect(parts()).toEqual(["题号"]);
    dispatch(editor, chalkLeeStyleTransaction(editor.state, "q.2.stem", { fontSizePt: 14 }));
    dispatch(editor, chalkLeeStyleTransaction(editor.state, "q.2", { lineHeight: 2, fontWeight: "bold", pageBreakBefore: true }));
    expect(new Set(parts())).toEqual(new Set(["题号", "题干", "段落", "文字", "分页"]));
  });
});

describe("普通题 in another of the template's styles", () => {
  const tableOf = (editor: Fake) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles;
  /** The template, its second class in words, spacing and number of its own as well as a frame. */
  const drawn = { ...template, styles: { ...template.styles, categories: { ...template.styles?.categories, "2": { ...template.styles?.categories?.["2"], numberLook: "filled", color: "#3b5b92", spaceBeforePt: 18 } },
    paragraphs: { ...template.styles?.paragraphs, "q.stem": { id: "q.stem", name: "题干", look: { fontSizePt: 11 } }, "q.2.stem": { id: "q.2.stem", name: "题干", look: { fontWeight: "bold" } } } } } as unknown as ChalkLeeLayout;
  const words = (editor: Fake, category: number) => chalkLeeParagraphLooks(tableOf(editor), chalkLeeQuestionStyleKeys(category, "stem"));
  const taken = () => {
    const editor = fakeEditor();
    dispatch(editor, chalkLeeQuestionKindLookTransaction(editor.state, 1, drawn, 2));
    return editor;
  };

  it("changes 普通题 alone, its numbers still the paper's", () => {
    const before = tableOf(fakeEditor()), editor = taken(), after = tableOf(editor);
    expect(after?.categories?.["1"]).toMatchObject({ numberLook: "filled", color: "#3b5b92", apart: { spaceBeforePt: 18 } });
    expect((editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).boxStyles[after!.categories!["1"].boxStyleRef!]).toBeDefined();
    expect(words(editor, 1)).toMatchObject({ fontWeight: "bold" });
    expect([chalkLeeQuestionSpacePt(after, 1), chalkLeeCategoryNumbering(after, 1)]).toEqual([18, null]);
    // 例题 and the rest, and what they start from, are as they were.
    for (const category of [EXAMPLE, PRACTICE, TRACKING]) {
      expect(after?.categories?.[String(category)]).toEqual(before?.categories?.[String(category)]);
      expect(words(editor, category)).toEqual(chalkLeeParagraphLooks(before, chalkLeeQuestionStyleKeys(category, "stem")));
      expect(chalkLeeQuestionSpacePt(after, category)).toBe(chalkLeeQuestionSpacePt(before, category));
    }
    expect(chalkLeeQuestionKindStyleOf(editor.state.doc, 1, drawn)).toEqual({ from: 2, changed: false });
  });

  it("goes back to 一类 as it was", () => {
    const editor = taken();
    dispatch(editor, chalkLeeQuestionKindLookTransaction(editor.state, 1, drawn, 1));
    const entry = tableOf(editor)?.categories?.["1"];
    expect([entry?.boxStyleRef, entry?.numberLook, entry?.color]).toEqual([undefined, undefined, undefined]);
    expect(words(editor, 1)).not.toHaveProperty("fontWeight");
  });

  it("is set by hand apart from the rest once it has a look of its own", () => {
    const editor = taken(), paper = chalkLeeQuestionSpacePt(tableOf(editor), EXAMPLE);
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, 1, { spaceBeforePt: 30 }));
    expect([chalkLeeQuestionSpacePt(tableOf(editor), 1), chalkLeeQuestionSpacePt(tableOf(editor), EXAMPLE)]).toEqual([30, paper]);
    // Before that its spacing is the paper's, which every kind follows.
    const plain = fakeEditor();
    dispatch(plain, chalkLeeCategoryNumberTransaction(plain.state, 1, { spaceBeforePt: 30 }));
    expect([chalkLeeQuestionSpacePt(tableOf(plain), 1), chalkLeeQuestionSpacePt(tableOf(plain), EXAMPLE)]).toEqual([30, 30]);
  });

  it("is 一类 again in another template, and a template saved from the paper keeps it", () => {
    const next = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!;
    const document = createEmptyChalkLeeDocument("讲义"), layout = taken().state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
    document.appearance.styles = layout.styles;
    document.appearance.boxStyles = layout.boxStyles as never;
    const changed = applyChalkLeeLayout(document, next).appearance.styles;
    expect(changed?.categories?.["1"]).toBeUndefined();
    expect(Object.keys(changed?.paragraphs ?? {}).filter(key => key.startsWith("q.1"))).toEqual([]);
    const saved = chalkLeeLayoutFromDocument(document, "我的模板"), used = applyChalkLeeLayout(createEmptyChalkLeeDocument("新讲义"), saved).appearance;
    expect(used.styles?.categories?.["1"]).toMatchObject({ numberLook: "filled", apart: { spaceBeforePt: 18 } });
    expect(used.boxStyles?.[used.styles!.categories!["1"].boxStyleRef!]).toBeDefined();
    expect(chalkLeeParagraphLooks(used.styles, chalkLeeQuestionStyleKeys(1, "stem"))).toMatchObject({ fontWeight: "bold" });
  });
});

describe("a kind's row", () => {
  let root: Root;
  let container: HTMLElement;
  beforeEach(() => {
    const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.getElementById("root")!;
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
  const said = () => container.querySelector(".chalklee-kind-style")?.getAttribute("title") ?? container.querySelector("[role=combobox]")?.getAttribute("title");

  it("has the style's parts together on the kind's page, saying which were changed, and takes them back whole", () => {
    const editor = fakeEditor();
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, EXAMPLE, { numberLook: "filled" }));
    const show = (look?: ChalkLeeLayout) => act(() => root.render(<ChalkLeeCategoryDetail key={look ? "template" : "none"} editor={editor as never} body={CHALKLEE_STANDARD_APPEARANCE.body}
      category={EXAMPLE} look={look} onOpenPart={vi.fn()} onRemoved={vi.fn()} />));
    const section = (name: string) => container.querySelector(`.chalklee-inspector-section[aria-label="${name}"]`);
    const header = (name: string) => section(name)?.querySelector("header")?.textContent;
    show(template);
    expect(header("线框的样式")).toContain("已改");
    expect(["外框", "题号", "答案解析", "文字"].map(name => Boolean(section("分项调整")!.querySelector(`[aria-label="${name}"]`)))).toEqual([true, true, true, true]);
    expect([header("外框"), header("题号")].map(text => text?.includes("已改"))).toEqual([false, true]);
    act(() => { section("分项调整")!.querySelector<HTMLButtonElement>("header > button")!.click(); });
    expect(styleOf(editor, EXAMPLE)).toEqual({ from: 2, changed: false });
    expect(header("分项调整")).toBe("分项调整");
    // Without a template its settings are no parts of anything.
    show();
    expect([section("分项调整"), Boolean(section("外框"))]).toEqual([null, true]);
  });

  it("says the style, and that it was changed", () => {
    const editor = fakeEditor(), opened = vi.fn();
    const show = (category: number, name: string) => act(() => root.render(<ChalkLeeQuestionKindRow editor={editor as never} category={category} name={name} template={template} onOpen={opened} />));
    show(EXAMPLE, "例题");
    expect(said()).toBe("例题的样式：二类");
    dispatch(editor, chalkLeeCategoryNumberTransaction(editor.state, EXAMPLE, { numberLook: "filled" }));
    show(EXAMPLE, "例题");
    expect(said()).toBe("例题的样式：二类，已改");
    act(() => { container.querySelector<HTMLButtonElement>(".chalklee-property-link")!.click(); });
    expect(opened).toHaveBeenCalledOnce();
    // 普通题 is in 一类 until it takes another.
    show(1, "普通题");
    expect(said()).toBe("普通题的样式：一类");
    take(editor, 1, 3);
    show(1, "普通题");
    expect(said()).toBe("普通题的样式：三类");
  });

  it("says the style of a framed kind by its name in the template", () => {
    const note = Object.entries(template.boxStyles ?? {}).find(([, style]) => style.frame?.label === "注意")![0];
    const editor = fakeEditor("记忆口诀", note);
    const kind = chalkLeeBoxKinds(editor.state.doc)[0];
    act(() => root.render(<ChalkLeeFramedKindRow editor={editor as never} name={kind.name} group={kind.group} styleRef={kind.style} position={kind.position} onOpen={() => undefined} />));
    expect(said()).toBe("记忆口诀的样式：注意");
  });
});
