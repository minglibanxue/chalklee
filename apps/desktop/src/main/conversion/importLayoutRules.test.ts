import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { continueImportPaperNumbers, gatherImportGroupLeadIns, groupImportThemedSections, joinImportRouteLines } from "./importLayoutRules";

const text = (value: string) => ({ type: "paragraph", attrs: { id: `p_${value}` }, content: [{ type: "text", text: value }] });
const image = (id: string) => ({ type: "paragraph", attrs: { id: `p_${id}` }, content: [{ type: "imageInline", attrs: { id, assetId: id, widthPt: 140 } }] });
const formula = (latex: string) => ({ type: "paragraph", attrs: { id: `p_${latex}` }, content: [{ type: "mathInline", attrs: { latex } }] });
const question = (label: string) => ({ type: "question", attrs: { id: `q${label}`, kind: "single-choice", number: { mode: "fixed", label } }, content: [{ type: "questionStem", content: [text(`题${label}`)] }] });
const group = (number: Record<string, string>, labels: string[], material: unknown[] = [image("figure")]) => ({ type: "questionGroup", attrs: { id: "group", kind: "reading", number },
  content: [{ type: "questionMaterial", content: material }, { type: "subQuestionList", content: labels.map(question) }] });
const blocks = (...nodes: unknown[]) => structuredClone(nodes) as ChalkLeeBlockNode[];

describe("structure restored after conversion", () => {
  it("keeps the paper's numbers for a numberless passage whose questions run on from the paper", () => {
    const paper = blocks(question("5"), { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "二、未知" }] }, group({ mode: "none" }, ["6", "7"]), question("8"));
    continueImportPaperNumbers(paper);
    expect((paper[2] as any).attrs.number).toEqual({ mode: "continue" });
    expect((paper[2] as any).content[1].content.map((q: any) => q.attrs.number)).toEqual([{ mode: "fixed", label: "6" }, { mode: "fixed", label: "7" }]);
    // A passage leading the paper into question 4 continues too; questions restarting at 1 keep the group's own numbering.
    const opening = blocks(group({ mode: "none" }, ["1", "2", "3"]), question("4"));
    continueImportPaperNumbers(opening);
    expect((opening[0] as any).attrs.number.mode).toBe("continue");
    // A run of numberless passages before question 17 all continue, the first ones too.
    const run = blocks(group({ mode: "none" }, ["1", "2"]), group({ mode: "none" }, ["3", "4"]), group({ mode: "none" }, ["5", "6"]), question("7"));
    continueImportPaperNumbers(run);
    expect(run.slice(0, 3).map((node: any) => node.attrs.number.mode)).toEqual(["continue", "continue", "continue"]);
    for (const kept of [blocks(question("5"), group({ mode: "none" }, ["1", "2"])), blocks(question("5"), group({ mode: "none" }, ["(1)", "(2)"])), blocks(question("5"), group({ mode: "fixed", label: "6" }, ["(1)"]))]) {
      const before = JSON.stringify(kept);
      continueImportPaperNumbers(kept);
      expect(JSON.stringify(kept)).toBe(before);
    }
  });
  it("moves the passage text printed above its figure into the passage, up to the section heading", () => {
    const heading = { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "二、未知" }] };
    const paper = blocks(question("5"), heading, text("地球上的生物氮循环涉及多种含氮物质"), text("完成下列小题。"), group({ mode: "continue" }, ["6", "7"]));
    gatherImportGroupLeadIns(paper);
    expect(paper.map(node => node.type)).toEqual(["question", "heading", "questionGroup"]);
    expect((paper[2] as any).content[0].content.map((block: any) => block.attrs.id)).toEqual(["p_地球上的生物氮循环涉及多种含氮物质", "p_完成下列小题。", "p_figure"]);
    // Material that already has its text is left as it is.
    const written = blocks(heading, text("另一段"), group({ mode: "none" }, ["(1)"], [text("材料原文"), image("figure")]));
    gatherImportGroupLeadIns(written);
    expect(written.map(node => node.type)).toEqual(["heading", "paragraph", "questionGroup"]);
  });
  it("puts a synthesis route split into one paragraph per picture or arrow back on one line, keeping every part", () => {
    const analysis = { type: "questionAnalysis", content: [text("具体的流程如下："), image("a"), formula("\\ce{H3C-C(=O)-C6H4-Br}"), formula("\\xrightarrow{\\ce{NaBH4}}"), image("b"),
      formula("\\xrightarrow[\\ce{170℃}]{\\text{浓硫酸}}"), image("c"), text("后续说明。")] };
    const paper = blocks({ ...question("18"), content: [analysis] });
    joinImportRouteLines(paper);
    const lines = (paper[0] as any).content[0].content;
    expect(lines.map((line: any) => line.content.filter((node: any) => node.type !== "text" || node.text.trim()).map((node: any) => node.type === "text" ? node.text : node.attrs.assetId ?? node.attrs.latex))).toEqual([
      ["具体的流程如下："], ["a", "\\ce{H3C-C(=O)-C6H4-Br}", "\\xrightarrow{\\ce{NaBH4}}", "b", "\\xrightarrow[\\ce{170℃}]{\\text{浓硫酸}}", "c"], ["后续说明。"]]);
    expect(lines[1].attrs.id).toBe("p_a");
    // Two pictures without an arrow between them, or formulas alone, stay as they are.
    const separate = blocks({ ...question("3"), content: [{ type: "questionAnalysis", content: [image("x"), image("y"), formula("x^2"), formula("\\xrightarrow{}")] }] });
    const before = JSON.stringify(separate);
    joinImportRouteLines(separate);
    expect(JSON.stringify(separate)).toBe(before);
  });

  it("makes the scene of a themed part and the questions numbered after it one question, where the paper is made of such parts", () => {
    const heading = (title: string) => ({ type: "heading", attrs: { id: `h_${title}`, level: 2 }, content: [{ type: "text", text: title }] });
    const parts = (sub: string) => group({ mode: "fixed", label: sub }, ["(1)", "(2)"], [text(`第${sub}题的电路`)]);
    const scene = "光是从哪里来，又回到哪里去？光源发出光，是因为光源中电子获得额外能量。";
    const document = {
      content: { type: "doc", content: blocks(
        heading("一、光"), text(scene), question("1"), question("2"), question("3"),
        heading("二、磷酸亚铁锂（14 分）"), text("以硫铁矿为原料"), image("flow"), { type: "paragraph", attrs: { id: "blank" } }, question("4"), question("5"),
        heading("三、滑动变阻器"), text("滑动变阻器是电路元件，它可以改变自身的电阻，从而起到控制电路的作用。"), question("6"), parts("7"),
        heading("四、特雷门琴"), text("特雷门琴是世界第一件电子乐器，由物理学家教授发明，演奏时不需要接触。"), parts("8")) },
      provenance: { sources: [], anchors: [
        { nodeId: `p_${scene}`, sourceId: "original", locator: { kind: "pdf", page: 1, box: [80, 100, 840, 60] } },
        { nodeId: "q1", sourceId: "original", locator: { kind: "pdf", page: 1, box: [80, 170, 840, 80] } }
      ] }
    } as any;
    groupImportThemedSections(document);
    const paper = document.content.content as any[];
    expect(paper.map(node => node.type)).toEqual(["heading", "questionGroup", "heading", "questionGroup", "heading", "paragraph", "question", "questionGroup", "heading", "questionGroup"]);
    const [light, iron] = [paper[1], paper[3]];
    expect(light.attrs.number).toEqual({ mode: "continue" });
    expect(light.content[0].content.map((block: any) => block.attrs.id)).toEqual([`p_${scene}`]);
    expect(light.content[1].content.map((question: any) => question.attrs.number.label)).toEqual(["1", "2", "3"]);
    // The empty line between the figure and the first question is not kept.
    expect(iron.content[0].content.map((block: any) => block.attrs.id)).toEqual(["p_以硫铁矿为原料", "p_flow"]);
    // A part with a question in parts besides stays as it is; one whose only question has parts takes the scene into it.
    expect(paper[7].attrs.number).toEqual({ mode: "fixed", label: "7" });
    expect(paper[9].content[0].content.map((block: any) => block.attrs.id)).toEqual(["p_特雷门琴是世界第一件电子乐器，由物理学家教授发明，演奏时不需要接触。", "p_第8题的电路"]);
    // The new question is framed on the original where its scene and questions were printed.
    const anchors = document.provenance.anchors as any[];
    expect(anchors.filter(anchor => anchor.nodeId === light.attrs.id).map(anchor => anchor.locator.box)).toEqual([[80, 100, 840, 60], [80, 170, 840, 80]]);
    expect(anchors.filter(anchor => anchor.nodeId === light.content[0].attrs.id).map(anchor => anchor.locator.box)).toEqual([[80, 100, 840, 60]]);
  });

  it("makes each scene of a themed part one question with the questions after it, as a battery's after a process's", () => {
    const heading = (title: string) => ({ type: "heading", attrs: { id: `h_${title}`, level: 2 }, content: [{ type: "text", text: title }] });
    const battery = "磷酸铁锂电池放电时的工作原理示意图如下，电解质为一种能传导锂离子的高分子材料，隔膜只允许锂离子通过，电池反应式为";
    const paper = (...second: any[]) => ({
      content: { type: "doc", content: blocks(
        heading("一、草酸亚铁（本大题共20分）"), text("草酸亚铁晶体是一种淡黄色粉末，常用作照相显影剂，实验室可用如下装置制备并检验其组成。"), question("1"), question("2"),
        heading("二、磷酸亚铁锂（本大题共16分）"), text("磷酸铁可用来制备锂离子电池的电极材料，工业上以硫铁矿为原料，流程如下图所示："), image("flow"), text("已知：Ksp"),
        question("7"), question("8"), question("9"), question("10"), question("11"), ...second,
        heading("三、尿素（本大题共19分）"), text("尿素是一种重要的氮肥。工业上以二氧化碳和氨为原料合成尿素，反应过程中的能量变化如下图："), image("energy"), question("14"), question("15")) },
      provenance: { sources: [], anchors: [{ nodeId: `p_${battery}`, sourceId: "original", locator: { kind: "pdf", page: 2, box: [80, 600, 840, 60] } }] }
    }) as any;
    const document = paper(text(battery), formula("\\ce{Li_xC6}"), image("battery"), question("12"), question("13"));
    groupImportThemedSections(document);
    const blocksNow = document.content.content as any[];
    expect(blocksNow.map(node => node.type)).toEqual(["heading", "questionGroup", "heading", "questionGroup", "questionGroup", "heading", "questionGroup"]);
    const [process, cell] = [blocksNow[3], blocksNow[4]];
    expect(process.content[0].content.map((block: any) => block.attrs.id)).toEqual(["p_磷酸铁可用来制备锂离子电池的电极材料，工业上以硫铁矿为原料，流程如下图所示：", "p_flow", "p_已知：Ksp"]);
    expect(process.content[1].content.map((question: any) => question.attrs.number.label)).toEqual(["7", "8", "9", "10", "11"]);
    expect(cell.content[0].content.map((block: any) => block.attrs.id)).toEqual([`p_${battery}`, "p_\\ce{Li_xC6}", "p_battery"]);
    expect(cell.content[1].content.map((question: any) => question.attrs.number.label)).toEqual(["12", "13"]);
    expect(document.provenance.anchors.filter((anchor: any) => anchor.nodeId === cell.attrs.id).map((anchor: any) => anchor.locator.box)).toEqual([[80, 600, 840, 60]]);
    // A figure alone after a question may be that question's: the part is left as it is.
    const figure = paper(image("q11figure"), question("12"), question("13"));
    groupImportThemedSections(figure);
    expect((figure.content.content as any[]).map(node => node.type)).toEqual(["heading", "questionGroup", "heading", "paragraph", "paragraph", "paragraph",
      "question", "question", "question", "question", "question", "paragraph", "question", "question", "heading", "questionGroup"]);
  });

  it("leaves parts named for a kind of question, a lone themed part and a part with more than its scene and questions", () => {
    const heading = (title: string) => ({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: title }] });
    const intro = (subject: string) => text(`${subject}是一种最常见的运动，例如电动机转子、车轮、皮带轮等都做这种运动。`);
    for (const content of [
      blocks(heading("一、选择题"), text("本大题共 2 小题，每小题 3 分，共 6 分。在每小题给出的四个选项中，只有一项是符合题目要求的。"), question("1"), question("2"),
        heading("二、填空题"), text("请将结果直接填入答题纸的相应位置，每题 4 分，共 8 分，答对得分，答错不得分。"), question("3"), question("4")),
      blocks(heading("一、圆周运动"), intro("圆周运动"), question("1"), question("2"), heading("二、实验题"), question("3")),
      blocks(heading("一、圆周运动"), intro("圆周运动"), question("1"), text("若物块质量为 m，下图是速度与夹角的关系图像。"), question("2"),
        heading("二、直线运动"), intro("直线运动"), question("4"), question("3")),
    ]) {
      const document = { content: { type: "doc", content }, provenance: { sources: [], anchors: [] } } as any;
      const before = JSON.stringify(document);
      groupImportThemedSections(document);
      expect(JSON.stringify(document)).toBe(before);
    }
    // Titles written without "、" or without a number are themes too; a passage's letter and a listening part are not.
    const titled = (first: string, second: string) => ({ content: { type: "doc", content: blocks(heading(first), intro("圆周运动"), question("1"), question("2"),
      heading(second), intro("直线运动"), question("1"), question("2")) } }) as any;
    for (const [first, second] of [["一   物质性质", "二   汽车智能化"], ["空间科技", "光刻技术"]]) {
      const paper = titled(first, second);
      groupImportThemedSections(paper);
      expect(paper.content.content.map((node: any) => node.type)).toEqual(["heading", "questionGroup", "heading", "questionGroup"]);
    }
    for (const [first, second] of [["A", "B"], ["模块1 角的平分线", "模块二 全等三角形"], ["高一物理期中考试", "电磁感应"], ["第一节（共5小题；每小题1.5分，满分7.5分）", "第二节（共10小题；每小题1.5分，满分15分）"]]) {
      const paper = titled(first, second), before = JSON.stringify(paper);
      groupImportThemedSections(paper);
      expect(JSON.stringify(paper)).toBe(before);
    }
    // Explanation leading into exercises is no scene of theirs.
    const lesson = { content: { type: "doc", content: blocks(heading("一、圆周运动"), intro("圆周运动"), text("巩固练习："), question("1"), question("2"),
      heading("二、直线运动"), intro("直线运动"), question("3"), question("4"), heading("三、抛体运动"), intro("抛体运动"), question("5"), question("6")) } } as any;
    groupImportThemedSections(lesson);
    expect(lesson.content.content.map((node: any) => node.type)).toEqual(["heading", "paragraph", "paragraph", "question", "question", "heading", "questionGroup", "heading", "questionGroup"]);
  });
});

