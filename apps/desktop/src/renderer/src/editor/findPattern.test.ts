import { describe, expect, it } from "vitest";
import { findPattern, findPatternSource, findReplacementParts } from "../../../shared/document/findPattern";

const found = (pattern: string, text: string) => [...text.matchAll(findPattern(pattern)!)].map(match => match[0]);

describe("a regular expression typed into the find bar", () => {
  it("takes either width of letters, digits and marks, and a full-width bracket as itself", () => {
    expect(found("第\\d+章", "第１２章 第3章 第三章")).toEqual(["第１２章", "第3章"]);
    expect(found("（\\w）", "(a)（Ｂ）")).toEqual(["(a)", "（Ｂ）"]);
    expect(found("[a-c]+", "ＡＢＣd")).toEqual(["ＡＢＣ"]);
    expect(found("\\（1\\）\\、", "（1）、(1)、")).toEqual(["（1）、", "(1)、"]);
    expect(found("[(（]+", "a(（")).toEqual(["(（"]);
  });

  it("keeps groups, choices, counts and references", () => {
    expect(found("^(?:考点|专题)[一二三]{1,2}", "专题二：数轴")).toEqual(["专题二"]);
    expect(found("(.)\\1", "甲甲乙")).toEqual(["甲甲"]);
    expect(found("(?<=例)\\d(?!\\d)", "例12 例3")).toEqual(["3"]);
    expect(found("[\\u4e00-\\u9fa5]+", "ab汉字")).toEqual(["汉字"]);
    expect(found("\\p{Script=Han}+", "ab汉字")).toEqual(["汉字"]);
    expect(found("a{", "a{")).toEqual(["a{"]);
  });

  it("stays on one line unless a line break is written", () => {
    expect(found("一\\s*", "一 \n二")).toEqual(["一 "]);
    expect(found("一[^二]*", "一 甲\n二")).toEqual(["一 甲"]);
    expect(found("[\\s\\S]+", "一 \n二")).toEqual(["一 ", "二"]);
    expect(found("\\D+", "甲\n1")).toEqual(["甲"]);
    expect(found("[^\\d\\s]+", "甲 1乙")).toEqual(["甲", "乙"]);
    expect(found("一\\n二", "一\n二")).toEqual(["一\n二"]);
  });

  it("is nothing while it is not whole", () => {
    for (const pattern of ["(", "[一", "*", "a\\", "[z-a]"]) expect(findPatternSource(pattern)).toBeNull();
  });

  it("reads $1, $& and $$ in what replaces it", () => {
    expect(findReplacementParts("第$1章$$", 1)).toEqual(["第", 1, "章$"]);
    expect(findReplacementParts("$12$&$3", 2)).toEqual([1, "2", 0, "$3"]);
    expect(findReplacementParts("", 2)).toEqual([]);
  });
});
