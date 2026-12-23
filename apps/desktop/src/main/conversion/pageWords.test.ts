import { expect, it } from "vitest";
import { differentCharacters, missingQuestions, writtenLines } from "./pageWords";

const page = ["## 第1关 练速度", "2. 在 □ 中填上合适的数,并答一答。", "{fig_3}", "(1)图形(④ ⑤ ⑥)最小。", "(2)比图形④大的有(1 2 3)块。"];

it("finds one character written otherwise than it was read, at the end of a line too", () => {
  const written = [{ heading: "第1关　练速度" }, { question: { number: "2", stem: ["在 □ 中填上合适的数，并答一问。\n{fig_3}"], parts: [{ number: "(1)", stem: ["图形（④　⑤　⑥）最小。"] }, { number: "(2)", stem: ["比图形④大的有（1　2　8）块。"] }] } }];
  expect(differentCharacters(page, writtenLines(written))).toEqual([{ read: "并答一答", written: "并答一问" }, { read: "有123块", written: "有128块" }].map(item => expect.objectContaining({ written: expect.stringContaining(item.written) })));
});

it("says nothing of words in another order, other marks, lines left out and what the page has twice", () => {
  expect(differentCharacters(page, ["比图形④大的有（1　2　3）块。", "在□中填上合适的数，并答一答。", "图形（④⑤⑥）最小。"])).toEqual([]);
  expect(differentCharacters(["第1关 练速度", "第2关 练速度"], ["第1关 练速度", "第2关 练速度"])).toEqual([]);
  expect(differentCharacters(["A", "3 只"], ["B", "4 只"])).toEqual([]);
});

it("finds a numbered line that was not written, and no slogan, row of figures or line written another way", () => {
  const read = ["1. 认一认, 数一数, 填一填。", "大家都会做，我做得快", "(4) 0 1 2 3 4 5 6 7 8 9 10", "7. 小蚂蚁只有按 $0 \\rightarrow 1 \\rightarrow 2$ 的顺序走才能回到家。", ...page];
  const written = ["小蚂蚁只有按 0→1→2 的顺序走才能回到家。", "在□中填上合适的数，并答一答。", "图形（④⑤⑥）最小。", "比图形④大的有（1　2　3）块。"];
  expect(missingQuestions(read, written)).toEqual(["1. 认一认, 数一数, 填一填。"]);
});
