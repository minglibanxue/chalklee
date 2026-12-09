import { describe, expect, it } from "vitest";
import { validateLatex } from "mathlive/ssr";
import type { ChalkLeeDocument } from "@chalklee/format";
import { writePlainMathAsFormulas } from "./plainMath";

const shown = (latex: string) => validateLatex(latex).length === 0;
let id = 0;
const paragraph = (...content: any[]) => ({ type: "paragraph", attrs: { id: `p${++id}` }, content: content.map(part => typeof part === "string" ? { type: "text", text: part } : part) });
const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
const paper = (...content: any[]) => ({ content: { type: "doc", content } }) as unknown as ChalkLeeDocument;
const choice = (stem: any[], answer: any[], analysis: any[]) => ({
  type: "question", attrs: { id: "q", number: { mode: "auto" } }, content: [
    { type: "questionStem", attrs: { id: "s" }, content: stem },
    { type: "optionGroup", attrs: { id: "g" }, content: ["A", "B", "C", "D"].map(label => ({ type: "option", attrs: { id: label, label }, content: [paragraph("2")] })) },
    { type: "questionAnswer", attrs: { id: "a" }, content: answer },
    { type: "questionAnalysis", attrs: { id: "n" }, content: analysis }
  ]
});
/** A paragraph as it reads: text as it is, formulas as $LaTeX$. */
const read = (node: any) => (node.content ?? []).map((part: any) => part.type === "mathInline" ? `$${part.attrs.latex}$` : part.text ?? "").join("");
const written = (...content: any[]) => {
  const document = paper(paragraph(...content));
  const count = writePlainMathAsFormulas(document, shown);
  return { text: read(document.content.content[0]), count };
};

describe("plain typed mathematics in a mathematics paper", () => {
  it("writes point names, letters and expressions as formulas", () => {
    expect(written("如图，在矩形ABCD中，E是BC的中点，AE=AD=2，则AC的长是( )").text)
      .toBe("如图，在矩形$ABCD$中，$E$是$BC$的中点，$AE=AD=2$，则$AC$的长是( )");
    expect(written("四边形ABDC中，AD平分∠BAC，∠ACD=136˚，则∠ADB的度数为").text)
      .toBe("四边形$ABDC$中，$AD$平分$\\angle BAC$，$\\angle ACD=136^{\\circ}$，则$\\angle ADB$的度数为");
    expect(written("当x的值为3时，y=kx+b(k≠0)").text).toBe("当$x$的值为3时，$y=kx+b(k\\ne 0)$");
    expect(written("Rt△ABC中，sinA=", { type: "blank", attrs: {} }).text).toBe("$\\mathrm{Rt}\\triangle ABC$中，$\\sin A=$");
  });

  it("joins a sign or an expression to the formula beside it", () => {
    expect(written("在△", math("ABC"), "中").text).toBe("在$\\triangle ABC$中");
    expect(written(math("AB"), "=3，求x").text).toBe("$AB=3$，求$x$");
  });

  it("reads exponents and indices, as marks or as characters", () => {
    expect(written("a", { type: "text", text: "2", marks: [{ type: "superscript" }] }, "+b²=c²").text).toBe("$a^{2}+b^{2}=c^{2}$");
    expect(written({ type: "text", text: "x", marks: [{ type: "italic" }] }, "₁是方程的根").text).toBe("$x_{1}$是方程的根");
  });

  it("leaves units, counted numbers and plain numbers as text", () => {
    expect(written("点P以2cm/s的速度运动，第3题，共12分，68°，3+5=8").text).toBe("点$P$以2cm/s的速度运动，第3题，共12分，68°，3+5=8");
    expect(written("x(cm/s)").text).toBe("$x(\\mathrm{cm}/\\mathrm{s})$");
  });

  it("leaves words, abbreviations and section names as text", () => {
    const { text, count } = written("PM2.5的浓度，GDP增长，第II卷，A卷，Look it up");
    expect(text).toBe("PM2.5的浓度，GDP增长，第II卷，A卷，Look it up");
    expect(count).toBe(0);
    expect(written("PM=3").text).toBe("$PM=3$");
  });

  it("keeps a subquestion's number and the formatting it cannot carry", () => {
    expect(written("(1)AB=CD，求证").text).toBe("(1)$AB=CD$，求证");
    const bold = written({ type: "text", text: "AB", marks: [{ type: "bold" }] }, "的长");
    expect(bold.count).toBe(0);
  });

  it("leaves the letters that name choices", () => {
    const document = paper(choice([paragraph("点A在直线BC上")], [paragraph("AC")], [paragraph("A．错误，因为AB=2；故选C")]));
    writePlainMathAsFormulas(document, shown);
    const [stem, , answer, analysis] = (document.content.content[0] as any).content;
    expect(read(stem.content[0])).toBe("点$A$在直线$BC$上");
    expect(read(answer.content[0])).toBe("AC");
    expect(read(analysis.content[0])).toBe("A．错误，因为$AB=2$；故选C");
  });

  it("leaves headings alone", () => {
    const document = paper({ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "专题AB" }] });
    expect(writePlainMathAsFormulas(document, shown)).toBe(0);
  });
});
