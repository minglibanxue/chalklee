import { expect, it } from "vitest";
import { RunawayReplyError, runawayRepeat } from "./runaway";

it("finds a reply that has gone on repeating a few characters", () => {
  expect(runawayRepeat("注：“·”表示与植物甲相同的碱基\n" + "■·".repeat(400))).toBe("■·");
  expect(runawayRepeat("前文" + "0".repeat(900))).toBe("0");
  const error = new RunawayReplyError("■·", "正文" + "■·".repeat(400));
  expect(error.message).toContain("反复输出“■·■·■·■·");
  expect(error.message).toContain("作为题图裁取");
});

it("leaves what pages print over and over: answer lines, rows of a table, a short run of dots", () => {
  expect(runawayRepeat(("_".repeat(40) + "\n").repeat(30))).toBeUndefined();
  expect(runawayRepeat("| 1 | 2 |\n".repeat(100))).toBeUndefined();
  expect(runawayRepeat("引物F" + "…".repeat(300) + "引物R")).toBeUndefined();
  expect(runawayRepeat("■·".repeat(300))).toBeUndefined();
  // Rows of a table with a letter or two, and questions with the same words but their own numbers.
  expect(runawayRepeat("| A | □ | □ |\n".repeat(80))).toBeUndefined();
  expect(runawayRepeat(Array.from({ length: 40 }, (_, index) => `${index + 1}. Read the passage and choose the best answer.\n`).join(""))).toBeUndefined();
});

it("finds a paragraph or a question written over and over", () => {
  const question = "5. Which of the following is true according to the passage?\nA. Tom likes music.\nB. Tom likes art.\n";
  expect(runawayRepeat("1. 正文\n" + question.repeat(3))).toBeUndefined();
  expect(runawayRepeat("1. 正文\n" + question.repeat(9))).toBe(question);
  const paragraph = "在一定条件下，植物细胞通过光合作用把二氧化碳和水转化为有机物，并释放氧气。";
  expect(runawayRepeat("前文\n" + (paragraph + "\n").repeat(30))).toBe(paragraph + "\n");
  const error = new RunawayReplyError(question, "1. 正文\n" + question.repeat(9));
  expect(error.message).toContain("反复写了多遍");
  expect(error.written).toBe("1. 正文\n");
});
