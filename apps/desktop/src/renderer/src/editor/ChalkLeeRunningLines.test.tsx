import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { ChalkLeeRunningLines } from "./ChalkLeeRunningLines";
import { chalkLeeEditorLayout } from "./layoutAppearance";
import { paperViewport, virtualizePaper } from "./paperViewport";

it("keeps distant page totals correct and restores every footer when expanding for print", () => {
  const { window, document } = parseHTML("<html><body><main></main><aside></aside></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("innerHeight", 0);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  Object.defineProperty(document, "getSelection", { value: () => null });
  const root = createRoot(document.querySelector("aside")!);
  const content = { type: "doc", content: Array.from({ length: 150 }, () => ({ type: "paragraph" })) };
  const editor = new Editor({
    element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
    onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
  });
  try {
    const paper = createEmptyChalkLeeDocument("试卷");
    const layout = { ...chalkLeeEditorLayout(paper), headerFooter: { footer: { center: "{page}/{pages}" } } };
    const render = (pages: number) => act(() => root.render(<ChalkLeeRunningLines editor={editor} editable
      layout={layout} body={paper.appearance.body} title="试卷" pageCount={pages} front={0}
      pageWidthPx={800} pageHeightPx={1100} page={paper.appearance.page} />));
    const numbers = () => Array.from(document.querySelectorAll('[data-place="footer"]'), line => line.textContent);
    render(150);
    const viewport = paperViewport(editor)!;
    act(() => viewport.showPages(143, 149));
    expect(numbers()).toContain("150/150");
    expect(numbers()).toContain("1/150");
    expect(numbers()).not.toContain("75/150");
    render(149);
    expect(numbers()).toContain("149/149");
    expect(numbers()).not.toContain("150/150");
    act(() => viewport.expand());
    expect(numbers()).toEqual(Array.from({ length: 149 }, (_, i) => (i + 1) + "/149"));
  } finally {
    act(() => root.unmount());
    editor.destroy();
    vi.unstubAllGlobals();
  }
});
