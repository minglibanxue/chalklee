import { expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { strayAnswerMarks, wordSourceEntries } from "./wordSource";

const roles = (texts: string[]) => wordSourceEntries(texts.map((text, at): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: `s${at}` }, content: [{ type: "text", text }] })))
  .map(entry => [entry.text, entry.role, entry.questionNumber ?? ""]);

it("starts no answer key at a lone 答案 where the next question brings its own answer, as each before it did", () => {
  const found = roles(["9. 题干九（ ）", "A. 甲", "【答案】A", "【解析】因为甲。", "10. 题干十（ ）", "A. 乙", "【答案】D", "【解析】所以 a_6 = 3.", "答案",
    "11. 函数的最小值为（ ）", "A. 丙", "【答案】D", "【解析】利用导数。", "12. 已知球的半径为 1（ ）", "【答案】C"]);
  expect(found.find(([text]) => text === "11. 函数的最小值为（ ）")).toEqual(["11. 函数的最小值为（ ）", "body", "11"]);
  expect(found.find(([text]) => text === "12. 已知球的半径为 1（ ）")).toEqual(["12. 已知球的半径为 1（ ）", "body", "12"]);
});

it("are told apart, so a PDF's lines can leave them out", () => {
  const blocks = ["10. 题干十（ ）", "【答案】D", "【解析】因为。", "9. 不是这里", "【答案】A", "答案", "11. 函数（ ）", "【答案】D"]
    .map((text, at): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id: `s${at}` }, content: [{ type: "text", text }] }));
  expect([...strayAnswerMarks(blocks)]).toEqual(["s5"]);
});

it("still starts the key that follows the questions", () => {
  const found = roles(["1. 题干一（ ）", "【答案】A", "2. 题干二（ ）", "【答案】B", "3. 题干三（ ）", "参考答案", "1. A", "2. B", "3. C"]);
  expect(found.slice(-3).map(([, role, number]) => [role, number])).toEqual([["answer", "1"], ["answer", "2"], ["answer", "3"]]);
  const plain = roles(["1. 题干一", "2. 题干二", "答案", "1. A", "2. B"]);
  expect(plain.slice(-2).map(([, role]) => role)).toEqual(["answer", "answer"]);
});
