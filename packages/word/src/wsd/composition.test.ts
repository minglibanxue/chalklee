import { DOMParser } from "linkedom";
import { describe, expect, it } from "vitest";
import { composeMath, indexWidth, usesCjkCells } from "./composition";
import { keepMathPunctuation, keepOperands } from "./mathFlow";

const text = (text: string) => ({ kind: "text" as const, text, style: {} });

describe("EE inline math composition", () => {
  const type = { punctuation: "mixed", minimumWidth: .7, script: .6, nestedScript: .75 } as const;

  it("does not leave a wrap opportunity before a closing quotation mark in a new style", () => {
    const parts = composeMath([text("读完。"), text("”"), text("下一段。乙")], [], type);
    const stop = parts.get(0)!.at(-1)!;
    expect(stop.punctuation).toBe(type.minimumWidth);
    expect(stop.softHang).toBeUndefined();
    expect(parts.get(2)!.find(piece => piece.text === "。")?.softHang).toBe(.5);
  });

  it("counts the Latin face only when ordinary letters remain outside fixed-cell runs", () => {
    const roman = { ...type, variableFace: "Times New Roman" } as const;
    const run = { inline: 0, start: 1, end: 2, face: "fzletter" } as const;
    const fixed = (value: string) => usesCjkCells([text(value)], [run], false, roman);
    expect(fixed("甲A，乙")).toBe(true);
    expect(fixed("甲AB，乙")).toBe(false);
    expect(fixed("BA，乙")).toBe(false);
    expect(usesCjkCells([text("甲A和B")], [run, { ...run, start: 3, end: 4 }], false, roman)).toBe(true);
    expect(usesCjkCells([text("甲A")], [run], false, type)).toBe(false);
    expect(usesCjkCells([text("甲A"), text("tail")], [run], false, roman)).toBe(false);
  });

  it("keeps a closing mark with the equation without swallowing prose or changing copied text", () => {
    const flow = new DOMParser().parseFromString(
      '<p><span lang="zxx"><math>x</math></span><span>），甲</span><span lang="zxx"><math>y</math></span><span><i>。</i>乙</span></p>',
      "text/html").querySelector("p")!;
    keepMathPunctuation(flow);
    expect([...flow.children].map(node => node.textContent)).toEqual(["x），", "甲", "y。", "乙"]);
    expect(flow.textContent).toBe("x），甲y。乙");
    expect(flow.querySelector("i")?.textContent).toBe("。");
  });

  it("uses document punctuation settings in prose and hangs only the terminal mark", () => {
    const input = [text("甲，乙。丙？！")];
    const marks = (punctuation: "full" | "mixed" | "compact" | "center") =>
      composeMath(input, [], { ...type, punctuation }).get(0)!.filter(p => !/[甲乙丙]/.test(p.text));
    expect(marks("mixed").map(p => [p.text, p.punctuation, p.hanging])).toEqual([
      ["，", .7, undefined], ["。", undefined, undefined], ["？", .7, undefined], ["！", undefined, .5]
    ]);
    expect(marks("compact").map(p => p.punctuation)).toEqual([.7, .7, .7, .7]);
    expect(marks("full").every(p => p.punctuation === undefined)).toBe(true);
    expect(marks("center").every(p => p.punctuation === 1)).toBe(true);
    expect(input[0].text).toBe("甲，乙。丙？！");
  });

  it("reserves overhanging italic ink before a compact mark without doubling the normal word gap", () => {
    const trailing = (textAfter: string, italic: boolean) => {
      const inline = { ...text("EF"), style: { italic } };
      const row = composeMath([inline, text(textAfter)],
        [{ inline: 0, start: 0, end: 2, face: "FS Math Type" }], type);
      return (row.get(0)![0].after ?? 0) + (row.get(1)![0].before ?? 0);
    };
    expect(trailing("，", true)).toBeGreaterThan(.05);
    expect(trailing("，", false)).toBe(0);
    expect(trailing("是", true)).toBeCloseTo(.18);
  });

  it("keeps a coefficient with its radical and permits the next term to wrap after the comma", () => {
    const body = '<p><span>若<span data-ee-operand>2</span></span><span lang="zxx"><math>√x</math></span>' +
      '<span><span>，</span><span data-ee-operand>f</span></span>' +
      '<span lang="zxx"><math>(a)</math></span><span>成立</span></p>';
    const flow: HTMLElement = new DOMParser().parseFromString('<div>' + body + '</div>', "text/html").querySelector("div")!;
    const original = flow.textContent;
    keepMathPunctuation(flow);
    keepOperands(flow);
    expect(flow.textContent).toBe(original);
    expect(Array.from(flow.querySelectorAll("p > span"), s => s.textContent)).toEqual(["若", "2√x，", "f(a)", "成立"]);
  });

  it("keeps the choice field and label intact while compressing the following prose", () => {
    const pieces = composeMath([text("（　　），甲"), text("A．乙")], [], type, { role: 8, blankLines: 0,
      choices: { fields: [{ inline: 0, width: 2 }], open: "(", close: ")", prefix: "", suffix: ".", columns: 4, gap: 10, right: 10 } });
    expect(pieces.get(0)?.map(p => p.text)).toEqual(["（　　）", "，", "甲"]);
    expect(pieces.get(0)?.[1].punctuation).toBe(.7);
    expect(pieces.get(1)?.map(p => p.text)).toEqual(["A．乙"]);
  });

  it("applies the CJK digit and Latin spacing settings independently, including across runs", () => {
    const content = [text("  第2关"), text("AB类")];
    const compose = (spacing: number) => Array.from(composeMath(content, [], type, { spacing, blankLines: 0, role: 8 }).values()).flat();
    expect(compose(0x20).filter(p => p.after).map(p => p.text)).toEqual(["第", "2"]);
    expect(compose(0x40).filter(p => p.after).map(p => p.text)).toEqual(["关", "AB"]);
    expect(compose(0x80).map(p => p.text).join("")).toBe("  第2关AB类");
    expect(compose(0x80).some(p => p.after)).toBe(false);
    expect(compose(0)[0].width).toBe(1);
  });

  it("keeps a two-character comparison together with spacing on the outside", () => {
    const run = { inline: 0, start: 0, end: 4, face: "PM Extra" as const };
    for (const op of [">", "<"]) {
      const pieces = composeMath([text("x" + op + "=y")], [run], type).get(0)!;
      expect(pieces.map(p => p.after)).toEqual([.18, undefined, .18, undefined]);
      expect(pieces.map(p => p.text).join("")).toBe("x" + op + "=y");
    }
  });

  it("separates math from Han text even when operators inside it are compact", () => {
    const print = { blankLines: 0, role: 1, spacing: 2, font: { font: "仿宋_GB2312" } };
    const pieces = composeMath([text("求"), text("2+3"), text("的和")],
      [{ inline: 1, start: 0, end: 3, face: "FS Math Type" }], type, print);
    expect(pieces.get(0)?.[0].after).toBe(.18);
    expect(pieces.get(1)?.every(piece => !piece.before && !piece.after)).toBe(true);
    expect(pieces.get(2)?.[0].before).toBe(.18);
    const prose = composeMath([text("第12章")], [], type, print).get(0)!;
    expect(prose[1].width).toBe(1);
    expect(prose.every(piece => !piece.before && !piece.after)).toBe(true);
  });

  it("uses a mathematical face's advances and respects paragraph spacing controls", () => {
    const inlines = [{ ...text("ABC,D"), style: { italic: true } }];
    const runs = [{ inline: 0, start: 0, end: 5, face: "fzletter" as const }];
    const parts = composeMath(inlines, runs, type).get(0)!;
    expect(parts[0].width).toBeGreaterThan(2);
    expect(parts.map(p => p.before)).toEqual([undefined, .18, .18]);
    const compact = composeMath(inlines, runs, type, { blankLines: 0, role: 8, spacing: 0 }).get(0)!;
    expect(compact.every(p => !p.before)).toBe(true);
    const style = { ...type, variableFace: "FS Math Type", numberFace: "FS Math Type" } as const;
    const single = indexWidth("A", "1", style)!;
    expect(indexWidth("A", "11", style)! - single).toBeCloseTo(.46 * type.script);
    expect(indexWidth("A", "n+1", style)).toBeUndefined();
    expect(indexWidth("A", "1", type)).toBeUndefined();
  });

  it("spaces binary operators across styles, leaving signs and prose intact", () => {
    const inlines = [text("甲-乙，若"), text("x"), text("=-1+2时")];
    const before = JSON.stringify(inlines);
    const parts = composeMath(inlines, [{ inline: 1, start: 0, end: 1 }, { inline: 2, start: 0, end: 5 }]);
    expect(parts.get(0)?.[0]).toMatchObject({ text: "甲-乙", math: false });
    expect(parts.get(0)?.at(-1)?.after).toBeCloseTo(.18);
    expect(parts.get(1)?.[0].before).toBeUndefined();
    const expression = parts.get(2)!;
    expect(expression.map(p => p.text)).toEqual(["=", "-", "1", "+", "2", "时"]);
    expect(expression.map(p => p.before)).toEqual([.18, undefined, undefined, .18, .18, .18]);
    expect(JSON.stringify(inlines)).toBe(before);
  });

  it("keeps a signed angle together without changing ordinary subtraction or relations", () => {
    const input = text("1°-2°+3°=4-5");
    const pieces = composeMath([input], [{ inline: 0, start: 0, end: input.text.length }], type).get(0)!;
    const gap = (n: string) => pieces.find(p => p.text === n)?.before;
    expect([gap("-"), gap("2"), gap("+"), gap("3"), gap("4"), gap("5")]).toEqual([.18, undefined, .18, undefined, .18, .18]);
  });

  it("spaces separators in a formula while keeping prose and unary signs flush", () => {
    const input = text("甲:3,−1,2");
    const pieces = composeMath([input], [{ inline: 0, start: 1, end: input.text.length }], type).get(0)!;
    expect(pieces.map(piece => piece.before)).toEqual([undefined, undefined, .18, .18, undefined, undefined, .18, .18]);
  });

  it("keeps a series ellipsis flush with its signs and spaces enclosed numbers like text", () => {
    const input = text("①+②得1+⋯+9");
    const pieces = composeMath([input], [
      { inline: 0, start: 1, end: 2 }, { inline: 0, start: 4, end: input.text.length }
    ], type).get(0)!;
    expect(pieces.map(p => p.text).join("")).toBe(input.text);
    expect(pieces[0].after).toBe(.18);
    expect(pieces.find(p => p.text.startsWith("②"))?.before).toBe(.18);
    expect(pieces.slice(-3).every(p => !p.before)).toBe(true);
  });

  it("keeps a unary minus with its operand after a conditional bar and counts operator space on the same row", () => {
    const input = text("x∣-2+3");
    const pieces = composeMath([input], [{ inline: 0, start: 0, end: input.text.length, face: "Times New Roman" }], type).get(0)!;
    expect(pieces.map(p => p.text)).toEqual(["x", "∣", "-", "2", "+", "3"]);
    expect(pieces.filter(p => p.unary).map(p => p.text)).toEqual(["-"]);
    expect(pieces.filter(p => p.after).map(p => p.text)).toEqual(["x", "2", "+"]);
    expect(pieces[3].before).toBeUndefined();
  });

  it("uses the math advances for a numbered prefix and a ratio without changing source text", () => {
    const input = text("2. 两数之比∶");
    const pieces = composeMath([input], [
      { inline: 0, start: 0, end: 1, face: "FS Math Type" },
      { inline: 0, start: input.text.length - 1, end: input.text.length, face: "PM Extra" }
    ], type).get(0)!;
    expect(pieces.map(p => p.text).join("")).toBe(input.text);
    expect(pieces[1].width).toBeCloseTo(.71);
    expect(pieces.at(-2)?.after).toBeUndefined();
    expect(pieces.at(-1)?.width).toBeCloseTo(.4);
  });

  it("measures spaces in a symbol run independently of adjacent digits and prose", () => {
    const row = text("第12  题");
    const parts = composeMath([row], [{ inline: 0, start: 1, end: 5, face: "FS Math Type" }], type).get(0)!;
    expect(parts.map(v => v.text)).toEqual(["第", "12", "  ", "题"]);
    expect(parts[1].width).toBeCloseTo(.96);
    expect(parts[2].width).toBeCloseTo(.77);
    expect(parts[3].before).toBeUndefined();
  });

  it("separates an operator comma from a comma set in the numeric face", () => {
    const pair = (face: "PM Extra" | "FS Math Type") => composeMath([text("2,")], [
      { inline: 0, start: 0, end: 1, face: "Times New Roman" }, { inline: 0, start: 1, end: 2, face }
    ], type).get(0)![1];
    expect(pair("PM Extra").before).toBeCloseTo(.18);
    expect(pair("FS Math Type").before).toBeUndefined();
    expect(pair("FS Math Type").width).toBeCloseTo(.323);
  });

  it("uses a math gap between a number and a unit across font changes", () => {
    const parts = composeMath([text("180 km")], [
      { inline: 0, start: 0, end: 3, face: "Times New Roman" },
      { inline: 0, start: 3, end: 4, face: "FS Math Type" },
      { inline: 0, start: 4, end: 6, face: "Times New Roman" }
    ], type).get(0)!;
    expect(parts.map(p => p.text)).toEqual(["180", " ", "km"]);
    expect(parts[1].width).toBeCloseTo(.18);
  });

  it("keeps padding after a list number distinct from spacing around an equation answer", () => {
    const answer = { kind: "math", mathml: "<math><mn>2</mn></math>", latex: "2", printBlank: { width: 4 } } as const;
    const prose = composeMath([text("共有"), answer, text("种")], [], type);
    expect(prose.get(0)!.at(-1)!.after).toBeUndefined();
    expect(prose.get(2)![0].before).toBeUndefined();
    const numbered = composeMath([text("①"), answer, text("；")], [], type);
    expect(numbered.get(0)![0].after).toBeUndefined();
    const equation = composeMath([text("m="), answer, text("时")],
      [{ inline: 0, start: 0, end: 2, face: "PM Extra" }], type);
    expect(equation.get(0)!.at(-1)!.after).toBeCloseTo(.18);
    expect(equation.get(2)![0].before).toBeCloseTo(.18);
  });

  it("keeps inner parentheses tight and preserves option labels", () => {
    const value = "A．若(中文)成立";
    const parts = composeMath([text(value)], [{ inline: 0, start: 3, end: 4 }, { inline: 0, start: 6, end: 7 }]).get(0)!;
    expect(parts.map(p => p.text)).toEqual(["A．若", "(", "中文", ")", "成立"]);
    expect(parts[0].after).toBeCloseTo(.18);
    expect(parts.map(p => p.before)).toEqual([undefined, undefined, undefined, undefined, .18]);
  });

  it("reserves full-width Greek in the CJK fallback and leaves the original variable face unchanged", () => {
    const inline = text("Aα∾B");
    const runs = [{ inline: 0, start: 0, end: 4, face: "fzletter" as const }];
    const fallback = composeMath([inline], runs, { ...type, variableFace: "Times New Roman" }).get(0)!;
    expect(fallback.map(p => p.width)).toEqual([1.5, .8, .5]);
    expect(composeMath([inline], runs, { ...type, variableFace: "fzletter" }).get(0)![0].width).toBeLessThan(1.5);
    expect(fallback.map(p => p.text).join("")).toBe(inline.text);
  });

  it("fits a numeric subscript underneath the sloping edge of a capital", () => {
    const style = { ...type, variableFace: "FS Math Type", numberFace: "Times New Roman" } as const;
    expect(indexWidth("Y", "2", style, "FS Math Type")).toBeCloseTo(.8 * .75 + .5 * style.script);
    expect(indexWidth("Y", "12", style, "FS Math Type")).toBeCloseTo(.8 * .75 + style.script);
    expect(indexWidth("Y", "x", style, "FS Math Type")).toBeUndefined();
  });

  it("deducts the trailing part of compact punctuation only when it ends a line", () => {
    const input = [text("条件：已知，求解。")];
    const marks = composeMath(input, [], { ...type, punctuation: "compact" }).get(0)!;
    expect(marks.find(p => p.text === "：")?.softHang).toBe(.5);
    expect(marks.at(-1)?.hanging).toBe(.5);
    expect(composeMath(input, [], type).get(0)!.find(p => p.text === "：")?.softHang).toBeUndefined();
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
