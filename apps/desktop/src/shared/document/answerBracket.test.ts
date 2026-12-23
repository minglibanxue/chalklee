import { describe, expect, it } from "vitest";
import { chalkLeeAnswerBracketOf, chalkLeeAnswerBracketPrinted, chalkLeeAnswerBracketRoomed, chalkLeeAnswerBracketText, chalkLeeAnsweredInBracket } from "./answerBracket";

const ask = (text: string, more: { blank?: boolean; fixed?: boolean } = {}) => ({ lines: text.split("¶"), blank: false, fixed: false, ...more });
const spot = (text: string, place: "right" | "beforeNumber", more = {}) => {
  const found = chalkLeeAnswerBracketOf(ask(text, more), place);
  return found?.moves ? (found.spot ? text.split("¶")[found.spot.line].slice(found.spot.gap, found.spot.to) : "added") : null;
};

describe("where a choice question's bracket is printed", () => {
  it("moves the bracket that ends the question, with the spaces typed before it", () => {
    for (const text of ["下列正确的是（　　）", "下列正确的是(    )。", "下列正确的是（）？ ", "如图¶则面积为（　　）"]) {
      expect(spot(text, "right"), text).toMatch(/^[（(].*[)）]$/);
      expect(spot(text, "beforeNumber"), text).toMatch(/^[（(].*[)）]$/);
    }
    expect(spot("下列正确的是　　　（　　）", "right")).toBe("　　　（　　）");
    expect(spot("下列正确的是（ B ）", "beforeNumber")).toBe("（ B ）");
    expect(spot("Which is right? ( √ )", "right")).toBe(" ( √ )");
  });

  it("leaves a bracket inside a sentence, several of them and one in a formula where they are", () => {
    for (const place of ["right", "beforeNumber"] as const) {
      expect(spot("与（　　）最接近的是哪个数", place)).toBeNull();
      expect(spot("甲是（　　），乙是（　　）", place)).toBeNull();
      expect(spot("则M∩N=(\\quad)", place)).toBeNull();
      expect(spot("则面积为", place, { fixed: true })).toBeNull();
    }
  });

  it("goes before the number from above a list of statements, and stays there for the right end", () => {
    const text = "下列说法正确的是（　　）①两点确定一条直线②对顶角相等";
    expect(spot(text, "beforeNumber")).toBe("（　　）");
    expect(spot(text, "right")).toBeNull();
  });

  it("adds one before the number only, and not where a Chinese question ends in a line for the answer", () => {
    expect(spot("下列正确的是", "beforeNumber")).toBe("added");
    expect(spot("", "beforeNumber")).toBe("added");
    expect(spot("下列正确的是", "right")).toBeNull();
    expect(spot("这个数是\uFFFC", "beforeNumber", { blank: true })).toBeNull();
    expect(spot("— Where is Tom?\n— He \uFFFC to the library.", "beforeNumber", { blank: true })).toBe("added");
  });

  it("does not take a note in brackets for an answer", () => {
    expect(spot("如图，线段（A）与（B）相等，则", "right")).toBeNull();
    expect(spot("如图，线段（A）与（B）相等，则", "beforeNumber")).toBe("added");
  });

  it("is for questions with choices and 判断题", () => {
    expect(chalkLeeAnsweredInBracket(true, "阅读理解")).toBe(true);
    expect(chalkLeeAnsweredInBracket(false, "判断题")).toBe(true);
    expect(chalkLeeAnsweredInBracket(false, "填空题")).toBe(false);
    expect(chalkLeeAnsweredInBracket(false, null)).toBe(false);
  });

  it("takes the bracket out of a saved stem, across differently formatted text and beside formulas", () => {
    const stem = { content: [
      { type: "paragraph", content: [{ type: "text", text: "若" }, { type: "mathInline", attrs: { latex: "a>b" } }, { type: "text", text: "，则 （" }, { type: "text", text: "　　", marks: [{ type: "underline" }] }, { type: "text", text: "）。" }] }
    ] };
    const before = structuredClone(stem);
    const taken = chalkLeeAnswerBracketPrinted(stem, "right")!;
    expect(taken.moved).toEqual({ text: "（　　）", block: 0 });
    expect(taken.content[0].content).toEqual([{ type: "text", text: "若" }, { type: "mathInline", attrs: { latex: "a>b" } }, { type: "text", text: "，则" }, { type: "text", text: "。" }]);
    expect(stem).toEqual(before);
    expect(chalkLeeAnswerBracketPrinted({ content: [{ type: "paragraph" }] }, "beforeNumber")!.moved).toEqual({ text: "（　　）", block: -1 });
  });

  it("is as wide as the spaces written in it, or as the paper has them all", () => {
    const stem = (text: string) => ({ content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
    const printed = (text: string, place: "stem" | "right" | "beforeNumber", width?: number) => {
      const result = chalkLeeAnswerBracketPrinted(stem(text), place, width);
      return result && [result.content[0].content?.[0]?.text, result.moved?.text];
    };
    expect(printed("正确的是（ ）。", "stem")).toBeNull();
    expect(printed("正确的是（ ）。", "right")).toEqual(["正确的是。", "（ ）"]);
    expect(printed("正确的是（ ）。", "right", 3)).toEqual(["正确的是。", "（　　　）"]);
    expect(printed("正确的是（ ）。", "beforeNumber", 1.5)).toEqual(["正确的是。", "（　\u2002）"]);
    // One that stays in its sentence is made as wide as the others.
    for (const place of ["stem", "right", "beforeNumber"] as const) expect(printed("与()相等的是", place, 2)).toEqual(["与（　　）相等的是", undefined]);
    expect(printed("甲是（），乙是（）", "stem", 2)).toBeNull();
    expect(printed("正确的是", "stem", 2)).toBeNull();
    expect(chalkLeeAnswerBracketText("B", 3)).toBe("（　B　）");
  });
});

describe("the room in a bracket to answer in", () => {
  const line = (...content: unknown[]) => ({ type: "paragraph", content });
  const text = (value: string) => ({ type: "text", text: value });
  const roomed = (...lines: ReturnType<typeof line>[]) => chalkLeeAnswerBracketRoomed(lines)?.map(block => block.content?.map(node => node.text ?? node.type).join("")) ?? null;

  it("is what a teacher types where the words leave it less than a character", () => {
    expect(roomed(line(text("不适合储藏此种元宵的是（）")))).toEqual(["不适合储藏此种元宵的是（\u3000\u3000）"]);
    expect(roomed(line(text("Which one is right? ( )")))).toEqual(["Which one is right? (\u3000\u3000)"]);
    expect(roomed(line(text("的余弦值为 "), { type: "mathInline", attrs: { latex: "x" } }, text("（ ）。")))).toEqual(["的余弦值为 mathInline（\u3000\u3000）。"]);
  });

  it("leaves a bracket with room, one answered, several and one in a formula as they are", () => {
    expect(roomed(line(text("正确的是（　）")))).toBeNull();
    expect(roomed(line(text("正确的是（ B ）")))).toBeNull();
    expect(roomed(line(text("甲是（），乙是（）")))).toBeNull();
    expect(roomed(line(text("正确的是（）")), line({ type: "mathInline", attrs: { latex: "M\\cap N=(\\quad)" } }))).toBeNull();
    expect(roomed(line(text("计算")))).toBeNull();
  });
});
