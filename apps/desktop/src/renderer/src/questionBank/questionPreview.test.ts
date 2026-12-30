import type { JSONContent } from "@tiptap/core";
import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { canPreviewQuestion, mountQuestionPreview } from "./questionPreview";

const paper = (extra: JSONContent, attrs = {}): JSONContent => ({
  type: "doc", content: [{
    type: "question", attrs: { id: "q", number: { mode: "none" }, ...attrs }, content: [
      { type: "questionStem", content: [{ type: "paragraph", content: [
        { type: "text", text: "三角" }, { type: "text", text: "形面积", marks: [{ type: "bold" }] }, extra
      ] }] },
      { type: "questionAnswer", content: [{ type: "paragraph", content: [{ type: "text", text: "平方厘米" }] }] }
    ]
  }]
});

afterEach(() => vi.unstubAllGlobals());

it.each([{ mode: "none" }, { mode: "fixed", label: "7" }, { mode: "fixed", label: "例2" }])(
  "keeps text, formulas, solutions and search hits intact with number %o", number => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    Object.defineProperty(document, "getSelection", { value: () => null });
    const content = paper({ type: "mathInline", attrs: { latex: "x^2" } }, { number });
    expect(canPreviewQuestion(content)).toBe(true);
    const host = document.querySelector("main")!;
    const { view, hits } = mountQuestionPreview(host, content, { words: ["三角形"], tokens: [] });
    try {
      expect(view.editable).toBe(false);
      expect(view.state.doc.firstChild?.firstChild?.textContent).toBe("三角形面积");
      expect(host.querySelector("strong")?.textContent).toContain("形");
      expect(host.querySelector('[role="math"]')?.getAttribute("aria-label")).toBe("x^2");
      expect(host.querySelector('[data-chalklee-region="answer"]')?.textContent).toBe("平方厘米");
      const [match] = hits.find();
      expect(view.state.doc.textBetween(match.from, match.to)).toBe("三角形");
    } finally {
      view.destroy();
    }
    expect(host.textContent).toBe("");
  });

it("keeps pictures, notes and citations in the interactive paper", () => {
  expect(canPreviewQuestion(paper({ type: "imageInline", attrs: { assetId: "image" } }))).toBe(false);
  const word = { type: "text", text: "求解" };
  expect(canPreviewQuestion(paper(word, { note: "课堂讲解" }))).toBe(false);
  expect(canPreviewQuestion(paper(word, { citation: { title: "原卷" } }))).toBe(false);
});
