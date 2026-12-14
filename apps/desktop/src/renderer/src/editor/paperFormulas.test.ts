import type { Editor } from "@tiptap/core";
import { Schema } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { collectPaperFormulas, drawPaperFormula, preparePaperFormulas } from "./paperFormulas";

vi.mock("./mathMarkup", () => ({ renderChalkLeeMathMarkup: (latex: string) => `<b>${latex}</b>` }));

const schema = new Schema({ nodes: {
  doc: { content: "paragraph+" }, paragraph: { content: "mathInline*" }, text: {},
  mathInline: { inline: true, attrs: { latex: {} } }
} });
const formula = (latex: string) => schema.nodes.mathInline.create({ latex });
const { document } = parseHTML("<html></html>");
const host = () => document.createElement("span");
afterEach(() => { vi.unstubAllGlobals(); });

it("batches only one editor and renders the final version of each formula in a mount", () => {
  const background = {} as Editor, active = {} as Editor;
  const first = host(), second = host();
  const tasks = collectPaperFormulas(background, () => {
    drawPaperFormula(background, first, formula("x"), "x");
    drawPaperFormula(active, second, formula("y"), "y");
    drawPaperFormula(background, first, formula("z"), "z");
  });
  expect(first.textContent).toBe("");
  expect(second.textContent).toBe("y");
  for (const task of tasks) task();
  expect(first.textContent).toBe("z");
  expect(first.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  expect(() => collectPaperFormulas(background, () => { throw new Error("abort"); })).toThrow("abort");
  drawPaperFormula(background, first, formula("a"), "a");
  expect(first.textContent).toBe("a");
});

it("does not move already displayed glyphs when the same formula occurs twice", async () => {
  vi.stubGlobal("document", document);
  const editor = {} as Editor;
  const node = formula("x");
  const doc = schema.nodes.doc.create(null, schema.nodes.paragraph.create(null, [node, node]));
  await preparePaperFormulas(editor, doc, 0, 1, () => true);
  const a = host(), b = host();
  drawPaperFormula(editor, a, node, "x");
  drawPaperFormula(editor, b, node, "x");
  expect([a.textContent, b.textContent]).toEqual(["x", "x"]);
  expect(a.firstElementChild).not.toBe(b.firstElementChild);
});
