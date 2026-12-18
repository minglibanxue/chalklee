import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeTypesetStrip } from "./ChalkLeeTypesetStrip";
import { chalkLeeDocumentChineseFont, chalkLeeDocumentLatinFont } from "./latinFont";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";

let root: Root;
let container: HTMLElement;

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);

/** An editor whose state the strip reads and whose dispatches it hears about, as the real one does. */
function fakeEditor() {
  const doc = schema.nodes.doc.create({ runtimeLayout: { boxStyles: {} } satisfies ChalkLeeEditorLayout },
    [schema.nodes.heading.create({ id: "h", level: 2 }, schema.text("一、选择题"))]);
  let state = EditorState.create({ doc, selection: TextSelection.create(doc, 1) });
  const listeners = new Set<() => void>();
  return {
    get state() { return state; },
    isDestroyed: false,
    on(_event: string, listener: () => void) { listeners.add(listener); },
    off(_event: string, listener: () => void) { listeners.delete(listener); },
    view: { dispatch(transaction: Transaction) { state = state.apply(transaction); for (const listener of listeners) listener(); } }
  };
}

beforeEach(() => {
  const { window, document } = parseHTML("<html><body><div id='root'></div></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  // The open list scrolls its chosen face into view, which this document cannot do.
  (window as unknown as { HTMLElement: { prototype: { scrollIntoView?: () => void } } }).HTMLElement.prototype.scrollIntoView ??= () => undefined;
  container = document.getElementById("root")!;
  root = createRoot(container);
});

afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });

const look = (editor: ReturnType<typeof fakeEditor>) => (editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout).styles?.paragraphs.h2?.look;
const press = (element: Element | undefined) => act(() => { (element as HTMLElement).click(); });
const pickFace = (name: string) => {
  press(container.querySelector(".chalklee-font-family")?.closest(".chalklee-toolbar-combo")?.querySelector(".chalklee-toolbar-combo-trigger") ?? undefined);
  press([...container.querySelectorAll(".chalklee-toolbar-combo-popover button")].find(item => item.textContent?.trim() === name));
};

describe("排版 toolbar", () => {
  it("sets the face of every paragraph of the kind picked, by the script the face is for", () => {
    const editor = fakeEditor();
    act(() => root.render(<ChalkLeeTypesetStrip editor={editor as never} styleKey="h2" label="标题 2" count={1} selector={null} body={CHALKLEE_STANDARD_APPEARANCE.body} />));
    pickFace("黑体");
    expect(chalkLeeDocumentChineseFont(look(editor)!.fontFamilies!)).toBe("heiti");
    // A Latin face keeps the Chinese one picked before it.
    pickFace("Times New Roman");
    expect(chalkLeeDocumentChineseFont(look(editor)!.fontFamilies!)).toBe("heiti");
    expect(chalkLeeDocumentLatinFont(look(editor)!.fontFamilies!)).toBe("times");
  });

  it("keeps its controls in place, greyed, while nothing is picked", () => {
    const editor = fakeEditor();
    act(() => root.render(<ChalkLeeTypesetStrip editor={editor as never} styleKey={null} label={null} count={0} selector={null} body={CHALKLEE_STANDARD_APPEARANCE.body} />));
    const bold = container.querySelector<HTMLButtonElement>("button[aria-label='加粗']")!;
    expect(bold.disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>("button[aria-label='文字颜色']")!.disabled).toBe(true);
  });
});
