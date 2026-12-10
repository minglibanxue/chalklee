import { describe, expect, it } from "vitest";
import { validateLatex } from "mathlive/ssr";
import type { ChalkLeeDocument } from "@chalklee/format";
import { isMathematicsPaper, writePlainMathAsFormulas } from "./plainMath";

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
  it("reads a set's full-width commas as its own", () => {
    expect(written("已知集合A={1，2，3}，M={-1，0，1}").text).toBe("已知集合$A=\\{1,2,3\\}$，$M=\\{-1,0,1\\}$");
  });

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
    // Across a space too, where one side takes the other, but not two names a space keeps apart.
    expect(written("在△ ", math("ABC"), "中").text).toBe("在$\\triangle ABC$中");
    expect(written(math("AB"), " = 3").text).toBe("$AB=3$");
    expect(written(math("AB"), " CD").text).toBe("$AB$ $CD$");
  });

  it("keeps a function with what it is of, and an expression with its brackets", () => {
    expect(written("计算：sin 30° + cos 60° = 1").text).toBe("计算：$\\sin 30^{\\circ}+\\cos 60^{\\circ}=1$");
    expect(written("求 sin x + cos y 的值").text).toBe("求$\\sin x+\\cos y$的值");
    expect(written("tan α = 2，log a = 1，f (x)=2x+1").text).toBe("$\\tan \\alpha =2$，$\\log a=1$，$f(x)=2x+1$");
    // A bracket opened or closed outside the run stays text, and what stands on its other side is read too.
    expect(written("求AB(2分)").text).toBe("求$AB$(2分)");
    expect(written("求AB(2x+1=3，见图)的值").text).toBe("求$AB$($2x+1=3$，见图)的值");
    expect(written("如图(AB=2，CD=3)").text).toBe("如图($AB=2$，$CD=3$)");
  });

  it("reads ratios, coordinates, roots, primes, sets and the variants Word and OCR type", () => {
    expect(written("AB:CD=2:3，AB：CD=2：3，解：x=2").text).toBe("$AB:CD=2:3$，$AB:CD=2:3$，解：$x=2$");
    expect(written("点A（1，2），点B(3，4)，点P（1/2，3）").text).toBe("点$A(1,2)$，点$B(3,4)$，点$P(1/2,3)$");
    expect(written("√(x+1)+√ab≤3").text).toBe("$\\sqrt{x+1}+\\sqrt{ab}\\le 3$");
    expect(written("点C落在C″处").text).toBe("点$C$落在$C''$处");
    expect(written("已知集合A={1,2,3}，B={x|x>0}，求A∩B，a∈A").text).toBe("已知集合$A=\\{1,2,3\\}$，$B=\\{x\\mid x>0\\}$，求$A\\cap B$，$a\\in A$");
    expect(written("在⊿ABC中，∠A=30º，AB≅CD").text).toBe("在$\\triangle ABC$中，$\\angle A=30^{\\circ}$，$AB\\cong CD$");
    expect(written("六边形ABCDEF的面积").text).toBe("六边形$ABCDEF$的面积");
  });

  it("sets the units in the formulas already there upright, as the units written as text are", () => {
    expect(written(math("AB = 12cm"), "，", math("x(cm/s)"), "，", math("2m+1")).text).toBe("$AB = 12\\mathrm{cm}$，$x(\\mathrm{cm/s})$，$2m+1$");
    expect(written(math("v = 12m/s"), "，", math("V = 8m^3"), "，", math("\\text{速度为5cm/s}"), "，", math("\\text{a\\}12cm}")).text)
      .toBe("$v = 12\\mathrm{m/s}$，$V = 8m^3$，$\\text{速度为5cm/s}$，$\\text{a\\}12cm}$");
    // A unit alone in brackets, its power written either way; a single letter may be a name.
    expect(written(math("S(cm^{2})"), "，", math("V(dm^3)"), "，", math("v(km / h)"), "，", math("t(s)")).text)
      .toBe("$S(\\mathrm{cm}^{2})$，$V(\\mathrm{dm}^3)$，$v(\\mathrm{km/h})$，$t(s)$");
    // As text, 2m/s is a measure like 2cm/s.
    expect(written("速度为2m/s，10m/min，5g/L，v=2m/s").text).toBe("速度为2m/s，10m/min，5g/L，$v=2\\mathrm{m}/\\mathrm{s}$");
  });

  it("reads exponents and indices, as marks or as characters", () => {
    expect(written("a", { type: "text", text: "2", marks: [{ type: "superscript" }] }, "+b²=c²").text).toBe("$a^{2}+b^{2}=c^{2}$");
    // Spaces typed in an exponent or index are only spacing.
    expect(written("求2", { type: "text", text: "n - 1", marks: [{ type: "superscript" }] }, "的值").text).toBe("求$2^{n-1}$的值");
    expect(written("a", { type: "text", text: "n + 1", marks: [{ type: "subscript" }] }, "=3").text).toBe("$a_{n+1}=3$");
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
    // Letters the paper's formulas use as a name are that name everywhere, as is a sequence written with an operator.
    expect(written("过点P作PM⊥AB于M，连接PM，求PM的长").text).toBe("过点$P$作$PM\\perp AB$于$M$，连接$PM$，求$PM$的长");
    expect(written("an=2n+1，in=5").text).toBe("$an=2n+1$，$in=5$");
    // Words in a formula's text are not names.
    const words = paper(paragraph(math("\\text{PM2.5}=75")), paragraph("PM的浓度"));
    writePlainMathAsFormulas(words, shown);
    expect(read(words.content.content[1])).toBe("PM的浓度");
  });

  it("keeps a subquestion's number and the formatting it cannot carry", () => {
    expect(written("(1)AB=CD，求证").text).toBe("(1)$AB=CD$，求证");
    const bold = written({ type: "text", text: "AB", marks: [{ type: "bold" }] }, "的长");
    expect(bold.count).toBe(0);
  });

  it("leaves the letters that name choices", () => {
    const document = paper(choice([paragraph("点A在直线BC上")], [paragraph("AC")], [paragraph("A．错误，因为AB=2；故选C"), paragraph("A：错误，B：正确，C、错误")]));
    writePlainMathAsFormulas(document, shown);
    const [stem, , answer, analysis] = (document.content.content[0] as any).content;
    expect(read(stem.content[0])).toBe("点$A$在直线$BC$上");
    expect(read(answer.content[0])).toBe("AC");
    expect(read(analysis.content[0])).toBe("A．错误，因为$AB=2$；故选C");
    expect(read(analysis.content[1])).toBe("A：错误，B：正确，C、错误");
  });

  it("tells a mathematics paper by its subject, or by its words when it names none", () => {
    const geometry = paper(paragraph("如图，在平行四边形ABCD中，对角线交于点O，求证：三角形AOB全等于三角形COD；若一次函数的图像经过点A，求线段AB的长"));
    expect(isMathematicsPaper(geometry, null)).toBe(true);
    expect(isMathematicsPaper(geometry, "物理")).toBe(false);
    expect(isMathematicsPaper(paper(paragraph("如图所示电路，电流表示数为0.2A，电压为3V，求电阻R的功率和电路中的总电阻；小球的动能")), null)).toBe(false);
    expect(isMathematicsPaper(paper(paragraph("Read the passage and answer the questions.")), null)).toBe(false);
  });

  it("leaves headings alone", () => {
    const document = paper({ type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "专题AB" }] });
    expect(writePlainMathAsFormulas(document, shown)).toBe(0);
  });
});
