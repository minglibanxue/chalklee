import type { ChalkLeeDocument } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { goesOn, joinBrokenLines } from "./brokenLines";

describe("a paragraph that goes on with the one before", () => {
  it("is known by a bracket closed in it, or a sum that stopped after a sign", () => {
    for (const [first, next] of [["10. (251 -", "1）×8÷5=400（米）"], ["不可能是 15(= 19", "- 4)，只可能是 14"], ["(6) (7 443 +", "557) + 10"], ["[(3000 +", "500) × 2 - 2000] × 24"],
      ["第二排为8+", "10=18=9×2"], ["2 \\times", "(60 \\times 1000 \\div 15 + 1)"], ["所以，“江” +", "“南” < 9"]]) expect(goesOn(first, next), `${first} | ${next}`).toBe(true);
  });

  it("is the score of what is before it, alone on its line", () => {
    expect(goesOn("请结合文中相关部分简要分析。", "（6分）")).toBe(true);
    expect(goesOn("翻译下面的句子。", " ( 10 分 ) ")).toBe(true);
    for (const next of ["（6分）求值。", "（6）", "6分"]) expect(goesOn("请结合文中相关部分简要分析。", next), next).toBe(false);
    expect(goesOn(" ", "（6分）")).toBe(false);
  });

  it("is not known by the words alone, nor where something new begins", () => {
    for (const [first, next] of [
      // A list of formulas, and a formula on a line of its own.
      ["大数=和-小数,", "小数=和-大数."], ["这类图形里长方形的个数等于", "长边线段数×宽边线段数."], ["因此", "(1) 3"], ["原式=", "(4+16)×7"],
      // What begins with a number or a mark, or comes after the end of a sentence.
      ["(251 -", "11. 84÷(43-1)"], ["3 +", "(2) 5"], ["3 +", "③ 5"], ["（提示：先求和。", "再求差）"], ["共有 8 个.", "1）另一种方法"],
      // Labels are no open brackets; a word cut by its line is no sum; a long remark has paragraphs of its own.
      ["(1) 3 个", "(2) 5 个）"], ["a well-", "known story"], ["non -", "a story"], [`（${"很长的说明".repeat(13)}`, "到这里为止）"], ["（说明", `${"很长的说明".repeat(13)}）`], ["", "1）"], ["(3", " "]
    ]) expect(goesOn(first, next), `${first} | ${next}`).toBe(false);
  });
});

describe("joining them", () => {
  const text = (value: string) => ({ type: "text", text: value }), math = (latex: string) => ({ type: "mathInline", attrs: { latex } });
  const paragraph = (id: string, content: object[], attrs = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content });
  function join(...blocks: object[]) {
    const region = { type: "questionAnswer", attrs: { id: "r" }, content: blocks };
    const document = { content: { type: "doc", content: [{ type: "question", attrs: { id: "q" }, content: [region] }] }, provenance: { sources: [],
      anchors: (blocks as any[]).map((block, index) => ({ nodeId: block.attrs.id, sourceId: "original", locator: { kind: "pdf", page: 191 + index } })) } } as unknown as ChalkLeeDocument;
    joinBrokenLines(document);
    return { blocks: region.content as any[], anchors: document.provenance!.anchors! as any[] };
  }

  it("keeps words and formulas as they are, and finds both places in the original", () => {
    expect(join(paragraph("a", [text("(9) "), math("225236-(26+25+")]), paragraph("b", [math("175+74)=1"), text("。")])).blocks).toEqual([paragraph("a", [text("(9) "), math("225236-(26+25+"), text(" "), math("175+74)=1"), text("。")])]);
    const { blocks, anchors } = join(paragraph("a", [math("(251 -")]), paragraph("b", [text("1） "), math("\\times 8")]), paragraph("c", [text("完")]));
    expect(blocks).toEqual([paragraph("a", [math("(251 -"), text(" 1） "), math("\\times 8")]), paragraph("c", [text("完")])]);
    expect(anchors.map(({ nodeId, locator }) => [nodeId, locator.page])).toEqual([["a", 191], ["a", 192], ["c", 193]]);
  });

  it("goes on over several lines", () => {
    const { blocks, anchors } = join(paragraph("a", [text("(1 +")]), paragraph("b", [text("2 +")]), paragraph("c", [text("3) = 6")]));
    expect(blocks).toEqual([paragraph("a", [text("(1 +"), text(" 2 +"), text(" 3) = 6")])]);
    expect(new Set(anchors.map(anchor => anchor.nodeId))).toEqual(new Set(["a"]));
  });

  it("leaves paragraphs set differently, with a picture between them, or in a table", () => {
    const count = (...blocks: object[]) => join(...blocks).blocks.length;
    expect(count(paragraph("a", [text("(1 +")]), paragraph("b", [text("2)")], { textAlign: "center" }))).toBe(2);
    expect(count(paragraph("a", [text("(1 +")], { listType: "bullet" }), paragraph("b", [text("2)")], { listType: "bullet" }))).toBe(2);
    expect(count(paragraph("a", [text("(1 +"), { type: "imageInline", attrs: { id: "i", assetId: "x" } }]), paragraph("b", [text("2)")]))).toBe(2);
    const table = { type: "table", attrs: { id: "t" }, content: [{ type: "tableRow", attrs: { id: "tr" }, content: [{ type: "tableCell", attrs: { id: "td" }, content: [paragraph("x", [text("(1 +")]), paragraph("y", [text("2)")])] }] }] };
    expect((join(table).blocks[0] as any).content[0].content[0].content).toHaveLength(2);
  });
});
