import { getSchema, type Editor } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeRootNode } from "@chalklee/format";
import { snapshotChalkLeeEditorContent } from "./editing";
import { findChalkLeeQuestionContext } from "./editorContext";
import { ChalkLeeQuestionProperties } from "./extensions/QuestionNodeView";
import { ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeePaperLead } from "./paperSettings";
import { ChalkLeeQuestionCitationExtension, chalkLeeCitationDecorations, chalkLeeDocumentHasCitations, chalkLeeDocumentHasDifficulty } from "./questionCitations";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { detectedPaperRegion } from "../../../shared/questionBank/regions";
import { questionPaperRegionOf } from "../../../shared/questionBank/search";
import { patchAgentQuestions } from "../../../shared/agent/editing";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const paragraph = (text: string) => schema.nodes.paragraph.create(null, text ? schema.text(text) : undefined);
const question = (id: string, text: string, citation: string | null, sub?: ReturnType<typeof schema.nodes.question.create>) => sub
  ? schema.nodes.questionGroup.create({ id, citation }, [schema.nodes.questionMaterial.create(null, paragraph(text)), schema.nodes.subQuestionList.create(null, sub)])
  : schema.nodes.question.create({ id, citation }, schema.nodes.questionStem.create(null, paragraph(text)));

describe("question citations on the paper", () => {
  it("uses the heading before a boxed group and ignores locations in its material in both views", () => {
    const path = "宁波/随堂练习.chalklee";
    const group = question("g", "北京地形图", null, question("s", "读图填空", null));
    for (const [heading, expected] of [["", "浙江/宁波"], ["杭州市期末考试", "浙江/杭州"]]) {
      const box = schema.nodes.box.create({ columns: { count: 2 } }, [paragraph(heading), group]);
      const doc = schema.nodes.doc.create(null, [box, paragraph("上海")]);
      const paper = createEmptyChalkLeeDocument("随堂练习");
      paper.content = doc.toJSON();
      expect(detectedPaperRegion(chalkLeePaperLead(doc, paper.metadata.title), path)).toBe(expected);
      expect(questionPaperRegionOf(paper, path)).toBe(expected);
    }
  });

  it("shows the paper's citation as a placeholder only for whole questions and groups without their own", () => {
    const doc = schema.nodes.doc.create(null, [
      question("q1", "已知", null),
      question("q2", "求证", "2018 蛟川二模"),
      question("q3", "计算", ""),
      question("g1", "材料", null, question("s1", "小题", null))
    ]);
    const editor = { state: EditorState.create({ doc }) } as Editor;
    const field = (id: string, citation: string | null) => {
      const html = renderToStaticMarkup(createElement(ChalkLeeQuestionProperties, {
        editor, context: findChalkLeeQuestionContext(doc, id)!, paperContext: { years: [], grades: [], citation }
      }));
      return parseHTML(html).document.querySelector<HTMLInputElement>('[aria-label="题目出处"]');
    };
    for (const id of ["q1", "g1"]) {
      const input = field(id, "2024 杭州中考")!;
      expect(input.value).toBe("");
      expect(input.getAttribute("placeholder")).toBe("2024 杭州中考（继承）");
    }
    expect(field("q1", null)?.getAttribute("placeholder")).toBe("未设置");
    expect(field("q3", "2024 杭州中考")?.getAttribute("placeholder")).toBe("未设置");
    expect(field("q2", "2024 杭州中考")?.value).toBe("2018 蛟川二模");
    expect(field("s1", "2024 杭州中考")).toBeNull();
    expect(chalkLeeCitationDecorations(doc).find().map(mark => mark.spec.key)).toEqual(["citation:q2:（2018 蛟川二模）"]);
  });

  it("shows the same automatic region on paper for saved and older national copies", () => {
    const item = question("q", "求证", null);
    const display = (attrs: Record<string, unknown>, sourcePath?: string) => {
      const node = item.type.create({ ...item.attrs, ...attrs }, item.content);
      const doc = schema.nodes.doc.create(null, node);
      const editor = { state: EditorState.create({ doc }) } as Editor;
      const html = renderToStaticMarkup(createElement(ChalkLeeQuestionProperties, {
        editor, context: findChalkLeeQuestionContext(doc, "q")!, sourcePath, paperContext: { years: [], grades: [], region: "浙江/杭州" }
      }));
      return parseHTML(html).document.querySelector('[aria-label="题目地区"]')!.textContent;
    };
    expect(display({})).toBe("浙江 / 杭州");
    expect(display({ region: "" })).toBe("未设置");
    expect(display({}, "原卷/全国甲卷.chalklee")).toBe("未识别");
    expect(display({ nonRegional: true })).toBe("未识别");
    expect(display({ nonRegional: true, region: "上海" })).toBe("上海");
    expect(display({ nonRegional: true, citation: "宁波中考" })).toBe("浙江 / 宁波");
    const regionSource = { from: "folder", region: "浙江/宁波" };
    expect(display({ regionSource })).toBe("浙江 / 宁波");
    expect(display({ regionSource, region: "上海" })).toBe("上海");
    expect(display({ regionSource, citation: "2025 新高考Ⅰ" })).toBe("未识别");
  });

  it("draws a paper question's citation at the start of its first line, not a subquestion's", () => {
    const sub = question("s1", "求证", "不该出现");
    const doc = schema.nodes.doc.create(null, [
      paragraph("标题"),
      question("q1", "若 a、b 满足", "2018 蛟川二模"),
      question("q2", "已知", null),
      schema.nodes.box.create(null, [question("q3", "如图", "2016 保送")]),
      question("g1", "阅读材料", "  （2019 蛟川一模） ", sub)
    ]);
    const found = chalkLeeCitationDecorations(doc).find().map(decoration =>
      [doc.resolve(decoration.from).parent.textContent, doc.resolve(decoration.from).parentOffset, decoration.spec.key]);
    expect(found).toEqual([
      ["若 a、b 满足", 0, "citation:q1:（2018 蛟川二模）"], ["如图", 0, "citation:q3:（2016 保送）"], ["阅读材料", 0, "citation:g1:（2019 蛟川一模）"]
    ]);
    expect(chalkLeeDocumentHasCitations(doc)).toBe(true);
    expect(chalkLeeDocumentHasCitations(schema.nodes.doc.create(null, [question("q2", "已知", null)]))).toBe(false);
  });

  it("draws a paper question's difficulty as stars before its citation only on a paper that shows difficulty", () => {
    const rated = (id: string, text: string, citation: string | null, difficulty: string | null) =>
      schema.nodes.question.create({ id, citation, difficulty }, schema.nodes.questionStem.create(null, paragraph(text)));
    const content = [rated("q1", "若", "2018 蛟川二模", "medium"), rated("q2", "已知", null, "very-hard"), rated("q3", "如图", null, null)];
    const marks = (doc: ReturnType<typeof schema.nodes.doc.create>) => chalkLeeCitationDecorations(doc).find()
      .sort((a, b) => a.from - b.from || a.spec.side - b.spec.side).map(decoration => decoration.spec.key);
    const plain = schema.nodes.doc.create(null, content);
    expect(marks(plain)).toEqual(["citation:q1:（2018 蛟川二模）"]);
    expect(chalkLeeDocumentHasDifficulty(plain)).toBe(true);
    const shown = schema.nodes.doc.create({ runtimeLayout: { showDifficulty: true } }, content);
    expect(marks(shown)).toEqual(["difficulty:q1:★★★", "citation:q1:（2018 蛟川二模）", "difficulty:q2:★★★★★"]);
    expect(chalkLeeDocumentHasDifficulty(schema.nodes.doc.create(null, [content[2]]))).toBe(false);
  });

  it("preserves prefix marks during typing, replacing a whole line and deleting a preceding question", () => {
    const plugins = ChalkLeeQuestionCitationExtension.config.addProseMirrorPlugins!.call({} as never);
    const doc = schema.nodes.doc.create(null, Array.from({ length: 400 }, (_, n) => question("q" + n, "原题", "来源" + n)));
    let state = EditorState.create({ doc, plugins });
    const check = () => {
      const marks = plugins[0].getState(state);
      expect(marks.find()).toHaveLength(state.doc.childCount);
      expect(marks.eq(chalkLeeCitationDecorations(state.doc))).toBe(true);
    };
    check();
    state = state.apply(state.tr.insertText("新", 3));
    check();
    state = state.apply(state.tr.insertText("替换", 3, 6));
    check();
    state = state.apply(state.tr.delete(0, state.doc.child(0).nodeSize));
    check();
  });

  it.each([true, false])("keeps citations aligned after floating a picture on its own line (first line: %s)", first => {
    const plugins = ChalkLeeQuestionCitationExtension.config.addProseMirrorPlugins!.call({} as never);
    const attrs = { id: "diagram", assetId: "figure" };
    const line = schema.nodes.paragraph.create({ id: "line" }, schema.nodes.imageInline.create(attrs));
    const intro = paragraph("看图回答");
    const stem = schema.nodes.questionStem.create(null, first ? [line, intro] : [intro, line]);
    const doc = schema.nodes.doc.create(null, [
      schema.nodes.question.create({ id: "q1", citation: "来源一" }, stem),
      question("q2", "下一题", "来源二")
    ]);
    const state = EditorState.create({ doc, plugins });
    const from = 2 + (first ? 0 : intro.nodeSize);
    const image = schema.nodes.image.create({ ...attrs, layout: "wrap-right", freeFloat: true,
      pictureAnchor: { blockId: "q1", side: "right", insetPt: 0, offsetPt: 0 } });
    const next = state.apply(state.tr.replaceWith(from, from + line.nodeSize, image));
    const marks = plugins[0].getState(next);
    expect(marks.find()).toHaveLength(first ? 1 : 2);
    expect(marks.eq(chalkLeeCitationDecorations(next.doc))).toBe(true);
  });

  it("preserves cleared citations on whole questions and groups when saving an AI edit through the editor", async () => {
    const document = createEmptyChalkLeeDocument("组卷");
    document.metadata.citation = "2024 杭州中考";
    const stem = (id: string) => ({ type: "questionStem", attrs: { id: `${id}-stem` }, content: [{ type: "paragraph", attrs: { id: `${id}-p` }, content: [{ type: "text", text: "已知" }] }] });
    document.content.content = [
      { type: "question", attrs: { id: "q1", number: { mode: "auto" } }, content: [stem("q1")] },
      { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "m" }, content: [{ type: "paragraph", attrs: { id: "m-p" }, content: [{ type: "text", text: "材料" }] }] },
        { type: "subQuestionList", attrs: { id: "list" }, content: [{ type: "question", attrs: { id: "child", number: { mode: "auto" } }, content: [stem("child")] }] }
      ] }
    ] as never;
    const located = patchAgentQuestions(document, [{ questionId: "group", patch: { attrs: { region: "浙江/宁波" } } }]);
    expect(located.content.content[1].attrs).toMatchObject({ region: "浙江/宁波" });
    expect(patchAgentQuestions(located, [{ questionId: "group", patch: { attrs: { region: null } } }]).content.content[1].attrs).not.toHaveProperty("region");
    expect(() => patchAgentQuestions(document, [{ questionId: "child", patch: { attrs: { region: "北京" } } }])).toThrow("小题跟随题组的地区");
    const cited = patchAgentQuestions(document, [{ questionId: "q1", patch: { attrs: { citation: "（2018  蛟川二模）" } } }]);
    expect(cited.content.content[0].attrs).toMatchObject({ citation: "2018 蛟川二模" });
    const cleared = patchAgentQuestions(cited, [
      { questionId: "q1", patch: { attrs: { citation: " " } } },
      { questionId: "group", patch: { attrs: { citation: null } } }
    ]);
    cleared.content = await snapshotChalkLeeEditorContent(schema.nodeFromJSON(cleared.content)) as ChalkLeeRootNode;
    expect(chalkLeeSchemaErrors(cleared)).toEqual([]);
    const saved = await readChalkLeeArchive(await createChalkLeeArchive(cleared));
    expect(saved.document.metadata.citation).toBe("2024 杭州中考");
    expect(saved.document.content.content.map(node => node.attrs)).toMatchObject([{ citation: "" }, { citation: "" }]);
    expect(chalkLeeCitationDecorations(schema.nodeFromJSON(saved.document.content)).find()).toHaveLength(0);
    expect(() => patchAgentQuestions(document, [{ questionId: "child", patch: { attrs: { citation: "2016 保送" } } }])).toThrow("小题不能单独写出处");
  });

  it("lets ChalkLee AI set which class a whole question is, 一类 written as none, and not a subquestion's", () => {
    const document = createEmptyChalkLeeDocument("讲义");
    const stem = (id: string) => ({ type: "questionStem", attrs: { id: `${id}-stem` }, content: [{ type: "paragraph", attrs: { id: `${id}-p` }, content: [{ type: "text", text: "计算" }] }] });
    document.content.content = [
      { type: "question", attrs: { id: "q1", number: { mode: "auto" } }, content: [stem("q1")] },
      { type: "questionGroup", attrs: { id: "group", number: { mode: "auto" } }, content: [
        { type: "questionMaterial", attrs: { id: "m" }, content: [{ type: "paragraph", attrs: { id: "m-p" }, content: [{ type: "text", text: "材料" }] }] },
        { type: "subQuestionList", attrs: { id: "list" }, content: [{ type: "question", attrs: { id: "child", number: { mode: "auto" } }, content: [stem("child")] }] }
      ] }
    ] as never;
    const example = patchAgentQuestions(document, [{ questionId: "q1", patch: { attrs: { category: 2 } } }]);
    expect(example.content.content[0].attrs).toMatchObject({ category: 2 });
    expect(patchAgentQuestions(example, [{ questionId: "q1", patch: { attrs: { category: 1 } } }]).content.content[0].attrs).not.toHaveProperty("category");
    expect(() => patchAgentQuestions(document, [{ questionId: "child", patch: { attrs: { category: 3 } } }])).toThrow("小题跟着所在的大题，种类");
  });
});
