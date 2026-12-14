import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import type { ImportUnit } from "../../shared/conversion/types";
import { splitOptionRuns } from "./optionRuns";

const unit = (...texts: string[]): ImportUnit => ({ id: "page_1", label: "第 1 页", page: 1, images: [], nativeReferences: true,
  blocks: texts.map((text, index) => ({ type: "paragraph", attrs: { id: `line_${index + 1}` }, content: [{ type: "text", text }] })) as ChalkLeeBlockNode[] });
const lines = (units: ImportUnit[]) => units[0].blocks.map(block => (block as any).content.map((node: any) => node.text).join(""));

describe("options printed on a question's line", () => {
  it("takes each for an option of its own", () => {
    expect(lines(splitOptionRuns([unit("1. 下列各数中最小的是（　） A. 1 B. 2 C. 3 D. 4")]))).toEqual(["1. 下列各数中最小的是（　）", "A. 1", "B. 2", "C. 3", "D. 4"]);
  });

  it("keeps letters the stem lists inside its parenthesis in the line", () => {
    const text = "16. 进行整理和分析(评分用x表示, 共分为4组: A. 90≤x≤100, B. 80≤x<90, C. 70≤x<80, D. x<70), 下面给出了部分信息:";
    expect(lines(splitOptionRuns([unit(text)]))).toEqual([text]);
  });
});
