import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { parseHTML } from "linkedom";
import { expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { ChalkLeePaperSheets, ChalkLeeRunningLines } from "./ChalkLeeRunningLines";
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
    const render = (pages: number) => act(() => root.render(<>
      <ChalkLeePaperSheets editor={editor} pageCount={pages} background={{}} height={1100} page={paper.appearance.page} front={0} />
      <ChalkLeeRunningLines editor={editor} editable layout={layout} body={paper.appearance.body} title="试卷"
        pageCount={pages} front={0} pageWidthPx={800} pageHeightPx={1100} page={paper.appearance.page} />
    </>));
    const sheetTops = () => Array.from(document.querySelectorAll<HTMLElement>(".chalklee-paper-sheet"), sheet => parseFloat(sheet.style.top));
    const stride = 1100 + DOCUMENT_PAGE_GAP_PX;
    const numbers = () => Array.from(document.querySelectorAll('[data-place="footer"]'), line => line.textContent);
    render(150);
    expect(sheetTops()[0]).toBe(0);
    expect(sheetTops().length).toBeLessThan(150);
    const viewport = paperViewport(editor)!;
    act(() => viewport.showPages(143, 149));
    expect(sheetTops().at(-1)).toBe(149 * stride);
    expect(sheetTops()).not.toContain(74 * stride);
    expect(numbers()).toContain("150/150");
    expect(numbers()).toContain("1/150");
    expect(numbers()).not.toContain("75/150");
    render(149);
    expect(sheetTops().at(-1)).toBe(148 * stride);
    expect(numbers()).toContain("149/149");
    expect(numbers()).not.toContain("150/150");
    act(() => viewport.expand());
    expect(sheetTops()).toEqual(Array.from({ length: 149 }, (_, i) => i * stride));
    expect(numbers()).toEqual(Array.from({ length: 149 }, (_, i) => (i + 1) + "/149"));
  } finally {
    act(() => root.unmount());
    editor.destroy();
    vi.unstubAllGlobals();
  }
});

it("moves a book's left-hand sheets round the body text when the margins mirror", () => {
  const { window, document } = parseHTML("<html><body><aside></aside></body></html>");
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.querySelector("aside")!);
  const paper = createEmptyChalkLeeDocument("讲义");
  const page = { ...paper.appearance.page, differentOddEven: true, marginsPt: { ...paper.appearance.page.marginsPt, left: 90, right: 54 } };
  const lefts = () => Array.from(document.querySelectorAll<HTMLElement>(".chalklee-paper-sheet"), sheet => sheet.style.left);
  try {
    // The spine's margin is on the right of an even page: the sheet stands 36 pt further right, so the text keeps its place.
    act(() => root.render(<ChalkLeePaperSheets editor={null} pageCount={4} background={{}} height={1100} page={page} front={0} />));
    expect(lefts()).toEqual(["", "48px", "", "48px"]);
    // A cover is not a page of the book: the body's first page after it is a right-hand one.
    act(() => root.render(<ChalkLeePaperSheets editor={null} pageCount={4} background={{}} height={1100} page={page} front={1} />));
    expect(lefts()).toEqual(["", "", "48px", ""]);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
