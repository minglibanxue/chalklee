import { describe, expect, it } from "vitest";
import { chalkLeeBlankAnswers, chalkLeeBlankOwnAnswer, chalkLeeBlanksWithOwnAnswers, chalkLeeBracketAnswer, chalkLeeWriteBlankAnswer } from "./answersInStem";
import { chalkLeeAnswerBracketFilled } from "./answerBracket";

type Inline = { type: string; text?: string; attrs?: { latex: string } };
const answer = (...lines: Array<string | Inline[]>) => ({ type: "questionAnswer", content: lines.map(line => ({
  type: "paragraph", content: typeof line === "string" ? [{ type: "text", text: line }] : line
})) });
const words = (parts: ReturnType<typeof chalkLeeBlankAnswers>) => parts?.map(part => part.map(node => node.type === "text" ? node.text : `[${node.attrs?.latex}]`).join(""));

describe("a fill-in line's own answer", () => {
  it("keeps plain backslashes and quoted dollars distinct from formula delimiters", () => {
    const path = "\\\\server\\share\\";
    expect(chalkLeeBlankOwnAnswer(path)).toEqual([{ type: "text", text: path }]);
    expect(chalkLeeWriteBlankAnswer([path])).toBe(path);
    const latex = "\\text{\\$5}";
    expect(chalkLeeBlankOwnAnswer(chalkLeeWriteBlankAnswer([path, { latex }, "$10、$20"]))).toEqual([
      { type: "text", text: path }, { type: "mathInline", attrs: { latex } }, { type: "text", text: "$10、$20" }
    ]);
    expect(chalkLeeWriteBlankAnswer([{ latex: "a$b" }])).toBeNull();
  });

  it("reads its words and formulas, and finds only the lines outside the questions", () => {
    expect(chalkLeeBlankOwnAnswer("x 的范围是 $x>0$ 时")).toEqual([
      { type: "text", text: "x 的范围是 " }, { type: "mathInline", attrs: { latex: "x>0" } }, { type: "text", text: " 时" }
    ]);
    expect(chalkLeeBlankOwnAnswer("  ")).toBeNull();
    const line = (answer: string) => ({ type: "blank", attrs: { id: answer, answer } });
    const found: string[] = [];
    chalkLeeBlanksWithOwnAnswers({ type: "doc", content: [
      { type: "paragraph", content: [line("定义域")] },
      { type: "box", content: [{ type: "paragraph", content: [line("值域")] }] },
      { type: "question", content: [{ type: "questionStem", content: [{ type: "paragraph", content: [line("题里的")] }] }] }
    ] }, blank => found.push(String(blank.attrs?.id)));
    expect(found).toEqual(["定义域", "值域"]);
  });
});

describe("answers printed in the question", () => {
  it("puts letters, and √ or × for a 判断题, in the bracket, nothing else", () => {
    expect(chalkLeeBracketAnswer(answer("B"))).toBe("B");
    expect(chalkLeeBracketAnswer(answer(" A、C "))).toBe("AC");
    expect(chalkLeeBracketAnswer(answer("正确"))).toBe("√");
    expect(chalkLeeBracketAnswer(answer("错"))).toBe("×");
    expect(chalkLeeBracketAnswer(answer("B，因为它是无理数"))).toBeNull();
    expect(chalkLeeBracketAnswer(answer("B", "因为它是无理数"))).toBeNull();
    expect(chalkLeeBracketAnswer(answer([{ type: "mathInline", attrs: { latex: "B" } }]))).toBeNull();
  });

  it("parts a fill-in answer as the stem has lines, by its numbers, semicolons or wide spaces, or a line for each", () => {
    const formula = { type: "mathInline", attrs: { latex: "a(a+3)" } };
    expect(words(chalkLeeBlankAnswers(answer([formula]), 1))).toEqual(["[a(a+3)]"]);
    expect(words(chalkLeeBlankAnswers(answer("(1) 3\u3000(2) 5"), 2))).toEqual(["3", "5"]);
    expect(words(chalkLeeBlankAnswers(answer("①北京；②上海"), 2))).toEqual(["北京", "上海"]);
    expect(words(chalkLeeBlankAnswers(answer([{ type: "text", text: "x=" }, { type: "mathInline", attrs: { latex: "2" } }, { type: "text", text: "；y=3" }]), 2))).toEqual(["x=[2]", "y=3"]);
    expect(words(chalkLeeBlankAnswers(answer("3", "5"), 2))).toEqual(["3", "5"]);
    // A formula is as long as it prints, not as it is typed.
    const vector = (name: string) => ({ type: "mathInline", attrs: { latex: `\\overrightarrow{${name}}` } }), sides = ["BC", "CD", "DA", "BE"].flatMap((name, index) => [...index ? [{ type: "text", text: "，" }] : [], vector(name)]);
    expect(chalkLeeBlankAnswers(answer(sides, "相等"), 2)).toHaveLength(2);
    // When the parts and the lines do not agree, or a part is too long for a line, the answer stays under the question.
    expect(chalkLeeBlankAnswers(answer("3；5；7"), 2)).toBeNull();
    expect(chalkLeeBlankAnswers(answer("因为两条直线被第三条直线所截，同位角相等，所以两直线平行"), 1)).toBeNull();
    expect(chalkLeeBlankAnswers(answer([{ type: "text", text: "如图" }, { type: "imageInline" }]), 1)).toBeNull();
  });

  it("keeps numbers inside answers and strips only a sequence of leading labels", () => {
    expect(words(chalkLeeBlankAnswers(answer("图（1）", "图（2）"), 2))).toEqual(["图（1）", "图（2）"]);
    expect(words(chalkLeeBlankAnswers(answer("f(1)", "f(2)"), 2))).toEqual(["f(1)", "f(2)"]);
    expect(words(chalkLeeBlankAnswers(answer("图（1）；图（2）"), 2))).toEqual(["图（1）", "图（2）"]);
    expect(words(chalkLeeBlankAnswers(answer("(1) f(1)", "(2) g(2)"), 2))).toEqual(["f(1)", "g(2)"]);
    expect(words(chalkLeeBlankAnswers(answer("（1）", "（2）"), 2))).toEqual(["（1）", "（2）"]);
    expect(words(chalkLeeBlankAnswers(answer("①甲", "②乙"), 2))).toEqual(["甲", "乙"]);
    expect(words(chalkLeeBlankAnswers(answer([{ type: "text", text: "(1)" }, { type: "mathInline", attrs: { latex: "f(1)" } }], "(2) 图（2）"), 2))).toEqual(["[f(1)]", "图（2）"]);
    expect(chalkLeeBlankAnswers(answer("f(1)g(2)"), 2)).toBeNull();
  });

  it("writes the letters between the bracket's spaces, the rest of the words as they were", () => {
    const stem = [{ type: "paragraph", content: [{ type: "text", text: "下列各数中为无理数的是（\u3000\u3000）", marks: [{ type: "bold" }] }, { type: "text", text: "．" }] }];
    const filled = chalkLeeAnswerBracketFilled(stem, "B", [{ type: "textStyle", attrs: { color: "#E5484D" } }])!;
    expect(filled[0].content!.map(node => node.text)).toEqual(["下列各数中为无理数的是", "（\u2002", "B", "\u2002）", "．"]);
    expect(filled[0].content![2].marks).toEqual([{ type: "bold" }, { type: "textStyle", attrs: { color: "#E5484D" } }]);
    expect(stem[0].content[0].text).toBe("下列各数中为无理数的是（\u3000\u3000）");
    expect(chalkLeeAnswerBracketFilled([{ type: "paragraph", content: [{ type: "text", text: "选出（\u3000）和（\u3000）" }] }], "B", [])).toBeNull();
  });
});
