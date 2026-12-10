import { describe, expect, it } from "vitest";
import { formatElectronPageRanges, normalizeOutputPages, parseOutputPageSelection } from "./output";

describe("output page selection", () => {
  it("parses single pages, ranges, Chinese separators and full-width digits in ascending order", () => {
    expect(parseOutputPageSelection("3", 10)).toEqual({ ok: true, pages: [3] });
    expect(parseOutputPageSelection("1-3, 5, 8-10", 10)).toEqual({ ok: true, pages: [1, 2, 3, 5, 8, 9, 10] });
    expect(parseOutputPageSelection("１－３、5，7～8；10到10", 10)).toEqual({ ok: true, pages: [1, 2, 3, 5, 7, 8, 10] });
    expect(parseOutputPageSelection("5, 1 - 3, 2至4", 10)).toEqual({ ok: true, pages: [1, 2, 3, 4, 5] });
    expect(parseOutputPageSelection("2 4 6", 10)).toEqual({ ok: true, pages: [2, 4, 6] });
  });

  it("reports empty, syntax, reversed order and out-of-range inputs with distinct reasons", () => {
    expect(parseOutputPageSelection("   ", 10)).toMatchObject({ ok: false, reason: "empty" });
    expect(parseOutputPageSelection("1-", 10)).toMatchObject({ ok: false, reason: "format" });
    expect(parseOutputPageSelection("-3", 10)).toMatchObject({ ok: false, reason: "format" });
    expect(parseOutputPageSelection("1-2-3", 10)).toMatchObject({ ok: false, reason: "format" });
    expect(parseOutputPageSelection("abc", 10)).toMatchObject({ ok: false, reason: "format" });
    expect(parseOutputPageSelection("5-2", 10)).toMatchObject({ ok: false, reason: "order" });
    expect(parseOutputPageSelection("0", 10)).toMatchObject({ ok: false, reason: "range" });
    expect(parseOutputPageSelection("1-11", 10)).toEqual({ ok: false, reason: "range", error: "超出总页数（当前共 10 页）" });
    expect(parseOutputPageSelection("12-2", 10)).toMatchObject({ ok: false, reason: "range" });
  });

  it("normalizes page lists against the document's laid-out sheet count", () => {
    expect(normalizeOutputPages(undefined, 5)).toBeUndefined();
    expect(normalizeOutputPages([], 5)).toBeUndefined();
    expect(normalizeOutputPages([1, 2, 3, 4, 5], 5)).toBeUndefined();
    expect(normalizeOutputPages([4, 2, 2], 5)).toEqual([2, 4]);
    expect(() => normalizeOutputPages([1, 6], 5)).toThrow("页码超出范围，当前共 5 页。");
    expect(() => normalizeOutputPages([0], 5)).toThrow("页码超出范围，当前共 5 页。");
  });

  it("formats sorted pages as Electron printToPDF pageRanges", () => {
    expect(formatElectronPageRanges([1, 2, 3, 5, 8, 9, 10])).toBe("1-3, 5, 8-10");
    expect(formatElectronPageRanges([4])).toBe("4");
  });
});
