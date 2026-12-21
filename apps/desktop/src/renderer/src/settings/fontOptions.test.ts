import { describe, expect, it } from "vitest";
import { chineseFontOptions, latinFontOptions } from "./fontOptions";

const installed = ["方正舒体", "思源黑体", "PingFang SC", "Microsoft YaHei", "SimSun", "EB Garamond", "Arial", "KaTeX_Main", ".SF NS", "#隐藏字体"];

describe("the default font lists in settings", () => {
  it("lists the faces the app names first, then this computer's faces of the same script", () => {
    const chinese = chineseFontOptions(installed);
    expect(chinese.filter(option => option.group === "常用字体").map(option => option.label)).toEqual(["宋体", "楷体", "仿宋", "黑体", "微软雅黑", "霞鹜文楷", "思源粗黑"]);
    // SimSun and Microsoft YaHei are what 宋体 and 微软雅黑 stand for; a face named in Latin letters keeps its Chinese name.
    expect(chinese.filter(option => option.group === "本机字体").map(option => [option.value, option.label]))
      .toEqual([["方正舒体", "方正舒体"], ["PingFang SC", "苹方"], ["思源黑体", "思源黑体"]]);
    expect(latinFontOptions(installed).filter(option => option.group === "本机字体").map(option => option.value)).toEqual(["EB Garamond"]);
  });

  it("lists each face in its own face", () => {
    expect(chineseFontOptions(installed).find(option => option.value === "kaiti")?.style).toEqual({ fontFamily: "Kaiti SC, KaiTi, STKaiti, serif" });
    // The faces shipped with the app come first in their lists, the same on every computer.
    expect(chineseFontOptions(installed).find(option => option.value === "wenkai")?.style).toEqual({ fontFamily: "LXGW WenKai Lite, Kaiti SC, KaiTi, serif" });
    expect(latinFontOptions(installed).find(option => option.value === "computer-modern")?.style).toEqual({ fontFamily: "KaTeX_Main" });
    expect(latinFontOptions(installed).find(option => option.value === "EB Garamond")?.style).toEqual({ fontFamily: "EB Garamond" });
  });

  it("shows only the named faces until this computer's fonts are read", () => {
    expect(chineseFontOptions([]).map(option => option.group)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it("puts Chinese faces named in Latin letters in the Chinese list", () => {
    const local = ["STZhongsong", "Xingkai SC", "HarmonyOS Sans SC", "FZShuSong-Z01S", "Palatino"];
    expect(chineseFontOptions(local).filter(option => option.group === "本机字体").map(option => option.value)).toEqual(expect.arrayContaining(["STZhongsong", "Xingkai SC", "HarmonyOS Sans SC", "FZShuSong-Z01S"]));
    expect(latinFontOptions(local).filter(option => option.group === "本机字体").map(option => option.value)).toEqual(["Palatino"]);
  });

  it("shows the face chosen before, by its name and in its own face, before this computer's fonts are read", () => {
    expect(chineseFontOptions([], "PingFang SC").at(-1)).toMatchObject({ value: "PingFang SC", label: "苹方", style: { fontFamily: "PingFang SC" } });
    expect(latinFontOptions([], "Source Sans 3").at(-1)).toMatchObject({ value: "Source Sans 3", style: { fontFamily: '"Source Sans 3"' } });
  });
});
