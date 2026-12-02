import type { ChalkLeeDocument } from "@chalklee/format";
import { expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { ImportUnit, PreparedImport } from "../../shared/conversion/types";
import { assessAutonomousDraft, compileAutonomousDraft } from "./autonomous/state";
import { dropRepeatedEndings } from "./repeatedEndings";

let next = 0;
const block = (type: string, text: string) => ({ type, attrs: { id: `${++next}:${text}` }, content: text ? [{ type: "text", text }] : [] });
const paper = (...ending: ReturnType<typeof block>[]) => {
  const content = [block("heading", "2025年某地考试（甲卷）"), block("heading", "化学"), block("paragraph", "本卷满分100分，考试时间75分钟。"), block("heading", "一、选择题"), block("question", "1. 题目"), ...ending];
  return { content: { type: "doc", content }, provenance: { sources: [], anchors: content.map(item => ({ nodeId: item.attrs.id })) } } as unknown as ChalkLeeDocument;
};
const left = (document: ChalkLeeDocument) => {
  dropRepeatedEndings(document);
  expect(document.provenance!.anchors!.map((anchor: any) => anchor.nodeId)).toEqual(document.content.content.map((item: any) => item.attrs.id));
  return document.content.content.slice(5).map((item: any) => item.attrs.id.split(":")[1]);
};

it("takes out titles after the last question that were there before, with other spaces and signs", () => {
  expect(left(paper(block("heading", "2025 年某地考试(甲卷)"), block("heading", "化 学"), block("heading", "一、选择题：")))).toEqual([]);
});

it("takes out all that the paper began with, where nothing after the last question is new", () => {
  const time = () => block("paragraph", "本卷满分 100 分, 考试时间 75 分钟。");
  expect(left(paper(block("heading", "化学"), time(), block("paragraph", ""), block("heading", "一、选择题")))).toEqual([]);
  const formula = { type: "blockMath", attrs: { id: `${++next}:formula`, latex: "\\text{本卷满分} 100 \\text{分，考试时间} 75 \\text{分钟。}" }, content: [] };
  expect(left(paper(block("heading", "化学"), formula as never))).toEqual([]);
  expect(left(paper(block("heading", "化学"), { ...formula, attrs: { ...formula.attrs, latex: "x=100" } } as never))).toHaveLength(2);
  expect(left(paper(block("heading", "化学"), time(), block("paragraph", "评分说明")))).toEqual(["化学", "本卷满分 100 分, 考试时间 75 分钟。", "评分说明"]);
  // A picture or a blank there is no repeated line, whatever its words.
  const pictured = { ...time(), content: [...time().content, { type: "imageInline" }] };
  expect(left(paper(block("heading", "化学"), pictured as never))).toHaveLength(2);
});

it("takes out the labels of answers that have gone to their questions too, but not where one of them is left", () => {
  const labels = () => ["【1~3题答案】", "【第4题答案】", "【5、6 题答案】", "7-9题解析"].map(text => block("heading", text));
  expect(left(paper(block("heading", "化学"), ...labels(), block("heading", "一、选择题"), block("paragraph", "【10题详解】")))).toEqual([]);
  expect(left(paper(...labels()))).toEqual([]);
  expect(left(paper(...labels(), block("paragraph", "A B C")))).toHaveLength(5);
  // A label with words of its own, and the title of a part that is not there.
  for (const text of ["【1~3题答案】A", "参考答案", "第3题答案见下页"]) expect(left(paper(block("heading", text)))).toEqual([text]);
});

it("keeps new titles, and all of them where anything else comes after the last question, or there is none", () => {
  expect(left(paper(block("heading", "化学"), block("heading", "附录")))).toEqual(["附录"]);
  for (const other of [block("paragraph", "评分说明"), block("image", ""), block("table", "甲")]) {
    expect(left(paper(block("heading", "化学"), other))).toHaveLength(2);
    expect(left(paper(other, block("heading", "化学")))).toHaveLength(2);
  }
  expect(left(paper())).toEqual([]);
  const titles = { content: { type: "doc", content: [block("heading", "化学"), block("heading", "化学")] } } as unknown as ChalkLeeDocument;
  dropRepeatedEndings(titles);
  expect(titles.content.content).toHaveLength(2);
});

it("does not have the formulas it takes out looked for", () => {
  const words = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
  const masses = (id: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: "相对原子质量：" }, { type: "mathInline", attrs: { latex: "\\mathrm{H} - 1" } }] });
  const display = (id: string) => ({ type: "blockMath", attrs: { id, latex: "\\mathrm{Fe} - 56" } });
  const blocks = [words("s1", "化学"), masses("s2"), display("s3"), words("s4", "1. 铁的质量是多少？"), words("s5", "化学"), masses("s6"), display("s7")] as ImportUnit["blocks"];
  const input: PreparedImport = { sourcePath: "test.pdf", sourceHash: "abc", page: createEmptyChalkLeeDocument("test").appearance.page, warnings: [], units: [{ id: "page_1", label: "第 1 页", page: 1, nativeReferences: true, blocks, images: [] }] };
  const fragment = (key: string, order: number, ...content: object[]) => ({ key, order, unitIds: ["page_1"], continuesPrevious: false, warnings: [], blocks: content });
  const draft = { version: "chalklee-autonomous-5", revision: 1, plan: "", figures: [], seenUnits: ["page_1"],
    fragments: [fragment("front", 0, { ref: "s1", as: "heading" }, { ref: "s2" }, { ref: "s3" }), fragment("q1", 1, { type: "question", number: "1", kind: "free-response", stem: [{ ref: "s4", stripPrefix: "1." }] }),
      fragment("end", 2, { ref: "s5", as: "heading" }, { ref: "s6" }, { ref: "s7" })],
    sourceChecks: [{ unitId: "page_1", fragmentKeys: ["front", "q1", "end"], questionNumbers: ["1"], note: "ok" }] } as unknown as Parameters<typeof compileAutonomousDraft>[2];
  const compiled = compileAutonomousDraft(input, createEmptyChalkLeeDocument("test"), draft);
  expect(compiled.document.content.content.map(block => block.type)).toEqual(["heading", "paragraph", "blockMath", "question"]);
  expect(assessAutonomousDraft(input, draft, compiled).filter(issue => issue.includes("公式"))).toEqual([]);
});
