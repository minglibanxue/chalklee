import type { ChalkLeeBoxText } from "@chalklee/format";
import { describe, expect, it } from "vitest";
import { chalkLeeBlockTextCss, chalkLeeBlockTextWith, chalkLeeStyleTableInBlock } from "./blockText";

describe("the words of a framed block", () => {
  it("are written by the block for all that is in it, and underlined paragraph by paragraph", () => {
    expect(chalkLeeBlockTextCss(undefined)).toBe("");
    expect(chalkLeeBlockTextCss({})).toBe("");
    expect(chalkLeeBlockTextCss({ fontSizePt: 9, underline: true }).split("\n")).toEqual([
      "[data-chalklee-box] > .chalklee-box-content { font-size: 9pt; }",
      "[data-chalklee-box] > .chalklee-box-content p { font-size: 9pt; text-decoration: underline; }"
    ]);
  });

  it("set its running text apart from 正文, in characters that follow the size", () => {
    const css = chalkLeeBlockTextCss({ fontSizePt: 9, firstLineIndentChars: 0, firstLineIndentPt: 0, spaceBeforePt: 6 });
    expect(css).toContain("text-indent: 0em");
    expect(css).toContain("margin-top: 6pt");
    // Not on the frame, whose own room it is not, nor on the questions in it.
    expect(css.split("\n").filter(rule => /text-indent|margin/.test(rule)).every(rule => rule.includes('[data-pstyle="body"]:not(:where(.chalklee-question-object *'))).toBe(true);
    const table = { version: 1 as const, paragraphs: { body: { id: "body", name: "正文", look: { firstLineIndentChars: 2, firstLineIndentPt: 22 } } } };
    expect(chalkLeeStyleTableInBlock(table, { firstLineIndentPt: 0 }).paragraphs.body.look).toEqual({ firstLineIndentPt: 0 });
    expect(chalkLeeBlockTextWith<ChalkLeeBoxText>({ firstLineIndentChars: 2, firstLineIndentPt: 22 }, { firstLineIndentPt: 10 })).toEqual({ firstLineIndentPt: 10 });
  });

  it("read as 正文 with the block's settings over the document's", () => {
    const table = { version: 1 as const, paragraphs: { body: { id: "body", name: "正文", look: { fontSizePt: 11, color: "#333333" } } } };
    expect(chalkLeeStyleTableInBlock(table, { fontSizePt: 9 }).paragraphs.body.look).toEqual({ fontSizePt: 9, color: "#333333" });
  });

  it("follow 正文 again once the last setting is taken off", () => {
    const set = chalkLeeBlockTextWith(undefined, { fontSizePt: 9, color: "#c00000" });
    expect(set).toEqual({ fontSizePt: 9, color: "#c00000" });
    expect(chalkLeeBlockTextWith(chalkLeeBlockTextWith(set, { color: null }), { fontSizePt: null })).toBeUndefined();
  });
});
