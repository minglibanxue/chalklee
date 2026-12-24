import { describe, expect, it } from "vitest";
import { markerRuleFromExample, type RuleLine } from "../../../shared/conversion/markerRules";
import { lineAtPoint, lineMarker, locateTextOf, markerRuleOf, markerSuggestions, markLine, occurrenceBefore } from "./ruleLines";

const line = (text: string, more: Partial<RuleLine> = {}): RuleLine => ({ text, kind: "paragraph", ...more });

describe("the lines of an original read by rules", () => {
  it("keeps the kind of question saved with a marker until the marker is written otherwise", () => {
    const saved = [{ ...markerRuleFromExample("question", "巧练1", "a")!, category: "练习", removeText: false }];
    expect(markerRuleOf({ id: "a", kind: "question", text: "巧练1" }, saved)).toMatchObject({ category: "练习", removeText: false });
    expect(markerRuleOf({ id: "a", kind: "question", text: "真题1" }, saved)).not.toHaveProperty("category");
    expect(markerRuleOf({ id: "a", kind: "heading", text: "巧练1" }, saved)).not.toHaveProperty("category");
  });

  it("finds a line in a Word or Markdown original by its plain words, counting the times they were printed before", () => {
    expect(locateTextOf(line("例1．已知 $f(x)=x^2$，求 $f(2)$"))).toBe("例1．已知");
    expect(locateTextOf(line("［图片］ 如图，求阴影部分面积"))).toBe("如图，求阴影部分面积");
    expect(locateTextOf(line("［公式］"))).toBe("");
    const lines = [line("1. 甲题"), line("【答案】B"), line("2. 乙题"), line("【答案】 B"), line("3. 丙题"), line("【答案】B")];
    expect(occurrenceBefore(lines, 5, "【答案】B")).toBe(2);
    expect(occurrenceBefore(lines, 0, "【答案】B")).toBe(0);
  });

  it("takes a click on a PDF page for the line printed there, one level with it, or the nearest above it in that column", () => {
    const lines = [line("第 1 页", { kind: "kept", page: 1 }),
      line("1. 甲题", { page: 2, box: [100, 100, 380, 20] }), line("A．一", { page: 2, box: [100, 130, 380, 20] }),
      line("5. 戊题", { page: 2, box: [520, 100, 380, 20] }), line("B．二", { page: 2, box: [100, 300, 380, 20] })];
    expect(lineAtPoint(lines, { page: 2, x: 200, y: 140 })).toBe(2);
    expect(lineAtPoint(lines, { page: 2, x: 200, y: 200 })).toBe(2);
    expect(lineAtPoint(lines, { page: 2, x: 600, y: 200 })).toBe(3);
    expect(lineAtPoint(lines, { page: 2, x: 200, y: 50 })).toBe(1);
    // Beside a short line, and in the gutter between the columns, the line level with the click.
    expect(lineAtPoint([line("A．一", { page: 2, box: [100, 130, 80, 20] })], { page: 2, x: 700, y: 140 })).toBe(0);
    expect(lineAtPoint(lines, { page: 2, x: 505, y: 110 })).toBe(3);
    expect(lineAtPoint(lines, { page: 1, x: 500, y: 500 })).toBe(0);
    expect(lineAtPoint(lines, { page: 3, x: 500, y: 500 })).toBe(-1);
  });

  it("marks a line's opening as what the teacher says, changing a marker already written the same", () => {
    const rows = [{ id: "a", kind: "question" as const, text: "例1．" }];
    expect(markLine(rows, "【点拨】", "analysis", "b")).toEqual([...rows, { id: "b", kind: "analysis", text: "【点拨】" }]);
    expect(markLine(rows, "例7．", "ignore", "b")).toEqual([{ id: "a", kind: "ignore", text: "例1．" }]);
    expect(markLine(rows, "12", "question", "b")).toEqual(rows);
    expect(markLine(Array.from({ length: 32 }, (_, index) => ({ id: `r${index}`, kind: "answer" as const, text: `答${index}：` })), "【点拨】", "analysis", "b")).toHaveLength(32);
  });

  it("offers a line's printed marker as any kind, and a short line read as a question as a heading or no question", () => {
    expect(lineMarker(line("【点拨】由题意可知"))).toEqual({ marker: "【点拨】", kinds: ["question", "answer", "analysis", "heading", "ignore"] });
    expect(lineMarker(line("1.一次函数综合", { kind: "question", label: "1" }))).toEqual({ marker: "1.一次函数综合", kinds: ["heading", "ignore"] });
    // A question as printed, too long or too short to be a title, or with a formula, is not offered.
    expect(lineMarker(line("3.（2025海曙大讲堂）如图表示甲、乙两名选手在一次自行车越野赛中", { kind: "question", label: "3" }))).toBeUndefined();
    expect(lineMarker(line("2. 将 $x^2-9$ 因式分解", { kind: "question", label: "2" }))).toBeUndefined();
    expect(lineMarker(line("12. 略", { kind: "question", label: "12" }))).toBeUndefined();
    // A picture first is no marker; a line of plain words has none.
    expect(lineMarker(line("［图片］ 第1~2题图"))).toBeUndefined();
    expect(lineMarker(line("［图片］"))).toBeUndefined();
    expect(lineMarker(line("下列说法正确的是（  ）"))).toBeUndefined();
  });
  it("offers the openings an original repeats that nothing reads yet, most often first, and not those already written", () => {
    const lines = [line("辨1 下列说法正确的是"), line("辨2 判断正误"), line("拓1 请写出过程"), line("辨3 选出错误的一项"), line("拓2 求面积"),
      line("【考点】三角形", { kind: "stem" }), line("【考点】全等", { kind: "stem" }), line("已知：AB=AC", { kind: "stem" }), line("已知：BD=CD", { kind: "stem" }),
      line("例1 求值", { kind: "question" }), line("例2 化简", { kind: "question" }), line("【点拨】一次出现"),
      line("【解析】左出来的", { kind: "stem" }), line("【解析】又一个", { kind: "stem" }),
      line("本部分共 15 题，每题 3 分"), line("本部分共 5 题，共 55 分")];
    expect(markerSuggestions(lines, []).map(item => [item.marker, item.count])).toEqual([["辨1", 3], ["拓1", 2], ["【考点】", 2]]);
    expect(markerSuggestions(lines, [{ id: "a", kind: "question", text: "辨1" }]).map(item => item.marker)).toEqual(["拓1", "【考点】"]);
  });
});
