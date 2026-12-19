import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_BUILTIN_LAYOUTS, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeBoxKinds } from "./boxKinds";
import { ChalkLeeFramedKindRow, ChalkLeeQuestionKindRow } from "./ChalkLeeKindRow";
import { chalkLeeClassFrameTransaction } from "./boxStyles";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeCategoryNumberTransaction } from "./paragraphStyleEdits";
import { chalkLeeQuestionKindLookTransaction, chalkLeeQuestionKindStyleOf } from "./questionCategories";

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
    // 普通题 is in the paper's own style, with no other to take.
    show(1, "普通题");
    expect(container.querySelector("[role=combobox]")).toBeNull();
    expect(container.querySelector(".chalklee-kind-style")?.textContent).toBe("一类");
  });

  it("says the style of a framed kind by its name in the template", () => {
    const note = Object.entries(template.boxStyles ?? {}).find(([, style]) => style.frame?.label === "注意")![0];
    const editor = fakeEditor("记忆口诀", note);
    const kind = chalkLeeBoxKinds(editor.state.doc)[0];
    act(() => root.render(<ChalkLeeFramedKindRow editor={editor as never} name={kind.name} group={kind.group} styleRef={kind.style} position={kind.position} onOpen={() => undefined} />));
    expect(said()).toBe("记忆口诀的样式：注意");
  });
});
