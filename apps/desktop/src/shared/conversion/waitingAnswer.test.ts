import { describe, expect, it } from "vitest";
import { waitingAnswerPath, waitingAnswerTitle } from "./waitingAnswer";

describe("待关联答案的标题", () => {
  it("题号按原样写出来，读回来还是同一道题", () => {
    const titles = [["3"], ["例3"], ["【例3】"], ["3", "2"], ["例3", "2"], ["33–36", "①"]].map(path => [path, waitingAnswerTitle(path)] as const);
    expect(titles.map(([, title]) => title)).toEqual(["第 3 题答案（待关联）", "例3 答案（待关联）", "【例3】答案（待关联）", "第 3 题第 2 小题答案（待关联）", "例3 第 2 小题答案（待关联）", "第 33–36 题第 ① 小题答案（待关联）"]);
    for (const [path, title] of titles) expect(waitingAnswerPath(title)).toEqual(path);
  });

  it("以前转换的文档里的写法照样认", () => {
    expect(waitingAnswerPath("第 例3 题答案（待关联）")).toEqual(["例3"]);
    expect(waitingAnswerPath("第 3 · 2 题答案（待关联）")).toEqual(["3", "2"]);
    expect(waitingAnswerPath("第 3 题答案")).toBeNull();
    expect(waitingAnswerPath("答案（待关联）")).toBeNull();
  });
});
