import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode, ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeTitleAcross, chalkLeeTitleRunsIn, chalkLeeWithTitleAcross } from "./titleAcross";
import { applyChalkLeeLayout } from "./layouts";
import { CHALKLEE_BUILTIN_LAYOUTS } from "./builtinLayouts";
import { patchAgentDesign } from "../agent/design";

let next = 0;
const heading = (level: number, text: string) => ({ type: "heading", attrs: { id: `h${next += 1}`, level }, content: [{ type: "text", text }] }) as ChalkLeeBlockNode;
const line = (text: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { id: `p${next += 1}`, ...attrs }, content: [{ type: "text", text }] }) as ChalkLeeBlockNode;
const paper = (page: Partial<ChalkLeeDocument["appearance"]["page"]> = {}) => {
  const document = createEmptyChalkLeeDocument("试卷");
  document.appearance.page = { ...document.appearance.page, ...page };
  return document;
};

describe("大标题横跨各栏", () => {
  it("takes the lines that belong to a title with it, and stops at the first that does not", () => {
    const content = [
      heading(1, "期中测试"), line("八年级物理", { role: "subtitle" }), line("班级：____ 姓名：____"), line("考试时间：90分钟　满分：100分"),
      heading(2, "一、选择题"), line("居中的说明", { textAlign: "center" }),
      heading(1, "第二套"), line("下面是普通的一段话，说到了班级里的同学。"), line("副标题", { role: "subtitle" })
    ];
    expect(chalkLeeTitleRunsIn(content)).toEqual([[0, 4], [6, 7]]);
  });

  it("keeps a paper that never said so as it is, and reaches across when the teacher sets one column in several", () => {
    expect(chalkLeeTitleAcross({ columnCount: 2 })).toBe(false);
    expect(chalkLeeTitleAcross({ columnCount: 1, titleAcrossColumns: true })).toBe(false);
    expect(chalkLeeWithTitleAcross({}, { columnCount: 2 })).toEqual({ columnCount: 2, titleAcrossColumns: true });
    expect(chalkLeeWithTitleAcross({}, { columnCount: 2, titleAcrossColumns: false }).titleAcrossColumns).toBe(false);
    expect(chalkLeeWithTitleAcross({ columnCount: 2 }, { columnCount: 3 })).toEqual({ columnCount: 3 });
    expect(patchAgentDesign(paper(), { page: { columnCount: 2 } }).appearance.page.titleAcrossColumns).toBe(true);
    expect(patchAgentDesign(paper({ columnCount: 2 }), { page: { columnCount: 3 } }).appearance.page.titleAcrossColumns).toBeUndefined();
  });

  it("follows the template: across in 双栏 and 讲练, in the left column of 大卷", () => {
    const layout = (name: string) => CHALKLEE_BUILTIN_LAYOUTS.find(item => item.name === name)!;
    const across = (document: ChalkLeeDocument) => chalkLeeTitleAcross(document.appearance.page);
    const twoColumns = applyChalkLeeLayout(paper(), layout("双栏"));
    expect(across(twoColumns)).toBe(true);
    expect(across(applyChalkLeeLayout(paper(), layout("讲练")))).toBe(true);
    expect(across(applyChalkLeeLayout(twoColumns, layout("大卷")))).toBe(false);
  });
});
