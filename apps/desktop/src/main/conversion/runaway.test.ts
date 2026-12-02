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
});
