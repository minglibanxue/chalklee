import { describe, expect, it } from "vitest";
import { composeMath } from "./composition";

const text = (text: string) => ({ kind: "text" as const, text, style: {} });

describe("EE inline math composition", () => {
  it("spaces binary operators across styles, leaving signs and prose intact", () => {
    const inlines = [text("甲-乙，若"), text("x"), text("=-1+2时")];
    const before = JSON.stringify(inlines);
    const parts = composeMath(inlines, [{ inline: 1, start: 0, end: 1 }, { inline: 2, start: 0, end: 5 }]);
    expect(parts.get(0)?.[0]).toMatchObject({ text: "甲-乙", math: false });
    expect(parts.get(1)?.[0].before).toBeCloseTo(.18);
    const expression = parts.get(2)!;
    expect(expression.map(p => p.text)).toEqual(["=", "-", "1", "+", "2", "时"]);
    expect(expression.map(p => p.before)).toEqual([.18, .18, undefined, .18, .18, .18]);
    expect(JSON.stringify(inlines)).toBe(before);
  });

  it("keeps inner parentheses tight and preserves option labels", () => {
    const value = "A．若(中文)成立";
    const parts = composeMath([text(value)], [{ inline: 0, start: 3, end: 4 }, { inline: 0, start: 6, end: 7 }]).get(0)!;
    expect(parts.map(p => p.text)).toEqual(["A．若", "(", "中文", ")", "成立"]);
    expect(parts.map(p => p.before)).toEqual([undefined, .18, undefined, undefined, .18]);
  });

  it("keeps tab stops separate from adjacent mathematical text", () => {
    const parts = composeMath([text("甲\tx=1\t乙")], [{ inline: 0, start: 2, end: 5 }]).get(0)!;
    expect(parts.map(p => p.text)).toEqual(["甲", "\t", "x", "=", "1", "\t", "乙"]);
    expect(parts[2].before).toBeUndefined();
  });

  it("continues after the base has moved into a superscript and keeps real underscores distinct", () => {
    const input = [{ kind: "math" as const, mathml: "<math><msup><mi>x</mi><mn>2</mn></msup></math>" },
      text("=2"), text("________，________")] as const;
    const parts = composeMath([...input], [{ inline: 0, start: 0, end: 1 }, { inline: 1, start: 0, end: 2 },
      { inline: 2, start: 0, end: 8, blank: { color: "#228844" } }]);
    expect(parts.get(1)?.[0]).toMatchObject({ text: "=", before: .15 });
    expect(parts.get(2)?.map(p => p.blank)).toEqual([{ color: "#228844" }, undefined, undefined]);
    expect(parts.get(2)?.map(p => p.text).join("")).toBe(input[2].text);
  });
});
