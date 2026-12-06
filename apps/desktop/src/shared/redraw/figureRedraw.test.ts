import { describe, expect, it } from "vitest";
import { applyFigureEdits, figureRedrawInstruction, missingFigurePoints } from "./figureRedraw";

const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE\n`;

describe("changes to a figure's source", () => {
  const source = "\\draw (A)--(B);\n\\draw (A)--(C);\n\\node at (A) {$A$};";

  it("replaces, adds and removes only what it names", () => {
    expect(applyFigureEdits(source, `${edit("{$A$}", "{$P$}")}${edit("\\draw (A)--(C);\n", "")}说明：改了`)).toEqual({ text: "\\draw (A)--(B);\n\\node at (A) {$P$};" });
    expect(applyFigureEdits(source, edit("\\draw (A)--(B);", "\\draw (A)--(B);\n\\draw (B)--(C);").replace(/\n/g, "\r\n"))).toEqual({ text: source.replace("(B);\n", "(B);\n\\draw (B)--(C);\n") });
  });

  it("takes comments that look like what parts the two for what they are", () => {
    const titled = `% ===== A =====\n${source}\n% ===== B =====`;
    expect(applyFigureEdits(titled, edit("% ===== A =====\n\\draw (A)--(B);", "% ===== A =====\n\\draw (A)--(D);"))).toEqual({ text: titled.replace("(B);", "(D);") });
    expect(applyFigureEdits(titled, edit("{$A$};\n% ===== B =====", "{$A$};\n% ===== C =====\n\\draw (C)--(D);\n% ===== B ====="))).toEqual({ text: titled.replace("% ===== B", "% ===== C =====\n\\draw (C)--(D);\n% ===== B") });
    expect(applyFigureEdits(titled, edit("% ===== B =====", "").replace("\n=======\n", "\n======= \n"))).toEqual({ text: titled.replace("% ===== B =====", "") });
  });

  it("changes nothing when a part is missing, ambiguous or overlaps another", () => {
    for (const [reply, problem] of [
      ["\\draw (A)--(D);", "没有找到"], [edit("(A)--(D)", "x"), "0 次"], [edit("(A)", "x"), "3 次"], [edit("", "x"), "0 次"],
      [edit("\\draw (A)--(B);", "x") + edit("(A)--(B)", "y"), "重叠"], [edit("{$A$}", "{$P$}") + edit("nowhere", "x"), "0 次"]
    ]) expect(applyFigureEdits(source, reply)).toEqual({ error: expect.stringContaining(problem) });
  });
});

describe("points the question names but the figure does not", () => {
  const missing = (question: string, ...labels: string[]) => missingFigurePoints(question, labels).join(" ");

  it("finds them however they are written", () => {
    expect(missing("如图，在$\\triangle ABC$中，点 D、E 分别是 AB、AC 的中点，连接 DE", "$A$", "$B$", "$C$", "$D$")).toBe("E");
    expect(missing("如图，△ABC 中，AB=AC，AD⊥BC 于点 F", "A", "B", "C", "D")).toBe("F");
    expect(missing("四边形 $A_1B_1CD$ 中，$\\angle A'CD=90^{\\circ}$", "$A_1$", "$B_{1}$", "$C$")).toBe("A′ D");
    expect(missing("直线AB$\\parallel$CD，点P在⊙O上", "$A$", "$B$", "$C$", "$D$")).toBe("O P");
    expect(missing("△A₁B₁C₁ 与 △ABC 全等", "$A_1$", "$B_1$", "$C_1$", "A(B)", "C")).toBe("");
  });

  it("does not take other letters for points", () => {
    expect(missing("面积为 S，质量为 5N 的物体，选 A 还是 B？DNA 和 PM2.5", "$l$")).toBe("");
    expect(missing("下列说法正确的是 A．正确 B．错误", "1")).toBe("");
    expect(missing("如图，$\\angle 1=\\angle 2$，$a\\parallel b$", "1", "2", "$a$")).toBe("");
  });

  it("counts only labels that are points", () => {
    expect(missing("在△ABC中", "$A$", "$BC=5$", "$C$")).toBe("B");
  });
});

describe("what to paste into an AI app outside ChalkLee", () => {
  it("names the document, and each picture by its id and question", () => {
    expect(figureRedrawInstruction("期中/卷一.chalklee", [{ imageId: "img1", question: "第 18 题" }]))
      .toBe("请通过已连接的 ChalkLee MCP，重画 ChalkLee 当前工作区的「./期中/卷一.chalklee」中第 18 题的图（imageId img1），画好后我在 ChalkLee 中核对。");
    expect(figureRedrawInstruction("卷一.chalklee", [{ imageId: "img1", question: null }], "F 往右一点"))
      .toBe("请通过已连接的 ChalkLee MCP，修改 ChalkLee 当前工作区的「./卷一.chalklee」中的一张重画图（imageId img1）：F 往右一点");
    expect(figureRedrawInstruction("卷一.chalklee", [{ imageId: "a", question: "第 3 题" }, { imageId: "b", question: null }]))
      .toBe("请通过已连接的 ChalkLee MCP，重画 ChalkLee 当前工作区的「./卷一.chalklee」中的 2 张题图，画好后我在 ChalkLee 中逐张核对。imageId：a（第 3 题）、b");
  });
});
