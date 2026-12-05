import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { applyRequirementEdits, applyRequirementLayout, applyRequirementRules, parseRequirementPlan, requirementContent, requirementParagraphs } from "./requirements";

const text = (value: string, marks?: unknown[]) => ({ type: "text", text: value, ...(marks ? { marks } : {}) });
const math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
const paragraph = (id: string, ...content: unknown[]) => ({ type: "paragraph", attrs: { id }, content });
function paper(...content: unknown[]): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("测试");
  document.content.content = content as never;
  return document;
}
const inline = (document: ChalkLeeDocument, index = 0) => (document.content.content[index] as any).content;
const plain = (document: ChalkLeeDocument, index = 0) => (inline(document, index) ?? []).map((node: any) => node.type === "text" ? node.text : `$${node.attrs.latex}$`).join("");

describe("conversion requirements", () => {
  it("keeps only rules that change the form", () => {
    expect(parseRequirementPlan({
      replacements: [{ find: "。", replace: "．" }, { find: ".", replace: "。" }, { find: "答案", replace: "" }],
      fullWidthPunctuation: true,
      formulaCommands: [{ find: "\\frac", replace: "\\dfrac" }, { find: "\\alpha", replace: "\\beta" }],
      notDone: [{ requirement: "补上答案", reason: "转换只保留原稿内容" }, { requirement: "", reason: "x" }]
    })).toEqual({
      replacements: [{ find: "。", replace: "．" }], fullWidthPunctuation: true, formulaCommands: [{ find: "\\frac", replace: "\\dfrac" }],
      notDone: [{ requirement: "补上答案", reason: "转换只保留原稿内容" }]
    });
  });

  it("sets the paper, body text and option layout asked for, within sensible values", () => {
    expect(parseRequirementPlan({ layout: { pageSize: "B5", chineseFont: "楷体", latinFont: "Computer Modern", fontSizePt: 12, lineHeight: 9, optionLayout: "auto" }, fillAnswers: { analysis: true } }))
      .toEqual({ layout: { chineseFont: "楷体", latinFont: "Computer Modern", fontSizePt: 12 }, fillAnswers: { analysis: true } });
    const document = paper({ type: "question", attrs: { id: "q1", kind: "choice", number: { mode: "auto" } }, content: [
      { type: "questionStem", attrs: { id: "s" }, content: [paragraph("p1", text("题"))] },
      { type: "optionGroup", attrs: { id: "o" }, content: [{ type: "option", attrs: { id: "a", label: "A" }, content: [paragraph("p2", text("1"))] }] }
    ] });
    expect(applyRequirementLayout(document, { pageSize: "A3", orientation: "landscape", chineseFont: "楷体", fontSizePt: 16, lineHeight: 1.9, optionLayout: "four-column" })).toBe(5);
    expect(document.appearance.page).toMatchObject({ size: "A3", orientation: "landscape" });
    expect(document.appearance.body).toMatchObject({ fontFamilies: ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"], fontSizePt: 16, lineHeight: 1.9 });
    expect((document.content.content[0] as any).content[1].attrs.layout).toBe("four-column");
    expect(applyRequirementLayout(document, { pageSize: "A3", chineseFont: "楷体", fontSizePt: 16 })).toBe(0);
  });

  it("keeps the original's column width when the paper changes", () => {
    const document = paper(paragraph("p1", text("题")));
    document.appearance.page = { ...document.appearance.page, size: "A3", orientation: "landscape", columnCount: 3 };
    applyRequirementLayout(document, { pageSize: "A4", orientation: "portrait" });
    expect(document.appearance.page).toMatchObject({ size: "A4", orientation: "portrait", columnCount: 1 });
    document.appearance.page = { ...document.appearance.page, columnCount: 2 };
    applyRequirementLayout(document, { pageSize: "A3", orientation: "landscape" });
    expect(document.appearance.page).toMatchObject({ size: "A3", orientation: "landscape", columnCount: 4 });
  });

  it("makes Chinese punctuation full-width and leaves English, numbers and formulas", () => {
    const document = paper(
      paragraph("p1", text("已知"), math("a,b"), text(","), math("b>0"), text(",求证:"), math("a+b>2"), text(" . 下列说法正确的是( )")),
      paragraph("p2", text("Tom said, \"Look (at) this.\" It costs 1,000 yuan at 8:30.")),
      paragraph("p3", text("小明说\"你好\"(见图1.2)")),
      paragraph("p4", text("1. 计算下列各式"))
    );
    expect(applyRequirementRules(document, { fullWidthPunctuation: true, replacements: [{ find: "。", replace: "．" }] })).toBeGreaterThan(0);
    expect(plain(document, 0)).toBe("已知$a,b$，$b>0$，求证：$a+b>2$．下列说法正确的是（ ）");
    expect(plain(document, 3)).toBe("1. 计算下列各式");
    expect(plain(document, 1)).toBe("Tom said, \"Look (at) this.\" It costs 1,000 yuan at 8:30.");
    expect(plain(document, 2)).toBe("小明说“你好”（见图1.2）");
  });

  it("changes equivalent formula commands and puts a space before units", () => {
    const document = paper(paragraph("p1", text("长为"), math("\\frac{1}{2}5\\mathrm{cm}"), text("，"), math("2\\mathrm{N_2}+10\\mathrm{N}")));
    expect(applyRequirementRules(document, { formulaCommands: [{ find: "\\frac", replace: "\\dfrac" }], unitSpacing: true })).toBe(2);
    expect(plain(document)).toBe("长为$\\dfrac{1}{2}5\\ \\mathrm{cm}$，$2\\mathrm{N_2}+10\\ \\mathrm{N}$");
  });

  it("reads a paragraph with formulas and untouchable parts", () => {
    const document = paper(paragraph("p1", text("长为"), math("5"), { type: "blank", attrs: { id: "b1" } }), paragraph("p2"));
    expect(requirementParagraphs(document)).toEqual([{ id: "p1", text: "长为$5$[[填空]]" }]);
  });

  it("compares content without form", () => {
    expect(requirementContent("长为5cm。")).toBe(requirementContent("长为 $5\\ \\mathrm{cm}$．"));
    expect(requirementContent("$\\frac{1}{2}\\le x$")).toBe(requirementContent("$\\dfrac12\\leqslant x$"));
    expect(requirementContent("长为5cm")).not.toBe(requirementContent("长为6cm"));
    expect(requirementContent("3×4")).toBe(requirementContent("$3\\times 4$"));
    expect(requirementContent("增长了15%,共200万元")).toBe(requirementContent("增长了$15\\%$，共$200$万元"));
  });

  it("puts numbers into formulas and keeps the formatting of the text", () => {
    const bold = [{ type: "bold" }];
    const document = paper(paragraph("p1", text("线段长为5cm，面积为"), math("S"), text("平方米", bold)));
    const result = applyRequirementEdits(document, [
      { id: "p1", before: "长为5cm，", after: "长为 $5\\ \\mathrm{cm}$ ，" },
      { id: "p1", before: "面积为$S$平方米", after: "面积为 $S$ 平方米" }
    ]);
    expect(result).toEqual({ applied: 1, rejected: 1 }); // the second crosses text in two formats
    expect(inline(document)).toEqual([text("线段长为"), math("5\\ \\mathrm{cm}"), text("，面积为"), math("S"), text("平方米", bold)]);
  });

  it("rejects edits that change the content", () => {
    const document = paper(paragraph("p1", text("下列说法不正确的是"), math("x=5"), text("（5分）")));
    const result = applyRequirementEdits(document, [
      { id: "p1", before: "不正确", after: "正确" },
      { id: "p1", before: "$x=5$", after: "$x=6$" },
      { id: "p1", before: "x=", after: "x =" },
      { id: "p1", before: "缺少", after: "缺" },
      { id: "p2", before: "a", after: "b" }
    ]);
    expect(result).toEqual({ applied: 0, rejected: 5 });
    expect(plain(document)).toBe("下列说法不正确的是$x=5$（5分）");
  });

  it("leaves out a part in brackets or a whole paragraph when asked", () => {
    const document = paper(paragraph("p1", text("计算下列各式（5分）")), paragraph("p2", text("听力原文：W: Hello.")), paragraph("p3", text("第二题")));
    expect(applyRequirementEdits(document, [{ id: "p1", before: "（5分）", after: "" }, { id: "p2", before: "听力原文：W: Hello.", after: "" }])).toEqual({ applied: 2, rejected: 0 });
    expect(document.content.content.map(node => (node as any).attrs.id)).toEqual(["p1", "p3"]);
    expect(plain(document)).toBe("计算下列各式");
  });

  it("keeps years, question numbers and scores as text", () => {
    const document = paper(paragraph("p1", text("2024年第3题共5分,长为5cm")));
    expect(applyRequirementEdits(document, [{ id: "p1", before: "2024年第3题共5分,长为5cm", after: "$2024$年第$3$题共$5$分，长为$5\\ \\mathrm{cm}$" }])).toEqual({ applied: 1, rejected: 0 });
    expect(plain(document)).toBe("2024年第3题共5分，长为$5\\ \\mathrm{cm}$");
  });

  it("never edits blanks or part of a formula", () => {
    const document = paper(paragraph("p1", text("长为"), math("5x"), text("cm"), { type: "blank", attrs: { id: "b1" } }));
    expect(applyRequirementEdits(document, [
      { id: "p1", before: "5x$cm", after: "5x\\ \\mathrm{cm}$" },
      { id: "p1", before: "cm[[填空]]", after: "cm [[填空]]" }
    ])).toEqual({ applied: 0, rejected: 2 });
  });
});
