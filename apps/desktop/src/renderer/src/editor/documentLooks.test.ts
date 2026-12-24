import { chalkLeeWithPaperMarks } from "../../../shared/document/paperMarks";
import { getSchema, type JSONContent } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorState } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { compileChalkLeeDesign, compileChalkLeeDesignStyles, type ChalkLeeDocument } from "@chalklee/format";
import { CHALKLEE_HEADING_PRESETS, chalkLeeCurrentHeadingPreset, chalkLeeDesignWithHeadingLevelLook, chalkLeeDesignWithHeadingPreset, chalkLeeHeadingLevelDeclarations } from "../../../shared/document/headingPresets";
import { chalkLeeExtensions } from "./editorSchema";
import { CHALKLEE_BUILTIN_LAYOUTS, applyChalkLeeLayout, chalkLeeLayoutFromDocument } from "../../../shared/document/layouts";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { CHALKLEE_PALETTES, chalkLeeDocumentInPalette } from "../../../shared/document/palettes";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeCurrentLayoutName, chalkLeeHeadingLevelLookOf, chalkLeeHeadingLevelLookTransaction, chalkLeeLayoutLookPreview, chalkLeeLayoutTransaction, chalkLeeLooksLike, chalkLeePaletteTransaction } from "./documentLooks";
import { chalkLeeAgentDocumentTransaction } from "./agentTransaction";
import { chalkLeeContentForLayout, createQuestionGroupTemplate, createQuestionTemplate } from "./editing";
import { prepareEditorContent, prepareInsertedEditorContent } from "./editorContent";
import { projectChalkLeeGroupSolutions } from "./groupSolutionContent";

const schema = getSchema(chalkLeeExtensions);
const text = (value: string, marks: unknown[] = []) => ({ type: "text", text: value, ...(marks.length ? { marks } : {}) });
const heading = (id: string, level: number, content: unknown[], attrs: Record<string, unknown> = {}) => ({ type: "heading", attrs: { id, level, ...attrs }, content });
const red = { type: "textStyle", attrs: { color: "#c00000", fontSizePt: 14 } };

function state(content: unknown[], css = "") {
  const doc = schema.nodeFromJSON({ type: "doc", attrs: { runtimeDesign: css ? { css } : null }, content });
  return EditorState.create({ schema, doc });
}

describe("heading presets", () => {
  it("can all be measured one range at a time", () => {
    for (const preset of CHALKLEE_HEADING_PRESETS)
      expect(compileChalkLeeDesignStyles(chalkLeeDesignWithHeadingPreset("", preset), "scope").measurementCss, preset.id).not.toBeNull();
  });

  it("give way, as a whole, to the block ChalkLee AI designs headings in, which is none of them", () => {
    const custom = `p { color: #333; }\n/* chalklee-headings: custom */\nh2 { color: #ad5700; }\nh2 em { background: #ffefd6; }\n/* end chalklee-headings */`;
    expect(chalkLeeCurrentHeadingPreset(custom)).toBeNull();
    const band = chalkLeeDesignWithHeadingPreset(custom, CHALKLEE_HEADING_PRESETS[2]);
    expect(band).not.toContain("#ad5700");
    expect(band).not.toContain("#ffefd6");
    expect(band).toContain("p { color: #333; }");
    expect(chalkLeeCurrentHeadingPreset(band)?.id).toBe(CHALKLEE_HEADING_PRESETS[2].id);
  });
});

describe("one heading's formatting for every heading of its level", () => {
  it("keeps the level's face for the script a newly chosen face is not for", () => {
    const kaiti = chalkLeeDesignWithHeadingLevelLook(undefined, 2, { fontFamily: "Kaiti SC, KaiTi, STKaiti, serif" });
    const arial = chalkLeeDesignWithHeadingLevelLook(kaiti, 2, { fontFamily: "Arial, Liberation Sans, sans-serif" });
    expect(chalkLeeHeadingLevelDeclarations(arial, 2).get("font-family")).toBe("Arial, Liberation Sans, Kaiti SC, KaiTi, STKaiti, serif");
    // Text inside such a heading set in one script's face keeps the heading's face for the other.
    expect(compileChalkLeeDesign(kaiti, "doc")).toContain("--chalklee-chinese-font: Kaiti SC, KaiTi, STKaiti, serif;");
  });

  it("reads only what covers the whole heading", () => {
    const whole = schema.nodeFromJSON(heading("a", 2, [text("一、", [red, { type: "italic" }]), text("函数", [red, { type: "italic" }])], { textAlign: "center" }));
    expect(chalkLeeHeadingLevelLookOf(whole)).toEqual({ color: "#c00000", fontSizePt: 14, italic: true, textAlign: "center" });
    const part = schema.nodeFromJSON(heading("b", 2, [text("函数的"), text("单调性", [red])]));
    expect(chalkLeeHeadingLevelLookOf(part)).toBeNull();
  });

  it("moves the look into the CSS and takes the same formatting off the level's headings", () => {
    const start = state([
      heading("a", 2, [text("一、函数", [red])]),
      { type: "paragraph", attrs: { id: "p" }, content: [text("正文", [red])] },
      heading("b", 2, [text("二、导数的"), text("应用", [{ type: "textStyle", attrs: { color: "#1d4f91" } }])]),
      heading("c", 3, [text("1. 定义", [red])])
    ]);
    const look = chalkLeeHeadingLevelLookOf(start.doc.child(0))!;
    const { transaction, headings } = chalkLeeHeadingLevelLookTransaction(start, 2, look);
    const next = start.apply(transaction);
    expect(headings).toBe(2);
    const css = (next.doc.attrs.runtimeDesign as { css: string }).css;
    expect(css).toContain("h2 { color: #c00000; font-size: 14pt; }");
    expect(() => compileChalkLeeDesign(css, "scope")).not.toThrow();
    // The heading's own formatting is gone; a word set apart in another heading, the body and level 3 keep theirs.
    expect(next.doc.child(0).firstChild!.marks).toEqual([]);
    expect(next.doc.child(2).lastChild!.marks.map(mark => mark.attrs.color)).toEqual(["#1d4f91"]);
    expect(next.doc.child(1).firstChild!.marks.length).toBe(1);
    expect(next.doc.child(3).firstChild!.marks.length).toBe(1);
  });

  it("keeps what an earlier look set and gives way to a heading preset", () => {
    const start = state([heading("a", 2, [text("一、函数", [{ type: "bold" }])]), heading("b", 2, [text("二、导数")])],
      "/* chalklee-heading-level: 2 */\nh2 { color: #c00000; }\n/* end chalklee-heading-level */\n");
    const next = start.apply(chalkLeeHeadingLevelLookTransaction(start, 2, { fontSizePt: 15 }).transaction);
    const css = (next.doc.attrs.runtimeDesign as { css: string }).css;
    expect(css.match(/chalklee-heading-level: 2/g)).toHaveLength(1);
    expect(css).toContain("h2 { color: #c00000; font-size: 15pt; }");
    expect(chalkLeeCurrentHeadingPreset(css)).toBeNull();
    const preset = chalkLeeDesignWithHeadingPreset(css, CHALKLEE_HEADING_PRESETS[1]);
    expect(preset).not.toContain("chalklee-heading-level");
    expect(chalkLeeCurrentHeadingPreset(preset)?.id).toBe(CHALKLEE_HEADING_PRESETS[1].id);
  });
});

describe("whether a document still looks like its template", () => {
  const template = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "胶囊")!;
  let next = 0;
  const taken = () => {
    const document = createEmptyChalkLeeDocument("三角形", () => `node_${++next}`);
    document.content.content.push({ type: "box", attrs: { id: "goal", label: "学习目标" }, content: [{ type: "paragraph", attrs: { id: "goal_p" }, content: [{ type: "text", text: "会证明" }] }] });
    return applyChalkLeeLayout(document, template);
  };

  it("can preview and apply every built-in look without requiring the whole paper on screen", () => {
    const document = taken();
    Object.assign(document.content.content[0].attrs!, { lineHeight: 1.95, spaceBeforePt: 0, spaceAfterPt: 0 });
    const original = structuredClone(document);
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const preview = chalkLeeLayoutLookPreview(document, layout, template);
      const applied = applyChalkLeeLayout(document, layout, template, undefined, layout.name === template.name);
      for (const css of [preview.css, applied.appearance.design?.css ?? ""])
        expect(compileChalkLeeDesignStyles(css, "paper").measurementCss, layout.name).not.toBeNull();
      expect(preview.layout?.boxStyles).toEqual(applied.appearance.boxStyles ?? {});
      expect(preview.page ?? document.appearance.page, layout.name).toEqual(applied.appearance.page);
      expect(preview.body ?? document.appearance.body, layout.name).toEqual(applied.appearance.body);
    }
    expect(document).toEqual(original);
  });

  it("shares a preview style between boxes while keeping their individual titles", () => {
    const document = taken();
    const box = document.content.content.at(-1)!;
    if (box.type !== "box") throw Error("Expected a box");
    document.content.content.push({ ...box, attrs: { ...box.attrs, id: "goal2", label: "学习目标二" } });
    const { boxes } = chalkLeeLayoutLookPreview(document, template);
    expect(boxes!.goal.name).toBe(boxes!.goal2.name);
    expect([boxes!.goal.label, boxes!.goal2.label]).toEqual(["学习目标", "学习目标二"]);
  });

  it("matches a full layout and recolouring with local edits, framed questions and undo", () => {
    const paper = taken();
    const question = createQuestionTemplate("free-response");
    question.attrs!.category = 2;
    paper.content.content.splice(1, 0, ...[question, createQuestionGroupTemplate()] as ChalkLeeDocument["content"]["content"]);
    let state = EditorState.create({ schema, doc: schema.nodeFromJSON(prepareEditorContent(paper)), plugins: [history()] });
    state = state.apply(state.tr.insertText("修改", 1));
    const snapshot = () => ({ ...paper, content: chalkLeeContentForLayout(state.doc) as ChalkLeeDocument["content"] });
    const prepare = (nodes: JSONContent[], document: ChalkLeeDocument) =>
      prepareInsertedEditorContent(nodes, document).map(node => projectChalkLeeGroupSolutions(node));
    const chosen = CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "左齐")!;
    const original = state.doc, before = snapshot(), saved = structuredClone(before);
    const changed = chalkLeeLayoutTransaction(state, before, chosen, prepare, template);
    const full = applyChalkLeeLayout(before, chosen, template);
    expect(before).toEqual(saved);
    expect(changed.document).toEqual(full);
    expect(changed.transaction.doc.eq(chalkLeeAgentDocumentTransaction(state, full, nodes => prepare(nodes, full)).doc)).toBe(true);
    state = state.apply(changed.transaction);
    const applied = state.doc;
    const palette = CHALKLEE_PALETTES[0];
    const next = chalkLeeDocumentInPalette(full, palette, chosen);
    const recoloured = chalkLeePaletteTransaction(state, full, palette, chosen, prepare);
    expect(recoloured.transaction.doc.eq(chalkLeeAgentDocumentTransaction(state, next, nodes => prepare(nodes, next)).doc)).toBe(true);
    state = state.apply(recoloured.transaction);
    const final = state.doc;
    for (const [run, expected] of [[undo, applied], [undo, original], [redo, applied], [redo, final]] as const) {
      expect(run(state, tr => { state = state.apply(tr); })).toBe(true);
      expect(state.doc.eq(expected)).toBe(true);
      expect(state.doc.textContent).toContain("修改");
    }
  });

  it("does right after taking it, however its look is written down", () => {
    const document = taken();
    expect(chalkLeeLooksLike(document, template)).toBe(true);
    const { design, ...rest } = document.appearance;
    expect(chalkLeeLooksLike({ ...document, appearance: { ...rest, design } as typeof document.appearance }, template)).toBe(true);
  });

  it("does with 密封线 and 水印 turned on: they are the paper's, not the look's", () => {
    const document = taken();
    document.appearance.pageDecorations = chalkLeeWithPaperMarks(undefined, document.appearance.page, { seal: true, watermark: "育才中学" });
    expect(chalkLeeLooksLike(document, template)).toBe(true);
    document.appearance.pageDecorations.push({ place: "right", svg: "<svg viewBox=\"0 0 8 8\"><rect width=\"8\" height=\"8\"/></svg>" });
    expect(chalkLeeLooksLike(document, template)).toBe(false);
  });

  it("does not once an answer style or a box was changed", () => {
    const document = taken();
    const plain = CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id !== "red")!;
    const restyled = structuredClone(document);
    restyled.appearance.design = { ...restyled.appearance.design!, css: chalkLeeDesignWithSolutionPreset(restyled.appearance.design!.css, plain) };
    expect(chalkLeeLooksLike(restyled, template)).toBe(false);
    const box = structuredClone(document);
    const node = box.content.content.find(item => item.type === "box")!;
    node.attrs = { ...node.attrs, styleRef: "box.note" };
    expect(chalkLeeLooksLike(box, template)).toBe(false);
  });
});

describe("a document whose look was just kept as a template", () => {
  it.each(CHALKLEE_BUILTIN_LAYOUTS.filter(layout => layout.boxStyles).map(layout => [layout.name, layout] as const))("%s: is in it, whatever it changed first", (_name, parent) => {
    const plain = createEmptyChalkLeeDocument("讲义");
    const block = (id: string, kind: string, more: Record<string, unknown> = {}) => ({ type: "box", attrs: { id, kind, label: kind, ...more }, content: [{ type: "paragraph", attrs: { id: `${id}-p` }, content: [text("内容")] }] });
    plain.content.content.push(...[block("a", "记忆口诀"), block("b", "方法"), block("c", "学习目标"), block("d", "易错点")] as typeof plain.content.content);
    const document = applyChalkLeeLayout(plain, parent);
    const styles = document.appearance.boxStyles!;
    const refs = Object.keys(styles), boxes = document.content.content.filter(node => node.type === "box");
    // 记忆口诀 drawn as another of the template's styles, 方法 in a look of its own, 例题 printed as 典例.
    boxes[0].attrs.styleRef = refs.find(ref => ref !== boxes[0].attrs.styleRef)!;
    styles["box.mine-x"] = { ...styles[boxes[1].attrs.styleRef ?? refs[0]], basedOn: boxes[1].attrs.styleRef ?? refs[0], backgroundColor: "#fff7ed" };
    boxes[1].attrs.styleRef = "box.mine-x";
    document.appearance.styles = { version: 1, paragraphs: {}, ...document.appearance.styles, categories: { ...document.appearance.styles?.categories, 2: { ...document.appearance.styles?.categories?.["2"], label: "典例", kind: "例题" }, 4: { label: "跟踪训练" } } };
    expect(chalkLeeLooksLike(document, parent)).toBe(false);
    const kept = chalkLeeLayoutFromDocument(document, "我的模板", { parent });
    document.appearance.design = { css: "", ...document.appearance.design, name: "我的模板" };
    expect(chalkLeeLooksLike(document, kept)).toBe(true);
  });
});

describe("a document in no template", () => {
  it("does not once something its template says nothing of was set, and taking it again takes that off, names and single looks aside", () => {
    for (const template of CHALKLEE_BUILTIN_LAYOUTS.filter(item => item.name !== "无")) {
      const paper = createEmptyChalkLeeDocument("讲义");
      paper.content.content = [...paper.content.content,
        { type: "box", attrs: { id: "b", kind: "记忆口诀" }, content: [{ type: "paragraph", attrs: { id: "b_p" }, content: [{ type: "text", text: "奇变偶不变" }] }] },
        { type: "question", attrs: { id: "q", category: 4, number: { mode: "auto" }, ownLook: { color: "#aa0000" } }, content: [{ type: "questionStem", attrs: { id: "q_s" }, content: [{ type: "paragraph", attrs: { id: "q_p" }, content: [{ type: "text", text: "求值" }] }] }] }
      ] as never;
      paper.appearance.styles = { version: 1, paragraphs: {}, categories: { 4: { label: "跟踪训练" } } };
      const document = applyChalkLeeLayout(paper, template);
      expect(chalkLeeLooksLike(document, template), template.name).toBe(true);
      const changes: Array<(copy: typeof document) => void> = [
        copy => { (copy.content.content.find(node => node.attrs?.id === "b")!.attrs as { styleRef?: string }).styleRef = "box.note"; },
        copy => { copy.appearance.styles = { ...copy.appearance.styles!, paragraphs: { ...copy.appearance.styles?.paragraphs, "q.option": { id: "q.option", name: "选项", look: { fontWeight: "bold" } } } }; },
        copy => { copy.appearance.styles!.categories!["4"] = { ...copy.appearance.styles!.categories!["4"], numberLook: "circle" } as never; },
        copy => { copy.appearance.difficultyStyle = { look: "meter" } as never; }
      ];
      for (const change of changes) {
        const changed = structuredClone(document);
        change(changed);
        if (JSON.stringify(changed) === JSON.stringify(document)) continue;
        expect(chalkLeeLooksLike(changed, template), `${template.name} ${change}`).toBe(false);
        const back = applyChalkLeeLayout(changed, template, template, undefined, true);
        expect(chalkLeeLooksLike(back, template)).toBe(true);
        expect(back.appearance.styles?.categories?.["4"]?.label).toBe("跟踪训练");
        expect(back.content.content.find(node => node.attrs?.id === "q")!.attrs).toMatchObject({ ownLook: { color: "#aa0000" } });
      }
      // Kept as a template, the change is the template's.
      const kept = { ...chalkLeeLayoutFromDocument((() => { const copy = structuredClone(document); changes[0](copy); return copy; })(), "我的", { parent: template }) };
      expect(kept.boxStyles?.["box.note"]?.appliesTo, template.name).toContain("记忆口诀");
    }
  });

  it("is in 无 when it never took a look, and taking 无 back leaves no template name", () => {
    const plain = createEmptyChalkLeeDocument("试卷");
    expect(chalkLeeCurrentLayoutName(plain)).toBe("无");
    const styled = applyChalkLeeLayout(plain, CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === "简线")!);
    expect(chalkLeeCurrentLayoutName(styled)).toBe("简线");
    const back = applyChalkLeeLayout(styled, CHALKLEE_BUILTIN_LAYOUTS[0]);
    expect(CHALKLEE_BUILTIN_LAYOUTS[0].name).toBe("无");
    expect(back.appearance.design).toBeUndefined();
    expect(chalkLeeCurrentLayoutName(back)).toBe("无");
    // A heading look of its own is no template's: 自定义, not 无 changed.
    back.appearance.design = { css: chalkLeeDesignWithHeadingPreset("", CHALKLEE_HEADING_PRESETS[1]) };
    expect(chalkLeeCurrentLayoutName(back)).toBeNull();
  });

  it("reads a document that took the plain look while it was called 标准 as in 无", () => {
    const old = createEmptyChalkLeeDocument("旧试卷");
    old.appearance.design = { name: "标准", css: "" };
    expect(chalkLeeCurrentLayoutName(old)).toBe("无");
    old.appearance.design = { name: "标准", css: chalkLeeDesignWithHeadingPreset("", CHALKLEE_HEADING_PRESETS[1]) };
    expect(chalkLeeCurrentLayoutName(old)).toBeNull();
  });
});
