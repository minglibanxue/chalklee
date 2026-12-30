import { getSchema } from "@tiptap/core";
import { history, undo } from "@tiptap/pm/history";
import type { Node as PaperNode } from "@tiptap/pm/model";
import { EditorState, TextSelection, type Transaction } from "@tiptap/pm/state";
import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeDirectQuestionPasteTarget, isChalkLeeSafeDirectQuestionPaste } from "./editorWorkflow";
import { parseQuestionTextBatchDetailed, questionBatchReplacementContent } from "./editing";
import { convertSelectedFormulas, selectedFormulaPlace, withSourceFormulas } from "./formulaSource";
import { paperPasteSource, pastePaperSource } from "./paperPaste";
import { chalkLeeWordsToQuestionsTransaction } from "./wordsToQuestions";

const schema = getSchema(chalkLeeExtensions);
const line = (text = "") => schema.nodes.paragraph.create({ id: crypto.randomUUID() }, text ? schema.text(text) : null);
const paper = (...nodes: PaperNode[]) => EditorState.create({ doc: schema.nodes.doc.create(null, nodes), plugins: [history()] });
const select = (state: EditorState, from = 1, to = state.doc.content.size - 1) =>
  state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
const formulas = (doc: PaperNode) => {
  const items: string[] = [];
  doc.descendants(child => { if (child.type.name === "mathInline" || child.type.name === "blockMath") items.push(child.attrs.latex); });
  return items;
};
function applied(state: EditorState, transaction: Transaction) {
  const next = state.apply(transaction);
  next.doc.check();
  expect(undo(next, tr => expect(next.apply(tr).doc.eq(state.doc)).toBe(true))).toBe(true);
  return next;
}
const clip = (text: string, html: string) => ({
  files: [], types: ["text/plain", "text/html"], getData: (type: string) => type === "text/plain" ? text : html
}) as unknown as DataTransfer;
const choice = String.raw`若 $a>1$，则下列成立的是（ ）

A. $a^2>1$
B. $a^2<1$
C. $a^2=1$
D. $a<0$`;

afterEach(() => vi.unstubAllGlobals());

describe("math copied with the words of a paper", () => {
  it("reads a web code sample as a choice with editable formulas, leaving rich copies alone", () => {
    vi.stubGlobal("document", parseHTML("<html><body></body></html>").document);
    const html = '<pre><code class="language-latex"><span>' + choice.replaceAll("<", "&lt;") + '</span></code></pre>';
    expect(paperPasteSource(clip(choice, html))).toBe(choice);
    for (const rich of ['<table></table>', '<img src="x">', '<strong>bold</strong>', '<p data-pm-slice="1 1 []"></p>', '<p style="mso-normal:yes"></p>']) {
      expect(paperPasteSource(clip(choice, html + rich))).toBeNull();
    }
    expect(paperPasteSource(clip(choice + "另一道", html))).toBeNull();
    expect(paperPasteSource(clip("$a$", '<span style="color:red">$a$</span>'))).toBeNull();
    const parsed = parseQuestionTextBatchDetailed(choice);
    expect(isChalkLeeSafeDirectQuestionPaste(parsed)).toBe(true);
    const [question] = questionBatchReplacementContent(parsed).map(node => withSourceFormulas(schema.nodeFromJSON(node)));
    question.check();
    expect(question.child(1).childCount).toBe(4);
    expect(formulas(question)).toEqual(["a>1", "a^2>1", "a^2<1", "a^2=1", "a<0"]);
  });

  it("keeps two numbered questions, their answers and their worked formulas apart", () => {
    const parsed = parseQuestionTextBatchDetailed("1. 求 $x$。\n答案：$1$\n解析：$x=1$\n2. 求 $y$。\n答案：$2$\n解析：$y=2$");
    const questions = questionBatchReplacementContent(parsed).map(node => withSourceFormulas(schema.nodeFromJSON(node)));
    expect(questions.map(formulas)).toEqual([["x", "1", "x=1"], ["y", "2", "y=2"]]);
    expect(questions.map(q => q.lastChild?.type.name)).toEqual(["questionAnalysis", "questionAnalysis"]);
  });

  it("recognizes the formulas when making a question, with one undo back to the original words", () => {
    const state = select(paper(...choice.split("\n").filter(Boolean).map(value => line(value))));
    const result = chalkLeeWordsToQuestionsTransaction(state, "question")!;
    const { doc } = applied(state, result.transaction);
    expect(doc.firstChild!.child(1).childCount).toBe(4);
    expect(formulas(doc)).toHaveLength(5);
  });

  it("reads a previously pasted paragraph with line breaks, restoring that one paragraph on undo", () => {
    const source = choice + "\n答案：A\n解析：$a>1$";
    const paragraph = schema.nodes.paragraph.create({ id: "stem" }, source.split("\n").flatMap((s, i) => [
      ...(i ? [schema.nodes.hardBreak.create()] : []), ...(s ? [schema.text(s)] : [])
    ]));
    const state = select(paper(paragraph));
    const result = chalkLeeWordsToQuestionsTransaction(state, "question")!;
    const question = applied(state, result.transaction).doc.firstChild!;
    expect(question.child(0).firstChild?.attrs.id).toBe("stem");
    expect(question.child(1).childCount).toBe(4);
    expect(question.child(2).textContent).toBe("A");
    expect(formulas(question)).toHaveLength(6);
  });

  it("keeps a choice pasted in the middle of a solution inside that solution", () => {
    const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "question", attrs: { id: "q" }, content: [
      { type: "questionStem", content: [line("例题").toJSON()] }, { type: "questionAnalysis", content: [line("前后").toJSON()] }
    ] }] });
    const state = select(EditorState.create({ doc, plugins: [history()] }), doc.content.size - 4, doc.content.size - 4);
    expect(chalkLeeDirectQuestionPasteTarget(doc, state.selection.from, state.selection.to)).toBeNull();
    const next = applied(state, pastePaperSource(state, choice, null)!);
    expect(next.doc.childCount).toBe(1);
    const solution = next.doc.firstChild!.lastChild!;
    expect(solution.type.name).toBe("questionAnalysis");
    expect(solution.textContent).toMatch(/^前若.*A\..*D\.\s*后$/);
    expect(formulas(solution)).toHaveLength(5);
  });

  it("converts only complete selected pairs, preserving marks, atoms and original text on undo", () => {
    const p = schema.nodes.paragraph.create({ id: "p" }, [
      schema.text("前 $x$，"), schema.text("$y", [schema.marks.bold.create()]), schema.text("^2$ 和 \\(z\\)"),
      schema.nodes.mathInline.create({ latex: "m" }), schema.text("后 $a$")
    ]);
    const state = select(paper(p), 4, p.content.size);
    expect(selectedFormulaPlace(state)).toBe(0);
    const result = convertSelectedFormulas(state)!;
    expect(result.count).toBe(2);
    const next = applied(state, result.transaction);
    expect(next.doc.firstChild!.attrs.id).toBe("p");
    expect(next.doc.textContent).toBe("前 $x$， 和 后 $a$");
    expect(next.doc.firstChild!.child(1).marks[0].type.name).toBe("bold");
    expect(formulas(next.doc)).toEqual(["y^2", "z", "m"]);
  });

  it("leaves money, examples of code, incomplete and unknown expressions intact", () => {
    vi.stubGlobal("document", parseHTML("<html><body></body></html>").document);
    expect(pastePaperSource(paper(line()), "# 示例\n\n$$x$", { from: 0, to: 2 })).toBeNull();
    for (const text of ["$5 和 $10", "已知 $x^2", "`$code$`", "$x^{$", "$\\badcommand{x}$", "\\$20", "$$x$"]) {
      const state = select(paper(line(text)));
      expect(selectedFormulaPlace(state), text).toBeNull();
      expect(pastePaperSource(state, text, null), text).toBeNull();
    }
  });

  it("keeps unfinished fractions and roots as text when pasting into a heading", () => {
    const heading = schema.nodes.heading.create({ id: "h", level: 1 });
    const state = paper(heading);
    const text = "$\\frac{1}$ 与 $\\sqrt$，计算 $\\frac{1}{\\sqrt{2}}$";
    const next = applied(state, pastePaperSource(state, text, null)!);
    expect(next.doc.firstChild!.textContent).toBe("$\\frac{1}$ 与 $\\sqrt$，计算 ");
    expect(formulas(next.doc)).toEqual(["\\frac{1}{\\sqrt{2}}"]);
  });

  it("keeps headings, lists, tables, bold text and a display equation with a caret after it", () => {
    vi.stubGlobal("document", parseHTML("<html><body></body></html>").document);
    const state = paper(line());
    const source = "## 示例\n\n- **甲** $n$\n- 乙\n\n| 数 | 值 |\n|---|---|\n| $a$ | 1 |\n\n$$\nz=1\n$$";
    const next = applied(state, pastePaperSource(state, source, { from: 0, to: 2 })!);
    expect(next.doc.children.map(node => node.type.name)).toEqual(["heading", "paragraph", "paragraph", "table", "blockMath", "paragraph"]);
    expect(next.doc.child(1).attrs.listType).toBe("bullet");
    expect(next.doc.child(1).firstChild!.marks[0].type.name).toBe("bold");
    expect(formulas(next.doc)).toEqual(["n", "a", "z=1"]);
    expect(next.selection.$from.parent).toBe(next.doc.lastChild);
  });
});
