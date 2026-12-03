import { describe, expect, it } from "vitest";
import { wordPageWithText } from "./wordTextSearch";

describe("finding printed text in a laid-out Word document", () => {
  const pages = [{ html: "<p>第一页</p>" }, { html: '<p><span>17.</span> 简述&nbsp;<b>原因</b>\n及影响</p>' }];
  it("finds text split across runs, spaces and entities", () => {
    expect(wordPageWithText(pages, "简述原因及影响")).toBe(1);
  });
  it("does not match markup, and reports text that is not there", () => {
    expect(wordPageWithText(pages, "span")).toBe(-1);
    expect(wordPageWithText(pages, "没有这段")).toBe(-1);
    expect(wordPageWithText(pages, "  ")).toBe(-1);
  });
});

describe("finding the same words printed again", () => {
  const pages = [{ html: "<p>1. 甲</p><p>【答案】B</p>" }, { html: "<p>2. 乙</p><p>【答案】B</p><p>3. 丙</p><p>【答案】 B</p>" }];
  it("counts the times from the start, across pages, and falls back to the first", async () => {
    const { wordTextPlace } = await import("./wordTextSearch");
    expect(wordTextPlace(pages, "【答案】B", 0)).toEqual({ page: 0, nth: 0 });
    expect(wordTextPlace(pages, "【答案】B", 2)).toEqual({ page: 1, nth: 1 });
    expect(wordTextPlace(pages, "【答案】B", 9)).toEqual({ page: 0, nth: 0 });
    expect(wordTextPlace(pages, "没有", 0)).toEqual({ page: -1, nth: 0 });
  });
});
