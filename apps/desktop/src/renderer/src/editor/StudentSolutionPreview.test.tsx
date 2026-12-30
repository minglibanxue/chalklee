import type { Editor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { StudentSolutionButton, StudentSolutionPreviewContext, studentSolutionPosition } from "./StudentSolutionPreview";

it("keeps a preview below the last option or subquestion, or above the toolbar at the bottom of the window", () => {
  const viewport = { width: 1000, height: 700 };
  const column = { left: 680, right: 980, bottom: 390 };
  const below = studentSolutionPosition(column, { top: 145, bottom: 175 }, viewport, 300, 140);
  expect(below.top).toBeGreaterThan(column.bottom);
  expect(below.left).toBe(column.left);

  const tool = { top: 445, bottom: 475 };
  const above = studentSolutionPosition({ ...column, bottom: 670 }, tool, viewport, 300, 140);
  expect(above.top + 140).toBeLessThan(tool.top);
  expect(above.top).toBeGreaterThanOrEqual(0);
});

it("uses side space for a tall question and keeps long solutions scrollable inside a narrow pane", () => {
  const viewport = { width: 1200, height: 640 };
  const column = { left: 40, right: 680, bottom: 900 };
  const tool = { top: 10, bottom: 42 };
  const beside = studentSolutionPosition(column, tool, viewport, 460, 900);
  expect(beside.left).toBeGreaterThan(column.right);
  expect(beside.left + beside.width).toBeLessThanOrEqual(viewport.width);

  const over = studentSolutionPosition(column, tool, viewport, 460, 900, { left: 0, right: 720 });
  expect(over.left).toBe(column.left);
  expect(over.top).toBeGreaterThan(tool.bottom);
  expect(over.maxHeight).toBeGreaterThan(100);
  expect(over.top + over.maxHeight).toBeLessThanOrEqual(viewport.height);
});

const schema = new Schema({ nodes: {
  doc: { content: "question+" }, text: {}, paragraph: { content: "text*" },
  question: { content: "questionStem questionAnswer? questionAnalysis?", attrs: { id: { default: null }, number: { default: { mode: "auto" } } } },
  questionStem: { content: "paragraph" },
  questionAnswer: { content: "paragraph", attrs: { id: {} } },
  questionAnalysis: { content: "paragraph", attrs: { id: {} } }
} });
function question(id: string, answer: string, analysis: string) {
  const paragraph = (value: string) => schema.node("paragraph", null, value ? schema.text(value) : []);
  return schema.node("question", { id }, [
    schema.node("questionStem", null, paragraph("题干")),
    schema.node("questionAnswer", { id: id + "-a" }, paragraph(answer)),
    schema.node("questionAnalysis", { id: id + "-b" }, paragraph(analysis))
  ]);
}

afterEach(() => vi.unstubAllGlobals());

it("previews only the active question's live student solutions outside the paper without editing it", () => {
  const { window, document } = parseHTML(`<html><body><div class="chalklee-editor-pane">
    <article class="chalklee-paper"><section class="chalklee-question-object"><div id="bar"></div></section></article>
  </div></body></html>`);
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const bar = document.getElementById("bar")!;
  const rect = { top: 80, bottom: 108, left: 40, width: 320 } as DOMRect;
  bar.getBoundingClientRect = () => rect;
  bar.parentElement!.getClientRects = () => [rect] as unknown as DOMRectList;
  const live = question("q", "新答案", "本题解法");
  const doc = schema.node("doc", null, [live, question("other", "另一题", "")]);
  const editor = { state: { doc }, view: { dom: bar }, on: vi.fn(), off: vi.fn() } as unknown as Editor;
  const root = createRoot(bar);
  const render = (node: typeof live, student = true) => act(() => {
    root.render(<StudentSolutionPreviewContext.Provider value={student}>
      <StudentSolutionButton editor={editor} question={node} />
    </StudentSolutionPreviewContext.Provider>);
  });
  try {
    render(live, false);
    expect(bar.querySelector("button")).toBeNull();
    render(question("q", " ", ""));
    expect(bar.querySelector("button")).toBeNull();
    render(question("q", "", "解法"));
    expect(bar.textContent).toBe("查看解析");
    render(question("q", "旧答案", ""));
    expect(bar.textContent).toBe("查看答案");
    act(() => bar.querySelector("button")!.click());
    expect(document.querySelector(".chalklee-paper [role=region]")).toBeNull();
    expect(document.querySelector("[role=region]")?.textContent).toBe("答案新答案解析本题解法");
    act(() => { window.dispatchEvent(Object.assign(new window.Event("keydown"), { key: "Escape" })); });
    expect(document.querySelector("[role=region]")).toBeNull();
    expect(bar.textContent).toBe("查看答案");
    expect(editor.state.doc).toBe(doc);
  } finally {
    act(() => root.unmount());
  }
});
