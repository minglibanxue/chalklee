import { describe, expect, it } from "vitest";
import { normalizeSourceFrameHandOff, sourceFrameInstruction } from "./sourceFrameHandOff";

describe("handing places framed to an AI app outside ChalkLee", () => {
  it("tells where each place is, what it replaces and what the teacher wrote", () => {
    const handOff = normalizeSourceFrameHandOff({
      frames: [
        { screenshot: "shot1", replace: [{ id: "q6", label: "第 6 题" }], pages: [2], where: "第 2 页从上往下 30%～52%" },
        { fix: true, replace: [{ id: "p26", label: "第 26 题答案" }], pages: [6] },
        { find: true, replace: [], pages: [3], where: "第 3 页从上往下 10%～20%" },
        { replace: [] }
      ],
      notes: ["选项图漏了", "", "", "ignored"],
      said: "题号照原稿"
    })!;
    expect(handOff.frames).toHaveLength(3);
    const text = sourceFrameInstruction("数学/期中.chalklee", "数学/期中.pdf", handOff);
    expect(text).toContain("对照原稿「./数学/期中.pdf」修改 ChalkLee 当前工作区的「./数学/期中.chalklee」中我框出的 3 处");
    expect(text).toContain("题号照原稿");
    expect(text).toContain("- 第 1 处：原稿第 2 页从上往下 30%～52%，原稿截图已放在文档里（图片 id shot1）：照原稿识别，替换第 6 题（id q6）。我的说明：选项图漏了");
    expect(text).toContain("- 第 2 处：文档上框出的第 26 题答案（id p26），对照原稿第 6 页改正。");
    expect(text).toContain("- 第 3 处：原稿第 3 页从上往下 10%～20%，文档里这一处的位置没有记录");
    expect(text).toContain("改好后删去放进文档的截图");
  });

  it("keeps nothing that names no place", () => {
    expect(normalizeSourceFrameHandOff({ frames: [{ replace: [] }] })).toBeNull();
    expect(normalizeSourceFrameHandOff(null)).toBeNull();
  });
});
