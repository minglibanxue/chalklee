import { describe, expect, it } from "vitest";
import { chalkLeeCategoryName, chalkLeeCategoryNumbering, chalkLeeSchemaErrors, type ChalkLeeDocument } from "@chalklee/format";
import { createQuestionTemplate } from "../../renderer/src/editor/editing";
import { assertImportDocument } from "../conversion/importDocument";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../document/builtinLayouts";
import { chalkLeeCurrentHeadingLevelPreset, chalkLeeCurrentHeadingPreset } from "../document/headingPresets";
import { applyChalkLeeLayout, chalkLeeLayoutFromDocument } from "../document/layouts";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { chalkLeeClassSolutionPreset, chalkLeeCurrentSolutionPreset } from "../document/solutionPresets";
import { patchAgentDesign } from "./design";
import { updateAgentBlocks } from "./documentEditing";
import { patchAgentQuestions } from "./editing";
import { agentBlockKinds, agentDecorationsOn, agentDesignedLooks } from "./looks";

const template = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "斜标")!;

it("changes the design of part numbers separately and brings saved designs to another paper with a template", () => {
  const main = { style: "comma", color: "#164854", subFrame: "line", subGapPt: 12, subIndent: true } as const;
  const initial = patchAgentDesign(handout(), { questionNumbering: { ...main, subStyle: "dot", subLook: "rounded" } });
  const draw = (background: string) => `[data-chalklee-subquestions] { --design-number-background: ${background}; --design-number-radius: 3pt; }`;
  const drawn = patchAgentDesign(initial, { appendCss: draw("#e6f7ff") });
  expect(drawn.appearance.questionNumbering).toEqual({ ...main, subStyle: "dot" });
  const badge = patchAgentDesign(drawn, { questionNumbering: { subLook: "disc", subFontWeight: "normal" } });
  expect(badge.appearance.questionNumbering).toEqual({ ...main, subStyle: "dot", subLook: "disc", subFontWeight: "normal" });
  expect(badge.appearance.design).toBeUndefined();
  const second = patchAgentDesign(badge, { appendCss: draw("#eeeaff") });
  const text = patchAgentDesign(second, { questionNumbering: { subLook: "text" } });
  expect(chalkLeeSchemaErrors(text)).toEqual([]);
  const applied = applyChalkLeeLayout(handout(), chalkLeeLayoutFromDocument(text, "小题"));
  const names = agentDesignedLooks(applied, ["subNumbers"]).subNumbers.map(look => look.name);
  expect(names).toEqual(["本文档 1", "本文档 2"]);
  const back = patchAgentDesign(applied, { questionNumbering: { subLook: "本文档 1", subGapPt: 6 } });
  expect(back.appearance.questionNumbering).toEqual({ ...main, subStyle: "dot", subGapPt: 6 });
  expect(back.appearance.design?.css).toContain("#e6f7ff");
  expect(back.appearance.design?.css).not.toContain("#eeeaff");
  expect(chalkLeeSchemaErrors(back)).toEqual([]);
  expect(patchAgentDesign(badge, { questionNumbering: "圆圈" }).appearance.questionNumbering)
    .toMatchObject({ subLook: "disc", subStyle: "dot", subFrame: "line", subGapPt: 12 });
});
const question = (id: string, category?: number) => { const node = createQuestionTemplate("free-response"); Object.assign(node.attrs!, { id }, category ? { category } : {}); return node; };
function handout(): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("讲义");
  document.content.content = [
    { type: "heading", attrs: { id: "h_1", level: 2 }, content: [{ type: "text", text: "一、要点梳理" }] },
    { type: "box", attrs: { id: "box_1", kind: "方法" }, content: [{ type: "paragraph", attrs: { id: "p_1" }, content: [{ type: "text", text: "先化简" }] }] },
    { type: "box", attrs: { id: "box_2", kind: "方法" }, content: [{ type: "paragraph", attrs: { id: "p_2" }, content: [{ type: "text", text: "再代入" }] }] },
    { type: "heading", attrs: { id: "h_2", level: 2 }, content: [{ type: "text", text: "二、例题精讲" }] },
    question("q_1", 2), question("q_2", 2), question("q_3")
  ] as never;
  return document;
}
const nodeOf = (document: ChalkLeeDocument, id: string) => {
  let found: any;
  const visit = (node: any) => { if (node.attrs?.id === id) found ??= node; for (const child of node.content ?? []) visit(child); };
  visit(document.content);
  return found;
};

describe("a heading level's style", () => {
  it("takes the place of what every heading of the level carries alike, and leaves one formatted apart", () => {
    const document = handout(), marks = [{ type: "textStyle", attrs: { fontSizePt: 16, color: "#c00000" } }];
    Object.assign(nodeOf(document, "h_1"), { attrs: { id: "h_1", level: 2, textAlign: "center", lineHeight: 1.95 }, content: [{ type: "text", text: "一", marks }] });
    Object.assign(nodeOf(document, "h_2"), { attrs: { id: "h_2", level: 2, textAlign: "center", lineHeight: 1.5 }, content: [{ type: "text", text: "二", marks }] });
    const next = patchAgentDesign(document, { paragraphStyles: { h2: { textAlign: "right", lineHeight: 2, fontSizePt: 14 } } });
    expect(nodeOf(next, "h_1").attrs).toEqual({ id: "h_1", level: 2, lineHeight: 1.95 });
    expect(nodeOf(next, "h_2").attrs).toEqual({ id: "h_2", level: 2, lineHeight: 1.5 });
    expect(nodeOf(next, "h_1").content[0].marks).toEqual([{ type: "textStyle", attrs: { color: "#c00000" } }]);
  });
});

describe("built-in looks by name", () => {
  it("gives headings a look, one level another, and a level a colour of its own", () => {
    const all = patchAgentDesign(handout(), { headingLook: "胶囊" });
    expect(chalkLeeCurrentHeadingPreset(all.appearance.design?.css)?.name).toBe("胶囊");
    const one = patchAgentDesign(all, { headingLook: { h2: { look: "双线", color: "#1565c0" } } });
    expect(chalkLeeCurrentHeadingLevelPreset(one.appearance.design?.css, 2)?.name).toBe("双线");
    expect(chalkLeeCurrentHeadingLevelPreset(one.appearance.design?.css, 3)?.name).not.toBe("双线");
    expect(one.appearance.design?.css).toContain("#1565c0");
    expect(() => patchAgentDesign(handout(), { headingLook: "好看一点" })).toThrow("胶囊");
  });

  it("gives answers a look, for the document or one kind of question", () => {
    const names = ["标签"].map(name => patchAgentDesign(handout(), { solutionLook: name }));
    expect(chalkLeeCurrentSolutionPreset(names[0].appearance.design?.css)?.name).toBe("标签");
    const kind = patchAgentDesign(handout(), { classes: { 2: { solutionLook: "标签" } } });
    expect(chalkLeeClassSolutionPreset(kind.appearance.design?.css, 2)).toMatchObject({ name: "标签" });
    expect(chalkLeeClassSolutionPreset(kind.appearance.design?.css, 3)).toBe("document");
    expect(chalkLeeClassSolutionPreset(patchAgentDesign(kind, { classes: { 2: { solutionLook: null } } }).appearance.design?.css, 2)).toBe("document");
  });

  it("puts decorations on, sets and takes them off, leaving what was drawn by hand and a teacher's picture", () => {
    const base = handout();
    base.appearance.pageDecorations = [{ place: "content", pages: "all", svg: "<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"100%\" height=\"100%\" fill=\"none\" stroke=\"#ccc\"/></svg>" }];
    const on = patchAgentDesign(base, { decorations: { 角线: true, 点阵: { opacity: .5, pages: "first" } } });
    expect(agentDecorationsOn(on)).toEqual(expect.arrayContaining([expect.objectContaining({ name: "角线" }), expect.objectContaining({ name: "点阵", pages: "first", opacity: .5 })]));
    const hidden = patchAgentDesign(on, { hidePageDecorations: true });
    expect(hidden.appearance.hidePageDecorations).toBe(true);
    expect(hidden.appearance.pageDecorations).toEqual(on.appearance.pageDecorations);
    expect(patchAgentDesign(hidden, { hidePageDecorations: false }).appearance).toEqual(on.appearance);
    const redrawn = patchAgentDesign(on, { pageDecorations: null });
    expect(agentDecorationsOn(redrawn)).toHaveLength(2);
    expect(redrawn.appearance.pageDecorations).toHaveLength(2);
    expect(agentDecorationsOn(patchAgentDesign(on, { decorations: { 角线: false } })).map(item => item.name)).toEqual(["点阵", "图案"]);
    expect(() => patchAgentDesign(base, { decorations: { 图片1: false } })).toThrow("图片1");
    const faded = patchAgentDesign(base, { decorations: { 图案: { opacity: .4, pages: "rest" } } });
    expect(agentDecorationsOn(faded)).toEqual([expect.objectContaining({ name: "图案", opacity: .4, pages: "rest" })]);
    expect(patchAgentDesign(faded, { decorations: { 图案: false } }).appearance.pageDecorations).toBeUndefined();
    const notes = patchAgentDesign(base, { decorations: { 笔记栏: true } });
    expect(notes.appearance.page.marginsPt.right).toBeGreaterThan(base.appearance.page.marginsPt.right);
    expect(patchAgentDesign(notes, { decorations: { 笔记栏: false } }).appearance.page).toEqual(base.appearance.page);
  });
});

describe("a drawing with a side for each page of a book", () => {
  const ring = (x: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 700"><circle cx="${x}" cy="680" r="12" fill="none" stroke="#c25e00"/></svg>`;

  it("is written, listed, changed and taken off as one", () => {
    const drawn = patchAgentDesign(handout(), { pageDecorations: [{ place: "page", name: "页码圆圈", svg: ring(460), evenSvg: ring(40) }] });
    expect(drawn.appearance.pageDecorations?.map(item => item.pages)).toEqual(["odd", "even"]);
    expect(agentDecorationsOn(drawn)).toEqual([{ index: 0, name: "页码圆圈", opacity: 1, pages: "all", color: "#c25e00", even: "same" }]);
    const blue = patchAgentDesign(drawn, { decorations: { 页码圆圈: { color: "#0d74ce", opacity: .5 } } }).appearance.pageDecorations!;
    expect(blue).toHaveLength(2);
    for (const side of blue) { expect(side.svg).toContain("#0d74ce"); expect(side.svg).toContain('opacity="0.5"'); }
    expect(patchAgentDesign(drawn, { decorations: { 页码圆圈: false } }).appearance.pageDecorations).toBeUndefined();
  });
});

describe("the document's own looks", () => {
  const css = `/* chalklee-headings: custom */
h2 { border-left: 4pt solid #c25e00; }
/* end chalklee-headings */
[data-chalklee-category="2"] { --design-number-background: #c25e00; --design-number-color: #fff; }`;

  it("take a heading's settings away with them and bring them back", () => {
    const start = patchAgentDesign(handout(), { design: { css }, paragraphStyles: { h2: { fontSizePt: 22, number: { color: "#ff0080" } } } });
    const changed = patchAgentDesign(start, { headingLook: { h2: "双线" }, paragraphStyles: { h2: { textAlign: "center" } } });
    // The new look is sized as it was drawn, with what the same call sets over it.
    expect(changed.appearance.styles?.paragraphs.h2.look).toEqual({ textAlign: "center" });
    const back = patchAgentDesign(changed, { headingLook: { h2: "本文档" } });
    expect(back.appearance.styles?.paragraphs.h2.look).toEqual({ fontSizePt: 22, number: { color: "#ff0080" } });
  });

  it("are put away by a look chosen by name and drawn again by theirs", () => {
    const start = patchAgentDesign(handout(), { design: { css } });
    const changed = patchAgentDesign(start, { headingLook: { h2: "双线" }, classes: { "2": { numberLook: "pill" } } });
    expect(changed.appearance.designedLooks?.map(look => look.for)).toEqual(["h2", "number.2"]);
    expect(changed.appearance.design?.css).not.toContain("--design-number-");
    expect(agentDesignedLooks(changed, ["h2", "h3"])).toMatchObject({ h2: [{ name: "本文档", current: false }] });
    const back = patchAgentDesign(changed, { headingLook: { h2: "本文档" }, classes: { "2": { numberLook: "document" } } });
    expect(back.appearance.design?.css).toContain("4pt solid #c25e00");
    expect(back.appearance.design?.css).toContain("--design-number-background: #c25e00");
    expect(back.appearance.styles?.categories?.["2"]?.numberLook).toBeUndefined();
    expect(() => patchAgentDesign(handout(), { headingLook: { h2: "本文档" } })).toThrow("没有自己设计过");
  });

  it("are drawn over the number look given in the same change", () => {
    const both = patchAgentDesign(handout(), { design: { css }, classes: { "2": { numberLook: "filled" } } });
    expect(both.appearance.design?.css).toContain("--design-number-background");
    expect(both.appearance.designedLooks).toBeUndefined();
  });
});

describe("what the panel sets for the whole paper", () => {
  const patch = {
    strongStyle: { color: "#ff0080", fontFamilies: ["KaiTi"] }, mathFont: "text", mathLine: "text", answersInStem: { color: "#000000", fontWeight: "normal" },
    solutionLabels: { analysis: "解：", place: "number", words: { color: "#ff0000", fontSizePt: 10.5, fontWeight: "normal" } },
    questionNumbering: { slotPt: 40, subIndent: true, subFontWeight: "normal", subFrame: "none", subGapPt: 0 }, tableStyle: { outline: false, cellPaddingPt: 1.5 },
    classes: { 2: { numberWords: { fontSizePt: 12, italic: true }, solutionFill: "#fde9d9", solutionSpacePt: 0 } }
  } as const;
  it("is written by ChalkLee AI as the panel writes it, and kept by a template made from the paper", () => {
    const next = patchAgentDesign(handout(), patch as never);
    expect(chalkLeeSchemaErrors(next)).toEqual([]);
    expect(next.appearance).toMatchObject({ mathFont: "text", mathLine: "text", answersInStem: patch.answersInStem, solutionLabels: patch.solutionLabels, questionNumbering: patch.questionNumbering, tableStyle: { outline: false, cellPaddingPt: 1.5 } });
    expect(next.appearance.styles).toMatchObject({ strong: { color: "#ff0080", fontFamilies: ["KaiTi"] }, categories: { 2: { words: { fontSizePt: 12, italic: true }, solutionFill: "#fde9d9", solutionSpacePt: 0 } } });
    const taken = applyChalkLeeLayout(handout(), chalkLeeLayoutFromDocument(next, "讲义"));
    expect(chalkLeeSchemaErrors(taken)).toEqual([]);
    expect(taken.appearance).toMatchObject({ mathFont: "text", mathLine: "text", solutionLabels: next.appearance.solutionLabels, questionNumbering: next.appearance.questionNumbering, tableStyle: next.appearance.tableStyle });
    expect(taken.appearance.styles?.strong).toEqual(next.appearance.styles?.strong);
    expect(taken.appearance.styles?.categories?.["2"]).toMatchObject({ words: { fontSizePt: 12, italic: true }, solutionFill: "#fde9d9", solutionSpacePt: 0 });
  });

  it("changes one thing with the rest left as it was, and goes back", () => {
    const next = patchAgentDesign(patchAgentDesign(handout(), patch as never), { strongStyle: { color: null }, questionNumbering: "圆圈", answersInStem: { fontWeight: "bold" }, solutionLabels: { analysis: null, words: { fontSizePt: null } }, classes: { 2: { numberWords: { italic: null } } } });
    expect(next.appearance.styles?.strong).toEqual({ fontFamilies: ["KaiTi"] });
    expect(next.appearance.questionNumbering).toMatchObject({ style: "circle", slotPt: 40, subIndent: true, subFontWeight: "normal", subFrame: "none", subGapPt: 0 });
    const reset = patchAgentDesign(next, { questionNumbering: { subFrame: null, subGapPt: null } });
    expect(reset.appearance.questionNumbering).toMatchObject({ style: "circle", slotPt: 40, subIndent: true });
    expect(reset.appearance.questionNumbering).not.toHaveProperty("subGapPt");
    expect(reset.appearance.questionNumbering).not.toHaveProperty("subFrame");
    expect(next.appearance.answersInStem).toEqual({ color: "#000000" });
    expect(next.appearance.solutionLabels).toEqual({ place: "number", words: { color: "#ff0000", fontWeight: "normal" } });
    expect(next.appearance.styles?.categories?.["2"]?.words).toEqual({ fontSizePt: 12 });
    const back = patchAgentDesign(next, { strongStyle: null, mathFont: "own", mathLine: "own", questionNumbering: null, solutionLabels: null, tableStyle: null, classes: { 2: { numberWords: null, solutionFill: null } } });
    expect(back.appearance).not.toHaveProperty("mathFont");
    expect(back.appearance).not.toHaveProperty("mathLine");
    expect(back.appearance).not.toHaveProperty("solutionLabels");
    expect(back.appearance.styles?.strong).toBeUndefined();
    expect(back.appearance.styles?.categories?.["2"]?.words).toBeUndefined();
  });
});

describe("paper sizes by name", () => {
  it("keeps a size the format has no name for, and goes back to A4 without it", () => {
    const large = patchAgentDesign(handout(), { page: { size: "8开" } });
    expect(large.appearance.page.size).toBe("custom");
    expect(large.appearance.page.widthPt).toBeGreaterThan(700);
    const back = patchAgentDesign(large, { page: { size: "A4" } });
    expect(back.appearance.page).toMatchObject({ size: "A4", marginsPt: handout().appearance.page.marginsPt });
    expect(back.appearance.page).not.toHaveProperty("widthPt");
    expect(() => patchAgentDesign(handout(), { page: { size: "信纸" } })).toThrow("16开");
  });
});

describe("heading numbers", () => {
  it("take the place of the ones typed", () => {
    const next = patchAgentDesign(handout(), { headingNumbering: { style: "chinese" } });
    expect(nodeOf(next, "h_1").content[0].text).toBe("要点梳理");
    expect(nodeOf(next, "h_2").content[0].text).toBe("例题精讲");
  });
});

describe("kinds of question", () => {
  it("take a class of the template whole, keeping their name and prefix", () => {
    const before = chalkLeeCategoryNumbering(handout().appearance.styles, 2);
    const next = patchAgentDesign(handout(), { classes: { 2: { look: "三类" } }, template });
    expect(chalkLeeCategoryName(next.appearance.styles, 2)).toBe("例题");
    expect(chalkLeeCategoryNumbering(next.appearance.styles, 2)?.label).toBe(before?.label);
    expect(next.appearance.styles?.categories?.["2"]).toMatchObject({ numberLook: template.styles!.categories!["3"].numberLook });
    expect(() => patchAgentDesign(handout(), { classes: { 2: { look: "九类" } }, template })).toThrow("一类");
    expect(() => assertImportDocument(next)).not.toThrow();
  });

  it("are renamed with the prefix that was their name, never to one the document has", () => {
    const next = patchAgentDesign(handout(), { classes: { 3: { name: "跟踪训练" } } });
    expect(chalkLeeCategoryName(next.appearance.styles, 3)).toBe("跟踪训练");
    expect(() => patchAgentDesign(next, { classes: { 2: { name: "跟踪训练" } } })).toThrow("已经有");
    expect(() => patchAgentDesign(next, { classes: { 1: { name: "习题" } } })).toThrow("普通题");
  });

  it("give their questions back to 普通题 when taken off", () => {
    const next = patchAgentDesign(handout(), { classes: { 2: { remove: true } } });
    expect(nodeOf(next, "q_1").attrs.category).toBeUndefined();
    expect(nodeOf(next, "q_1").content).toEqual(nodeOf(handout(), "q_1").content.map((node: any) => expect.objectContaining({ type: node.type })));
  });

  it("lay out their own options, the rest as they were", () => {
    const choices = handout();
    choices.content.content = [2, undefined].map((category, index) => { const node = createQuestionTemplate("single-choice"); Object.assign(node.attrs!, { id: `c_${index}` }, category ? { category } : {}); return node; }) as never;
    const next = patchAgentDesign(choices, { classes: { 2: { optionLayout: "two-column" } } });
    expect(JSON.stringify(nodeOf(next, "c_0"))).not.toBe(JSON.stringify(nodeOf(choices, "c_0")));
    expect(nodeOf(next, "c_1")).toEqual(nodeOf(choices, "c_1"));
  });

  it("leave the other kinds alone when 普通题 is set apart", () => {
    const apart = patchAgentDesign(handout(), { paragraphStyles: { "q.1": { color: "#1565c0" } } });
    expect(apart.appearance.styles?.paragraphs["q.1"]?.look.color).toBe("#1565c0");
    expect(apart.appearance.styles?.paragraphs["q.2"]?.look.color).toBeUndefined();
  });

  it("rename a special paragraph", () => {
    const next = patchAgentDesign(handout(), { paragraphStyles: { "role.note": { name: "提示", color: "#5f6368" } } });
    expect(next.appearance.styles?.paragraphs["role.note"]).toMatchObject({ name: "提示", look: { color: "#5f6368" } });
    expect(patchAgentDesign(next, { paragraphStyles: { "role.note": { name: null, color: null } } }).appearance.styles?.paragraphs["role.note"]).toBeUndefined();
    expect(() => patchAgentDesign(handout(), { paragraphStyles: { h2: { name: "章" } } })).toThrow("role.");
  });
});

describe("kinds of knowledge", () => {
  it("take a style whole, but for the one changed alone", () => {
    const styled = patchAgentDesign(handout(), { kinds: { 方法: "方格纸" } });
    expect(nodeOf(styled, "box_1").attrs.styleRef).toBe(nodeOf(styled, "box_2").attrs.styleRef);
    const alone = updateAgentBlocks(styled, [{ id: "box_2", style: "便签" }]).document;
    expect(nodeOf(alone, "box_2").attrs.ownStyle).toBe(true);
    expect(nodeOf(alone, "box_1")).toEqual(nodeOf(styled, "box_1"));
    const again = patchAgentDesign(alone, { kinds: { 方法: "方格纸" } });
    expect(nodeOf(again, "box_2")).toEqual(nodeOf(alone, "box_2"));
    expect(agentBlockKinds(again).map(kind => kind.name)).toContain("方法");
    const back = updateAgentBlocks(again, [{ id: "box_2", style: null }]).document;
    expect(nodeOf(back, "box_2").attrs.ownStyle).toBeUndefined();
    expect(nodeOf(back, "box_2").attrs.styleRef).toBe(nodeOf(back, "box_1").attrs.styleRef);
    expect(() => patchAgentDesign(handout(), { kinds: { 口诀: "方格纸" } })).toThrow("口诀");
  });
});

describe("one place alone", () => {
  it("draws one question its own way and back, the others of its kind as they were", () => {
    const before = handout();
    const next = patchAgentQuestions(before, [{ questionId: "q_1", patch: { look: { frame: "方格纸", numberLook: "pill", color: "#1565c0", spaceBeforePt: 18, text: { fontSizePt: 12 } } } }]);
    expect(nodeOf(next, "q_1").attrs.ownLook).toMatchObject({ numberLook: "pill", color: "#1565c0", spaceBeforePt: 18, text: { fontSizePt: 12 } });
    expect(next.appearance.boxStyles?.[nodeOf(next, "q_1").attrs.ownLook.boxStyleRef]).toBeDefined();
    expect(nodeOf(next, "q_2")).toEqual(nodeOf(before, "q_2"));
    expect(() => assertImportDocument(next)).not.toThrow();
    const plain = patchAgentQuestions(next, [{ questionId: "q_1", patch: { look: { frame: false, text: null } } }]);
    expect(nodeOf(plain, "q_1").attrs.ownLook).toMatchObject({ boxStyleRef: "", numberLook: "pill" });
    expect(nodeOf(plain, "q_1").attrs.ownLook).not.toHaveProperty("text");
    expect(nodeOf(patchAgentQuestions(plain, [{ questionId: "q_1", patch: { look: null } }]), "q_1")).toEqual(nodeOf(before, "q_1"));
  });

  it("draws one question as a class of the template is", () => {
    const next = patchAgentQuestions(handout(), [{ questionId: "q_3", patch: { look: { style: "三类" } } }], undefined, template);
    expect(nodeOf(next, "q_3").attrs.ownLook).toMatchObject({ numberLook: template.styles!.categories!["3"].numberLook });
    expect(nodeOf(next, "q_3").attrs.category).toBeUndefined();
    expect(() => assertImportDocument(next)).not.toThrow();
  });

  it("formats one heading or a line in a box, words kept, and back", () => {
    const before = handout();
    const next = updateAgentBlocks(before, [{ id: "h_1", look: { textAlign: "center", color: "#c62828", fontSizePt: 18 } }, { id: "p_1", look: { fontWeight: "bold" } }]).document;
    expect(nodeOf(next, "h_1")).toMatchObject({ attrs: { textAlign: "center" }, content: [{ text: "一、要点梳理", marks: [{ type: "textStyle", attrs: { color: "#c62828", fontSizePt: 18 } }] }] });
    expect(nodeOf(next, "p_1").content[0].marks).toContainEqual({ type: "bold" });
    expect(nodeOf(next, "h_2")).toEqual(nodeOf(before, "h_2"));
    expect(() => assertImportDocument(next)).not.toThrow();
    expect(updateAgentBlocks(next, [{ id: "h_1", look: null }, { id: "p_1", look: null }]).document.content).toEqual(before.content);
    expect(() => updateAgentBlocks(before, [{ id: "q_1", look: { color: "#c62828" } }])).toThrow("question_update");
  });

  it("writes 首行缩进 2 字符 as characters in a kind's style, with points beside them, and as points in one paragraph", () => {
    const before = handout();
    before.appearance.body.fontSizePt = 12;
    const next = patchAgentDesign(before, { paragraphStyles: { body: { firstLineIndentChars: 2 } }, boxStyles: { "box.own": { frame: { label: "方法" }, text: { fontSizePt: 10, firstLineIndentChars: 0, indentLeftChars: 1 } } } });
    expect(next.appearance.styles?.paragraphs.body.look).toEqual({ firstLineIndentChars: 2, firstLineIndentPt: 24 });
    expect(next.appearance.boxStyles?.["box.own"].text).toEqual({ fontSizePt: 10, firstLineIndentChars: 0, firstLineIndentPt: 0, indentLeftChars: 1, indentLeftPt: 10 });
    const one = updateAgentBlocks(before, [{ id: "p_1", look: { firstLineIndentChars: 2, fontSizePt: 14 } }]).document;
    expect(nodeOf(one, "p_1").attrs).toMatchObject({ firstLineIndentPt: 28, firstLineIndentChars: 2 });
    // Said in points afterwards, it is the points that count.
    expect(nodeOf(updateAgentBlocks(one, [{ id: "p_1", look: { firstLineIndentPt: 12 } }]).document, "p_1").attrs).not.toHaveProperty("firstLineIndentChars");
    for (const document of [next, one]) expect(() => assertImportDocument(document)).not.toThrow();
  });
});
