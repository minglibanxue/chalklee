import { describe, expect, it, vi } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { findDocumentKnowledge, KNOWLEDGE_PROMPT, mayHoldKnowledge } from "./knowledgeAi";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, value: string) => ({ type: "paragraph", attrs: { id }, content: [text(value)] });
const heading = (id: string, level: number, value: string) => ({ type: "heading", attrs: { id, level }, content: [text(value)] });
const question = (id: string, stem: string, tags: string[] = []) => ({
  type: "question", attrs: { id, number: { mode: "auto" }, ...(tags.length ? { tags } : {}) },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }]
});
const documentWith = (content: unknown[]): ChalkLeeDocument => {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  return document;
};
const LONG = "分母中含有未知数的方程叫做分式方程，解分式方程要先去分母化为整式方程，求出的根要代入最简公分母检验，使最简公分母为零的根是增根，应当舍去。";

const handout = () => documentWith([
  heading("title", 1, "分式方程"),
  heading("k1", 2, "知识点1 分式方程"),
  paragraph("k1p", LONG),
  question("q1", "下列方程中是分式方程的是……", ["分式方程的定义"])
]);

describe("ChalkLee AI marking knowledge", () => {
  it("asks once with the outline and the knowledge points to choose from, the workspace's first", async () => {
    const ask = vi.fn(async () => '好的：{"knowledge":[{"start":"b2","end":"b3","title":null,"points":["分式方程的定义"]}]}');
    const items = await findDocumentKnowledge(handout(), ["一元一次方程", "分式方程的定义"], ask, new AbortController().signal);
    expect(items).toEqual([{ id: "k1", lastBlockId: "k1p", tags: ["分式方程的定义"] }]);
    expect(ask).toHaveBeenCalledTimes(1);
    const [instructions, request] = ask.mock.calls[0] as unknown as [string, string];
    expect(instructions).toBe(KNOWLEDGE_PROMPT);
    const sent = JSON.parse(request);
    expect(Object.keys(sent)).toEqual(["otherTags", "paper", "documentTags", "outline"]);
    expect(sent.otherTags).toEqual(["一元一次方程"]);
    expect(sent.documentTags).toEqual(["分式方程的定义"]);
    expect(sent.outline).toContain("b2 H2 知识点1 分式方程");
  });

  it("offers the subject's knowledge points after the tags in use, for a handout without tagged questions", async () => {
    const ask = vi.fn(async () => '{"knowledge":[{"start":"b2","end":"b3","points":["分式方程的解法","编的"]}]}');
    const items = await findDocumentKnowledge(handout(), ["一元一次方程"], ask, new AbortController().signal, ["一元一次方程", "分式方程的解法"]);
    expect(items).toEqual([{ id: "k1", lastBlockId: "k1p", tags: ["分式方程的解法"] }]);
    const sent = JSON.parse((ask.mock.calls[0] as unknown as [string, string])[1]);
    expect(sent.knowledgePoints).toEqual(["分式方程的解法"]);
  });

  it("asks a part once more when its reply cannot be read, then gives up", async () => {
    const ask = vi.fn(async () => "不是 JSON");
    await expect(findDocumentKnowledge(handout(), [], ask, new AbortController().signal)).rejects.toThrow();
    expect(ask).toHaveBeenCalledTimes(2);
    const fixed = vi.fn().mockResolvedValueOnce("{").mockResolvedValueOnce('{"knowledge":[]}');
    await expect(findDocumentKnowledge(handout(), [], fixed, new AbortController().signal)).resolves.toEqual([]);
    expect(fixed).toHaveBeenCalledTimes(2);
  });

  it("asks once more when it finds nothing where the headings find knowledge, and believes a second answer", async () => {
    const empty = vi.fn(async () => '{"knowledge":[]}');
    await expect(findDocumentKnowledge(handout(), [], empty, new AbortController().signal)).resolves.toEqual([]);
    expect(empty).toHaveBeenCalledTimes(2);
    const paper = documentWith([heading("title", 1, "期中"), paragraph("note", "班级：______ 姓名：______"), question("q1", "第 1 题……")]);
    const once = vi.fn(async () => '{"knowledge":[]}');
    await expect(findDocumentKnowledge(paper, [], once, new AbortController().signal)).resolves.toEqual([]);
    expect(once).toHaveBeenCalledTimes(1);
  });

  it("is not asked about a test paper, only about a document with explanations", () => {
    const paper = documentWith([
      heading("title", 1, "七年级期中数学"),
      paragraph("head", "班级：______ 姓名：______"),
      heading("s1", 2, "一、选择题（本大题共 10 小题，每小题 3 分）"),
      ...Array.from({ length: 10 }, (_, index) => question(`q${index}`, `第 ${index + 1} 题……`))
    ]);
    expect(mayHoldKnowledge(paper)).toBe(false);
    expect(mayHoldKnowledge(handout())).toBe(true);
  });
});
