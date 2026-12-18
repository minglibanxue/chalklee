import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, validateChalkLeeSemantics, type ChalkLeeBoxNode, type ChalkLeeDocument, type ChalkLeeQuestionNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { CHALKLEE_BUILTIN_LAYOUTS, applyChalkLeeLayout, chalkLeeHandNumberLength, chalkLeeHeadingNumberer, chalkLeeLayoutFramesAsBoxes, chalkLeeLayoutFromDocument, type ChalkLeeLayout } from "./layouts";

const text = (id: string, value: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text: value }] });
const box = (id: string, attrs: Partial<ChalkLeeBoxNode["attrs"]>, line: string): ChalkLeeBoxNode => ({ type: "box", attrs: { id, ...attrs }, content: [text(`${id}_p`, line)] });

function handout(): ChalkLeeDocument {
  let next = 0;
  const document = createEmptyChalkLeeDocument("一元二次方程", () => `node_${++next}`);
  document.appearance.boxStyles = {
    "old.note": { border: { style: "solid", widthPt: 1, color: "#aa5500" }, frame: { label: "注意", labelStyle: "filled" } },
    "old.plain": { border: { style: "dashed", widthPt: 1, color: "#333333" }, frame: { label: "小结" } }
  };
  document.content.content = [
    document.content.content[0],
    box("note", { styleRef: "old.note" }, "a ≠ 0 是必要条件"),
    box("summary", { styleRef: "old.plain" }, "四种解法各有适用场合"),
    box("own", { label: "四种基本解法" }, "直接开平方法、配方法、公式法、因式分解法")
  ];
  return document;
}
const handoutLayout = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "简线")!;
const valid = (document: ChalkLeeDocument) => [...chalkLeeSchemaErrors(document), ...validateChalkLeeSemantics(document).map(issue => issue.message)];

describe("ChalkLee layouts", () => {
  it("draws the headings the template's way over a look set under the last one, and keeps what the template says nothing of", () => {
    const document = handout();
    document.appearance.styles = { version: 1, paragraphs: {
      h2: { id: "h2", name: "标题 2", look: { color: "#FFC000", background: "#00B050" } }, h6: { id: "h6", name: "标题 6", look: { italic: true } }, "q.stem": { id: "q.stem", name: "题干", look: { color: "#1F4E78" } }
    } };
    const slanted = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!;
    expect(Object.keys(applyChalkLeeLayout(document, slanted).appearance.styles?.paragraphs ?? {})).toEqual(["h6", "q.stem"]);
  });

  it("shows the template's own title where the application had written a size and spacing on it, and keeps the teacher's", () => {
    const written = (attrs: object, fontSizePt: number) => {
      const document = handout();
      document.content.content[0] = { type: "heading", attrs: { id: "title", level: 1, textAlign: "center", lineHeight: 1.95, spaceBeforePt: 0, spaceAfterPt: 0, ...attrs },
        content: [{ type: "text", text: "一元二次方程", marks: [{ type: "textStyle", attrs: { fontSizePt } }, { type: "bold" }] }] };
      return applyChalkLeeLayout(document, handoutLayout).content.content[0];
    };
    expect(written({}, 16)).toEqual({ type: "heading", attrs: { id: "title", level: 1, textAlign: "center" }, content: [{ type: "text", text: "一元二次方程", marks: [{ type: "bold" }] }] });
    expect(written({}, 22)).toMatchObject({ attrs: { id: "title", level: 1, textAlign: "center" }, content: [{ marks: [{ type: "textStyle", attrs: { fontSizePt: 22 } }, { type: "bold" }] }] });
    // Spacing the teacher set is the teacher's, all of it.
    expect(written({ spaceAfterPt: 18 }, 16)).toMatchObject({ attrs: { lineHeight: 1.95, spaceAfterPt: 18 } });
  });

  it("gives each box the layout's style with its title and keeps every word and title", () => {
    const before = handout();
    const after = applyChalkLeeLayout(before, handoutLayout);
    const boxes = after.content.content.filter((node): node is ChalkLeeBoxNode => node.type === "box");
    expect(boxes.map(node => [node.attrs.id, node.attrs.styleRef ?? null, node.attrs.label ?? null])).toEqual([
      ["note", "box.note", null],
      // No 小结 style in the layout: the style whose title means the same shows, and the box keeps its title.
      ["summary", "box.method", "小结"],
      ["own", null, "四种基本解法"]
    ]);
    expect(JSON.stringify(boxes.map(node => node.content))).toBe(JSON.stringify(before.content.content.slice(1).map(node => (node as ChalkLeeBoxNode).content)));
    expect(after.appearance.headerFooter?.header?.right).toContain("{page}");
    expect(after.appearance.design?.name).toBe("简线");
    expect(valid(after)).toEqual([]);
    // The original document is left as it was.
    expect((before.content.content[1] as ChalkLeeBoxNode).attrs.styleRef).toBe("old.note");
  });

  it("carries one document's look to another, so the second matches the first", () => {
    const styled = applyChalkLeeLayout(handout(), handoutLayout);
    styled.appearance.page.marginsPt = { top: 60, right: 50, bottom: 60, left: 50 };
    const layout: ChalkLeeLayout = chalkLeeLayoutFromDocument(styled, "我的讲义");
    let next = 0;
    const other = createEmptyChalkLeeDocument("另一份讲义", () => `other_${++next}`);
    other.content.content.push(box("goal", { label: "学习目标" }, "会用配方法"));
    const result = applyChalkLeeLayout(other, layout);
    expect(result.appearance.boxStyles).toEqual(styled.appearance.boxStyles);
    expect(result.appearance.headerFooter).toEqual(styled.appearance.headerFooter);
    expect(result.appearance.page.marginsPt).toEqual(styled.appearance.page.marginsPt);
    expect(result.appearance.design).toEqual({ ...styled.appearance.design, name: "我的讲义" });
    expect((result.content.content.find(node => node.attrs.id === "goal") as ChalkLeeBoxNode).attrs.styleRef).toBe("box.goal");
    expect(valid(result)).toEqual([]);
  });

  it("brings a document's own body text to another, and a layout without it leaves each document's", () => {
    const styled = handout();
    styled.appearance.body = { ...styled.appearance.body, fontSizePt: 12, lineHeight: 1.8, paragraphSpaceAfterPt: 4 };
    const layout = chalkLeeLayoutFromDocument(styled, "我的讲义");
    const other = handout();
    other.appearance.body = { ...other.appearance.body, fontSizePt: 9, paragraphSpaceAfterPt: 8 };
    const result = applyChalkLeeLayout(other, layout);
    expect(result.appearance.body).toEqual({ ...other.appearance.body, fontSizePt: 12, lineHeight: 1.8, paragraphSpaceAfterPt: 4 });
    expect(valid(result)).toEqual([]);
    // A document that kept the computer's fonts gives its layout none: the other document is on the default fonts too.
    expect(result.appearance.body.fontFamilies).toEqual(other.appearance.body.fontFamilies);
    const kaiti = structuredClone(styled);
    kaiti.appearance.body.fontFamilies = ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"];
    const withFace = applyChalkLeeLayout(other, chalkLeeLayoutFromDocument(kaiti, "楷体讲义"));
    expect(withFace.appearance.body.fontFamilies).toEqual(kaiti.appearance.body.fontFamilies);
    expect(valid(withFace)).toEqual([]);
    // A layout with body text on the computer's fonts chose none: a document that chose a face keeps it.
    expect(applyChalkLeeLayout(withFace, layout).appearance.body.fontFamilies).toEqual(kaiti.appearance.body.fontFamilies);
    expect(applyChalkLeeLayout(other, handoutLayout).appearance.body).toEqual(other.appearance.body);
    expect(applyChalkLeeLayout(other, chalkLeeLayoutFromDocument(handout(), "标准正文")).appearance.body).toEqual(other.appearance.body);
    // Set back to the standard body text, a layout that brought its own still brings it.
    const kept = chalkLeeLayoutFromDocument(handout(), "我的讲义", { keepBody: true });
    const back = applyChalkLeeLayout(result, kept).appearance.body;
    expect(back).toEqual({ ...handout().appearance.body, fontFamilies: other.appearance.body.fontFamilies });
    expect(back.paragraphSpaceAfterPt).toBeUndefined();
  });

  it("sets and puts back the Chinese and the Latin face of a template each on its own", () => {
    const kaiti = handout();
    kaiti.appearance.body = { ...kaiti.appearance.body, fontFamilies: ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"], fontSizePt: 16 };
    const primary = chalkLeeLayoutFromDocument(kaiti, "小学楷体三号");
    // A document in Arial keeps it under a template choosing 楷体 alone.
    const arial = handout();
    arial.appearance.body = { ...arial.appearance.body, fontFamilies: ["Arial", "Songti SC", "SimSun", "serif"] };
    expect(applyChalkLeeLayout(arial, primary).appearance.body.fontFamilies).toEqual(["Arial", "Kaiti SC", "KaiTi", "STKaiti", "serif"]);
    // Its 楷体 goes back on leaving it, even after the Latin face was changed by hand.
    const taken = applyChalkLeeLayout(handout(), primary);
    taken.appearance.body = { ...taken.appearance.body, fontFamilies: ["Arial", ...taken.appearance.body.fontFamilies.slice(1)] };
    const left = applyChalkLeeLayout(taken, CHALKLEE_BUILTIN_LAYOUTS[0], primary).appearance.body.fontFamilies;
    expect(left[0]).toBe("Arial");
    expect(left.slice(1)).toEqual(handout().appearance.body.fontFamilies.slice(1));
  });

  it("puts back what the template a document was in set, so a template looks the same whichever came before", () => {
    const big = handout();
    big.appearance.body = { ...big.appearance.body, fontFamilies: ["Times New Roman", "Kaiti SC", "KaiTi", "STKaiti", "serif"], fontSizePt: 16, lineHeight: 1.8 };
    const primary = chalkLeeLayoutFromDocument(big, "小学楷体三号");
    const taken = applyChalkLeeLayout(handout(), primary);
    expect(taken.appearance.body).toMatchObject({ fontSizePt: 16, fontFamilies: big.appearance.body.fontFamilies });
    // 无 after it: back to the standard body text, as on a document that never took it.
    const plain = CHALKLEE_BUILTIN_LAYOUTS[0];
    expect(applyChalkLeeLayout(taken, plain, primary).appearance.body).toEqual(handout().appearance.body);
    // Without knowing the template it was in, a layout without body text leaves it.
    expect(applyChalkLeeLayout(taken, plain).appearance.body).toEqual(taken.appearance.body);
    // A size changed by hand since is the teacher's and stays; the face still as the template set it goes.
    const resized = structuredClone(taken);
    resized.appearance.body.fontSizePt = 12;
    expect(applyChalkLeeLayout(resized, plain, primary).appearance.body).toEqual({ ...handout().appearance.body, fontSizePt: 12, lineHeight: 1.8 });
    // Another template with its own size but no face: the template's face does not come along.
    const roomy = handout();
    roomy.appearance.body = { ...roomy.appearance.body, fontSizePt: 12 };
    const next = applyChalkLeeLayout(taken, chalkLeeLayoutFromDocument(roomy, "宽松讲义"), primary).appearance.body;
    expect(next).toEqual({ ...handout().appearance.body, fontSizePt: 12 });
    // Taking the same template again changes nothing.
    expect(applyChalkLeeLayout(taken, primary, primary).appearance.body).toEqual(taken.appearance.body);
  });

  it("returns to the plain exam look and the page-count footer", () => {
    const result = applyChalkLeeLayout(applyChalkLeeLayout(handout(), handoutLayout), CHALKLEE_BUILTIN_LAYOUTS[0], handoutLayout);
    expect(result.appearance.boxStyles).toBeUndefined();
    expect(result.appearance.headerFooter).toBeUndefined();
    expect(result.appearance.headingNumbering).toBeUndefined();
    expect(result.content.content.filter(node => node.type === "box").map(node => (node as ChalkLeeBoxNode).attrs.label)).toEqual(["注意", "小结", "四种基本解法"]);
    expect(valid(result)).toEqual([]);
  });

  it("keeps the teacher's own types the template has no look for (数学家小故事), and lets the previous template's go", () => {
    const document = handout();
    const trap = { border: { style: "solid" as const, widthPt: 1.5, color: "#ce2c31" }, frame: { label: "数学家小故事" } };
    document.appearance.boxStyles!["mine.trap"] = trap;
    document.content.content.push(box("trap", { styleRef: "mine.trap" }, "高斯小时候算 1 到 100 的和"));
    document.appearance.styles = { version: 1, paragraphs: { "role.note": { id: "role.note", name: "说明", look: { color: "#1d4f91" } } } };
    const after = applyChalkLeeLayout(document, handoutLayout);
    const trapBox = after.content.content.find(node => node.attrs.id === "trap") as ChalkLeeBoxNode;
    expect(after.appearance.boxStyles?.[trapBox.attrs.styleRef!]).toEqual(trap);
    expect(after.appearance.styles?.paragraphs["role.note"]?.look).toEqual({ color: "#1d4f91" });
    // Back to no template: the handout template's looks go, the teacher's stay.
    const plain = applyChalkLeeLayout(after, CHALKLEE_BUILTIN_LAYOUTS[0], handoutLayout);
    expect(Object.values(plain.appearance.boxStyles ?? {})).toEqual([trap]);
    expect(plain.appearance.styles?.paragraphs["role.note"]?.look).toEqual({ color: "#1d4f91" });
  });

  it("gives a special paragraph the template's look where the template has one", () => {
    const document = handout();
    document.appearance.styles = { version: 1, paragraphs: { "role.note": { id: "role.note", name: "说明", look: { color: "#1d4f91" } } } };
    const layout: ChalkLeeLayout = { ...handoutLayout, name: "带说明", styles: { version: 1, paragraphs: { "role.note": { id: "role.note", name: "说明", look: { fontSizePt: 9 } } } } };
    expect(applyChalkLeeLayout(document, layout).appearance.styles?.paragraphs["role.note"]?.look).toEqual({ fontSizePt: 9 });
    // A name the teacher gave stays over the template's look.
    document.appearance.styles.paragraphs["role.note"].name = "提示";
    expect(applyChalkLeeLayout(document, layout).appearance.styles?.paragraphs["role.note"]).toEqual({ id: "role.note", name: "提示", look: { fontSizePt: 9 } });
  });

  it("every built-in layout is a valid document appearance", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) expect(valid(applyChalkLeeLayout(handout(), layout)), layout.name).toEqual([]);
  });

  it("numbers headings the way the paper shows them", () => {
    const decimal = chalkLeeHeadingNumberer({ style: "decimal" });
    expect([1, 2, 3, 3, 2, 3, 2].map(decimal)).toEqual(["", "1", "1.1", "1.2", "2", "2.1", "3"]);
    const chinese = chalkLeeHeadingNumberer({ style: "chinese", fromLevel: 1 });
    expect([1, 2, 3, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1].map(chinese).slice(0, 5)).toEqual(["一、", "（一）", "1.", "（二）", "二、"]);
    const tens = chalkLeeHeadingNumberer({ style: "chinese", fromLevel: 1 });
    expect(Array.from({ length: 12 }, () => tens(1)).slice(9)).toEqual(["十、", "十一、", "十二、"]);
  });

  it("gives a box numbered by its title (例1) the layout's 例题 style, still numbered and titled as before", () => {
    const document = handout();
    document.appearance.boxStyles = { "mine.example": { border: { style: "solid", widthPt: 1, color: "#000000" }, frame: { label: "例", numbered: true } } };
    const question = (id: string) => ({ type: "question" as const, attrs: { id, number: { mode: "auto" as const } },
      content: [{ type: "questionStem" as const, attrs: { id: `${id}_stem` }, content: [text(`${id}_p`, "解方程")] }] }) as ChalkLeeQuestionNode;
    document.content.content.push({ type: "box", attrs: { id: "example", styleRef: "mine.example" }, content: [question("q")] });
    const after = applyChalkLeeLayout(document, handoutLayout);
    const example = after.content.content.at(-1) as ChalkLeeBoxNode;
    const style = after.appearance.boxStyles![example.attrs.styleRef!];
    // The layout's 例题 look, numbered as the box was; its title stays 例, so it still prints 例1.
    expect(style).toMatchObject({ ...handoutLayout.boxStyles!["box.example"], frame: { ...handoutLayout.boxStyles!["box.example"].frame, numbered: true } });
    expect(example.attrs.label).toBe("例");
    expect(valid(after)).toEqual([]);
    // Written as before too: 【变式1-1】 stays 【变式1-1】 in the layout's 变式训练 look, not 变式1.
    document.appearance.boxStyles["mine.practice"] = { frame: { label: "变式", numbered: true, numberStyle: "sub", numberBrackets: true } };
    document.content.content.push({ type: "box", attrs: { id: "practice", styleRef: "mine.practice" }, content: [question("p")] });
    const practiced = applyChalkLeeLayout(document, handoutLayout);
    const practice = practiced.content.content.at(-1) as ChalkLeeBoxNode;
    expect(practiced.appearance.boxStyles![practice.attrs.styleRef!].frame).toMatchObject({ ...handoutLayout.boxStyles!["box.practice"].frame, numbered: true, numberStyle: "sub", numberBrackets: true });
  });

  it("reads a layout saved with framed question styles, as before 2026-12-05, with them as box styles", () => {
    const frame = { label: "例题", accentColor: "#1d4e89" };
    const saved = { name: "旧版式", boxStyles: { "box.note": { frame: { label: "注意" } } },
      questionStyles: { "question.example": { border: { style: "solid", widthPt: 1, color: "#1d4e89" }, gapPt: 6, spaceBeforePt: 14, frame }, "question.exam": { gapPt: 0 } } };
    expect(chalkLeeLayoutFramesAsBoxes(saved as never)).toEqual({ name: "旧版式", boxStyles: {
      "box.note": { frame: { label: "注意" } },
      "box.example": { border: { style: "solid", widthPt: 1, color: "#1d4e89" }, spaceBeforePt: 14, frame }
    } });
  });

  it("finds a box the style whose title means the same", () => {
    let next = 0;
    const document = createEmptyChalkLeeDocument("讲义", () => `node_${++next}`);
    document.content.content.push(box("warn", { label: "易错提醒" }, "开方要非负"), box("tips", { label: "解题技巧" }, "先化简"), box("odd", { label: "阅读材料" }, "一段材料"));
    const result = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "色带")!);
    const refs = Object.fromEntries(result.content.content.filter((node): node is ChalkLeeBoxNode => node.type === "box").map(node => [node.attrs.id, node.attrs.styleRef ?? null]));
    expect(refs).toEqual({ warn: "box.note", tips: "box.method", odd: null });
    expect(valid(result)).toEqual([]);
  });

  it("does not number headings twice: one numbered by hand keeps its own numbers", () => {
    let next = 0;
    const heading = (value: string) => ({ type: "heading" as const, attrs: { id: `h_${++next}`, level: 2 as const }, content: [{ type: "text" as const, text: value }] });
    const numbered: ChalkLeeLayout = { name: "带编号", headingNumbering: { style: "chinese", fromLevel: 2 } };
    const byHand = createEmptyChalkLeeDocument("讲义", () => `node_${++next}`);
    byHand.content.content.push(heading("一、知识回顾"), heading("二、典型例题"));
    expect(applyChalkLeeLayout(byHand, numbered).appearance.headingNumbering).toBeUndefined();
    const plain = createEmptyChalkLeeDocument("讲义", () => `node_${++next}`);
    plain.content.content.push(heading("知识回顾"), heading("典型例题"));
    expect(applyChalkLeeLayout(plain, numbered).appearance.headingNumbering).toEqual({ style: "chinese", fromLevel: 2 });
    // A layout without numbering leaves the document's as it is.
    plain.appearance.headingNumbering = { style: "decimal", fromLevel: 2 };
    expect(applyChalkLeeLayout(plain, CHALKLEE_BUILTIN_LAYOUTS[0]).appearance.headingNumbering).toEqual({ style: "decimal", fromLevel: 2 });
  });

  it("brings a template's table look and leaves a document's own where the template has none", () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.tableStyle = { look: "stripes" };
    expect(chalkLeeLayoutFromDocument(document, "斑马表").tableStyle).toEqual({ look: "stripes" });
    expect(applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS[0]).appearance.tableStyle).toEqual({ look: "stripes" });
    expect(applyChalkLeeLayout(document, { name: "三线表", tableStyle: { look: "threeLine" } }).appearance.tableStyle).toEqual({ look: "threeLine" });
  });

  it("takes off only the numbers automatic numbering replaces", () => {
    expect(["一、知识回顾", "（一）定义", "(二) 性质", "1. 集合", "1.2 定义", "3 函数"].map(text => text.slice(chalkLeeHandNumberLength(text))))
      .toEqual(["知识回顾", "定义", "性质", "集合", "定义", "函数"]);
    expect(["第三章 函数", "2024年中考复习", "一次函数", "十分重要的方法"].map(chalkLeeHandNumberLength)).toEqual([0, 0, 0, 0]);
  });

  it("ships layouts that pass the document checks", () => {
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) expect([layout.name, valid(applyChalkLeeLayout(handout(), layout))]).toEqual([layout.name, []]);
  });

  it("matches classes by which they are when a template is taken, keeps the document's own, and joins one printing alike", () => {
    const question = (id: string, category: number) => ({ type: "question", attrs: { id, number: { mode: "auto" }, category },
      content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [text(`${id}_p`, "计算。")] }] });
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance = { ...document.appearance, styles: { version: 1, paragraphs: {
      "q.3.stem": { id: "q.3.stem", name: "三类题的题干", look: { color: "#aa0000" } }, "q.4": { id: "q.4", name: "四类题", look: { fontWeight: "bold" } }
    }, categories: { 3: { label: "练" }, 4: { label: "跟踪训练" }, 5: { label: "巩" } } } };
    document.content.content = [question("a", 2), question("b", 3), question("c", 4), question("d", 5)] as never;
    const template: ChalkLeeLayout = { ...CHALKLEE_BUILTIN_LAYOUTS[0], name: "同事的模板", styles: { version: 1, paragraphs: {}, categories: { 2: { label: "例题" }, 3: { label: "巩" } } } };
    const taken = applyChalkLeeLayout(document, template);
    const kinds = (taken.content.content as ChalkLeeQuestionNode[]).map(node => node.attrs.category);
    // 二类 and 三类 take what the template sets of them, so 练 prints 巩 now; 四类, which the template does not have,
    // stays the document's 跟踪训练; the document's own 巩 joins the template's. A template that sets only classes
    // leaves the paragraphs' looks as they were.
    expect(kinds).toEqual([2, 3, 4, 3]);
    expect(taken.appearance.styles?.categories).toEqual({ 2: { label: "例题" }, 3: { label: "巩" }, 4: { label: "跟踪训练" } });
    expect(Object.keys(taken.appearance.styles?.paragraphs ?? {})).toEqual(["q.3.stem", "q.4"]);
    expect(valid(taken)).toEqual([]);
    // One with looks of its own replaces the document's: 三类 looks as the template's now.
    const full = applyChalkLeeLayout(document, { ...template, styles: { ...template.styles!, paragraphs: { body: { id: "body", name: "正文", look: { fontSizePt: 11 } } } } });
    expect(Object.keys(full.appearance.styles?.paragraphs ?? {})).toEqual(["body", "q.4"]);
    // A built-in template draws 二类、三类 in its frames and keeps their numbers; a frame its look does not have goes.
    const framed = applyChalkLeeLayout(document, CHALKLEE_BUILTIN_LAYOUTS.find(item => item.boxStyles?.["box.practice"])!);
    expect(framed.appearance.styles?.categories?.[2]).toEqual({ boxStyleRef: "box.example" });
    expect(framed.appearance.styles?.categories?.[3]).toEqual({ label: "练", boxStyleRef: "box.practice" });
    expect(Object.keys(framed.appearance.styles?.paragraphs ?? {})).toEqual(["q.3.stem", "q.4"]);
    expect(applyChalkLeeLayout(framed, CHALKLEE_BUILTIN_LAYOUTS[0]).appearance.styles?.categories?.[3]).toEqual({ label: "练" });
    // A template without styles of its own leaves the document its classes.
    const plain = applyChalkLeeLayout(document, { ...template, styles: undefined });
    expect(plain.appearance.styles?.categories).toEqual(document.appearance.styles?.categories);
    expect(Object.keys(plain.appearance.styles?.paragraphs ?? {})).toEqual(["q.3.stem", "q.4"]);
  });
});
