import { describe, expect, it } from "vitest";
import { printedQuestionBox, type PrintedText } from "./printedQuestion";

const run = (str: string, left: number, top: number, width = str.length * 20, height = 18): PrintedText => ({ str, left, top, width, height });
const W = 1000, H = 1400;
const inPage = ([, top, , height]: [number, number, number, number]) => [Math.round(top / 1000 * H), Math.round((top + height) / 1000 * H)];

describe("where a question is printed, by its number", () => {
  it("runs from the line with its number to the next question at the same margin", () => {
    const items = [
      run("3．下列图形中，不是轴对称图形的是（ ）", 100, 100),
      run("A．", 120, 140), run("B．", 400, 140),
      run("4．已知在", 100, 220), run("Rt△ABC 中", 200, 220)
    ];
    const box = printedQuestionBox(items, W, H, "3")!;
    expect(inPage(box)).toEqual([96, 220]);
    expect(box[0]).toBe(100);
  });

  it("takes in the pictures where the next number is printed beside them, off the margin", () => {
    // A paper whose “27.” is set at the right end of the row of pictures of question 26.
    const items = [
      run("各多少项？", 100, 40),
      run("26．如图，已知四边形 ABCD 内接于⊙O", 100, 80, 700),
      run("(1)如图 1，求证：AC⊥BD；", 100, 120),
      run("A", 260, 200, 12), run("B", 104, 240, 12), run("D", 330, 240, 12), run("27.", 840, 300, 30),
      run("图1", 190, 400, 30), run("图2", 450, 400, 30),
      run("在平面直角坐标系中，直线 AB：y=-x+m", 100, 450, 600),
      run("(1)如图 1，求 m 的值．", 100, 490)
    ];
    expect(inPage(printedQuestionBox(items, W, H, "26")!)).toEqual([76, 450]);
  });

  it("runs to the foot of the text at the end of a page, not taking in the line counting the pages", () => {
    const items = [run("12．计算：", 100, 900), run("(2) 化简", 100, 1000), run("第 3 页 共 6 页", 450, 1350)];
    expect(inPage(printedQuestionBox(items, W, H, "12")!)).toEqual([896, 1018]);
  });

  it("ends above what the document already has, as the passage before the next questions", () => {
    const items = [run("5．地球磁场会对运行在近地空间的带电物体产生影响", 100, 600, 700), run("A．向上", 100, 640), run("光刻技术", 100, 680), run("光刻是半导体芯片生产流程中", 100, 720, 700)];
    // The passage's heading, converted, is printed from 680 down.
    expect(inPage(printedQuestionBox(items, W, H, "5", [[100, 680 / H * 1000, 80, 18 / H * 1000]])!)).toEqual([596, 680]);
  });

  it("finds nothing where no line starts with the number, as 2026 in a stem", () => {
    expect(printedQuestionBox([run("1．2026 的相反数是", 100, 100)], W, H, "26")).toBeNull();
    expect(printedQuestionBox([run("1．2026 的相反数是", 100, 100)], W, H, "2026")).toBeNull();
  });
});
