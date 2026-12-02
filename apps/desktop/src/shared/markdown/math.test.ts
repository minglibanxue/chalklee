import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { markdownMath } from "./math";

const md = new MarkdownIt().use(markdownMath);
/** Each block: a formula of its own, or a line of words with the formulas in it. */
const blocks = (text: string) => md.parse(text, {}).flatMap((token): { formula?: string; words?: string }[] => token.type === "math_block" ? [{ formula: token.content }]
  : token.type === "inline" ? [{ words: token.children!.map(child => child.type === "math_inline" ? `<${child.content}>` : child.type === "softbreak" ? "\n" : child.content).join("") }] : []);

describe("a display formula with words on its line", () => {
  it("is part of that line and takes in nothing up to the next formula", () => {
    expect(blocks("$$a < 0$$。受温度影响，\n\n②第二问 $b$ 是______。\n\n$$c = d$$")).toEqual([{ words: "<a < 0>。受温度影响，" }, { words: "②第二问 <b> 是______。" }, { formula: "c = d" }]);
    expect(blocks("\\[a < 0\\]。受温度影响\n\n后文\n\n\\[c\\]")).toEqual([{ words: "<a < 0>。受温度影响" }, { words: "后文" }, { formula: "c" }]);
  });

  it("is part of it too where the formula takes several lines, or another follows it", () => {
    expect(blocks("$$a\n= b$$，所以\n\n后文\n\n$$c$$")).toEqual([{ words: "<a\n= b>，所以" }, { words: "后文" }, { formula: "c" }]);
    expect(blocks("$$a$$ $$b$$")).toEqual([{ words: "<a> <b>" }]);
  });
});

it("still reads a display formula of its own, on one line or several", () => {
  expect(blocks("$$a = b$$")).toEqual([{ formula: "a = b" }]);
  expect(blocks("前文\n$$\n\\begin{cases}a\\\\b\\end{cases}\n$$\n后文")).toEqual([{ words: "前文" }, { formula: "\\begin{cases}a\\\\b\\end{cases}" }, { words: "后文" }]);
  expect(blocks("\\[\na\n\\]")).toEqual([{ formula: "a" }]);
});
