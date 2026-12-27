import { describe, expect, it } from "vitest";
import { chalkLeeCategoryNumberText, chalkLeeCategoryNumbering } from "@chalklee/format";
import type { PreparedImport } from "../../shared/conversion/types";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { chalkLeeQuestionNumbers } from "../../shared/document/numbering";
import { importAppearance } from "../../shared/conversion/importDocument";
import { correctedInput, planFileText, planPaper, planProblems, printedNumbers, readPlan, startingPlan } from "./externalPlan";
import type { RuleReading } from "./referenceAgent";

const paper = (blocks: any[]): PreparedImport => ({ sourcePath: "/paper.docx", sourceHash: "0".repeat(64), page: importAppearance().page, warnings: [],
  units: [{ id: "part_1", label: "第 1 部分", nativeReferences: true, images: [], blocks }] } as PreparedImport);
const blockOf = (input: PreparedImport, id: string) => input.units[0].blocks.find(block => block.attrs.id === id) as any;

describe("plans an external AI application writes", () => {
  it("rewrites only what a correction changes, keeping the rest of the paragraph's formatting and pictures", () => {
    const input = paper([
      { type: "paragraph", attrs: { id: "s1" }, content: [{ type: "text", text: "The " }, { type: "text", text: "quick", marks: [{ type: "underline" }] }, { type: "text", text: " brown f0x." }] },
      { type: "paragraph", attrs: { id: "s2" }, content: [{ type: "text", text: "已知 " }, { type: "imageInline", attrs: { assetId: "formula_1" } }, { type: "text", text: "，求 x。" }] },
      { type: "image", attrs: { id: "s3", assetId: "formula_2" } },
      { type: "table", attrs: { id: "s4" }, content: [] }
    ]);
    const corrected = correctedInput(input, [{ ref: "s1", text: "The quick brown fox." }, { ref: "s2", text: "已知 $x^2=4$，求 x。" }, { ref: "s3", text: "$y=kx+b$" }]);
    expect(blockOf(corrected, "s1").content).toEqual([{ type: "text", text: "The " }, { type: "text", text: "quick", marks: [{ type: "underline" }] }, { type: "text", text: " brown fox." }]);
    expect(blockOf(corrected, "s2").content).toEqual([{ type: "text", text: "已知 " }, { type: "mathInline", attrs: { latex: "x^2=4" } }, { type: "text", text: "，求 x。" }]);
    expect(blockOf(corrected, "s3")).toEqual({ type: "blockMath", attrs: { id: "s3", latex: "y=kx+b" } });
    // The original is not changed.
    expect(blockOf(input, "s1").content[2].text).toBe(" brown f0x.");
    // A picture kept as the listing writes it stays the picture.
    expect(blockOf(correctedInput(input, [{ ref: "s2", text: "已知：[图片 formula_1]，求 x。" }]), "s2").content).toEqual([
      { type: "text", text: "已知：" }, { type: "imageInline", attrs: { assetId: "formula_1" } }, { type: "text", text: "，求 x。" }]);
    expect(() => correctedInput(input, [{ ref: "s2", text: "已知 [图片 formula_9]，求 x。" }])).toThrow("原来没有它");
    expect(() => correctedInput(input, [{ ref: "s4", text: "表格" }])).toThrow("表格");
    expect(() => correctedInput(input, [{ ref: "s9", text: "什么" }])).toThrow("不是 source.txt 中的一段");
    expect(() => correctedInput(input, [{ ref: "s1", text: "The quick brown $\\frac{1}{$ fox." }])).toThrow("写得不对");
  });

  it("starts from the rules' reading, each item and run of text a line, and reads back what the agent wrote", () => {
    const input = paper(["s1", "s2", "s3", "s4", "s5"].map(id => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: id }] })));
    const reading = { items: [{ blocks: [{ type: "question", stem: [{ ref: "s2" }] }] }, { blocks: [{ type: "question", stem: [{ ref: "s5" }] }] }] } as unknown as RuleReading;
    const fragments = startingPlan(reading, input);
    expect(fragments).toEqual([{ key: "t1", blocks: [{ refs: "s1" }] }, { key: "r1", blocks: [{ rules: "R1" }] }, { key: "t2", blocks: [{ refs: "s3~s4" }] }, { key: "r2", blocks: [{ rules: "R2" }] }]);
    const text = planFileText({ corrections: [], fragments });
    expect(text.split("\n").filter(line => line.includes('"key"'))).toHaveLength(4);
    expect(readPlan(text)).toEqual({ corrections: [], fragments });
    expect(() => readPlan("{")).toThrow("不是有效的 JSON");
    expect(() => readPlan(JSON.stringify({ fragments: [{ key: "a", blocks: [] }, { key: "a", blocks: [] }] }))).toThrow("key 都是");
    expect(() => readPlan(JSON.stringify({ fragments: [], corrections: [{ ref: "s1", text: "a" }, { ref: "s1", text: "b" }] }))).toThrow("改了两次");
  });

  it("keeps a question the rules missed in a fragment with its solution, apart from the next one's", () => {
    const written = ["专题一 勾股定理", "1 求 BC 的长", "【解析】连接 MN", "∴ BC = 5", "2 求 AC 的长", "【解析】作 AE ⊥ BC", "专题二 四边形", "矩形的对角线相等"];
    const input = paper(written.map((text, index) => ({ type: /^专题/.test(text) ? "heading" : "paragraph", attrs: { id: `s${index + 1}`, ...(/^专题/.test(text) ? { level: 2 } : {}) }, content: [{ type: "text", text }] })));
    expect(startingPlan({ items: [] } as unknown as RuleReading, input).flatMap(fragment => fragment.blocks)).toEqual([{ refs: "s1~s4" }, { refs: "s5~s6" }, { refs: "s7~s8" }]);
  });

  it("names questions as a badge beside the number prints them, without writing them out again", async () => {
    const input = paper(["1．计算 2+3 的值.", "【解析】5", "1．计算 4+5 的值.", "【解析】9", "2．计算 6+7 的值.", "【解析】13"].map((text, index) => ({ type: "paragraph", attrs: { id: `s${index + 1}` }, content: [{ type: "text", text }] })));
    const organize = (fragments: any[]) => planPaper({ input, template: createEmptyChalkLeeDocument("讲义"), plan: { corrections: [], fragments }, asked: false, sourceName: "讲义.pdf", signal: new AbortController().signal });
    // As the paper prints them, a question numbered by its kind included.
    const labels = (document: any) => {
      const { places, categories } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
      return document.content.content.filter((block: any) => block.type === "question").map(({ attrs }: any) => {
        const look = chalkLeeCategoryNumbering(document.appearance.styles, attrs.category), count = categories.get(attrs.id);
        return attrs.number.mode === "fixed" ? attrs.number.label : look && count ? chalkLeeCategoryNumberText(look, count.count, count.lead) : String(places.get(attrs.id));
      });
    };
    const same = await organize([{ key: "r1", blocks: [{ rules: "R1" }] }, { key: "r2", blocks: [{ rules: "R2" }] }, { key: "r3", blocks: [{ rules: "R3" }] }]);
    expect(labels(same.compiled.document)).toEqual(["1", "1", "2"]);
    expect(planProblems(same).join()).toContain('"number":"例1"');
    const named = await organize([{ key: "r1", blocks: [{ rules: "R1", number: "例1" }] }, { key: "q2", blocks: [{ type: "question", number: "练1", kind: "free-response", stem: [{ ref: "s3", stripPrefix: "1．" }], analysis: [{ ref: "s4" }] }] }, { key: "r3", blocks: [{ rules: "R3", number: "练2" }] }]);
    expect(planProblems(named)).toEqual([]);
    expect(labels(named.compiled.document)).toEqual(["例1", "练1", "练2"]);
    expect(JSON.stringify(named.compiled.document)).not.toContain("1．计算");
    // A name whose number is not the one printed is not used, and said; one for several questions at once cannot be.
    const wrong = await organize([{ key: "r1", blocks: [{ rules: "R1~R2" }] }, { key: "r3", blocks: [{ rules: "R3", number: "练3" }] }]);
    expect(labels(wrong.compiled.document)[2]).toBe("2");
    expect(planProblems(wrong).join()).toContain("片段 r3 的 number“练3”没有用上");
    expect(() => printedNumbers([{ key: "r1", blocks: [{ rules: "R1~R2", number: "例1" }] }], input)).toThrow("一次只能配一项");
    expect(() => printedNumbers([{ key: "r1", blocks: [{ rules: "R1", number: "7" }] }], input)).toThrow("只用来补");
  });

  it("says what kept a plan from being organized, and each fragment left to the rules once", () => {
    const fragment = { key: "q2", blocks: [{ ref: "p2" }] };
    const problems = planProblems({ failure: "题目还没整理完，进度已保存", blocking: ["原稿原生公式被改写或遗漏：m^{2}。请保留原公式或原生ref。"],
      dropped: [{ key: "q2", error: "存不下" }, { key: "a5", error: "答案结构校验未通过" }],
      repair: { refused: [{ fragment, error: "段落 p2 被重复引用" }], missing: [{ ref: "p2", text: "2．" }, { ref: "p9", text: "9．下列" }], issues: [] } });
    expect(problems[0]).toContain("原稿原生公式被改写或遗漏：m^{2}");
    expect(problems.filter(problem => problem.includes("q2"))).toEqual(["片段 q2 没有收下，程序改按规则整理了它的段落：段落 p2 被重复引用"]);
    // The run of text the plan started with, a solution in it: a question to write, not something refused.
    const unread = planProblems({ failure: "", blocking: [], dropped: [], repair: { refused: [{ fragment: { key: "t2", blocks: [{ refs: "p3~p9" }] }, error: "答案结构校验未通过：p5 是解析，须归入对应题目的 analysis 或独立 answerEntry，不能留作普通正文。" }], missing: [], issues: [] } });
    expect(unread).toHaveLength(1);
    expect(unread[0]).toContain("片段 t2 里可能有没认出的题：从 p5 起是解析");
    expect(problems).toContain("片段 a5 放进文档后存不下，程序改按规则整理了它的段落：答案结构校验未通过");
    expect(problems.at(-1)).toBe("有 1 段没有写进 fragments，程序按规则放了它们：p9（9．下列）");
  });
});
