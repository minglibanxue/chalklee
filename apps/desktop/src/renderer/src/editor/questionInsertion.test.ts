import { readFileSync } from "node:fs";
import type { JSONContent } from "@tiptap/core";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeeDocument, type ChalkLeeManifest } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { snapshotFromArchive } from "../../../shared/questionBank/snapshot";
import type { QuestionSnapshot } from "../../../shared/questionBank/search";
import { Schema } from "@tiptap/pm/model";
import { createBasketPaper, createQuestionPaper, keepReplacedQuestionPlace, prepareQuestionInsertion, replacementQuestion, snapshotDeletedQuestion, snapshotPaperQuestion, questionInsertionAnchorPosition } from "./questionInsertion";
import { studentAnswerRooms } from "../../../shared/document/answerSpace";

const sha = (character: string) => character.repeat(64);
const bytes = (value: number) => new Uint8Array([value, value, value]).buffer;
const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });

function snapshot(relativePath: string, questionId: string, node: QuestionSnapshot["node"], assets: QuestionSnapshot["assets"] = []): QuestionSnapshot {
  return { location: { path: `/w/${relativePath}`, relativePath, documentTitle: relativePath, questionId, number: "7", contentHash: "h" }, contentHash: "h", node, assets };
}

const choice = (id: string, styleRef?: string, assetId?: string): QuestionSnapshot["node"] => ({
  type: "question",
  attrs: { id, number: { mode: "fixed", label: "7" }, score: 3, tags: ["函数"], ...(styleRef ? { styleRef } : {}) },
  content: [
    { type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, "题干"), ...(assetId ? [{ type: "image", attrs: { id: `${id}_img`, assetId, imagePairId: "pair" } }] : [])] },
    { type: "optionGroup", attrs: { id: `${id}_options`, styleRef: "source-only-options" }, content: [{ type: "option", attrs: { id: `${id}_a`, label: "A" }, content: [paragraph(`${id}_ap`, "甲")] }] },
    { type: "questionAnswer", attrs: { id: `${id}_answer` }, content: [paragraph(`${id}_answerp`, "A")] }
  ]
});

const group: QuestionSnapshot["node"] = {
  type: "questionGroup",
  attrs: { id: "g", number: { mode: "auto" } },
  content: [
    { type: "questionMaterial", attrs: { id: "g_m" }, content: [{ type: "paragraph", attrs: { id: "g_mp" }, content: [{ type: "text", text: "材料" }, { type: "blank", attrs: { id: "blank1", label: "1" } }] }] },
    { type: "subQuestionList", attrs: { id: "g_list" }, content: [
      { type: "question", attrs: { id: "s1", number: { mode: "fixed", label: "1" }, sourceBlankId: "blank1" }, content: [{ type: "questionStem", attrs: { id: "s1_stem" }, content: [paragraph("s1_p", "第一空")] }] },
      { type: "question", attrs: { id: "s2", number: { mode: "auto" }, sourceBlankId: "elsewhere" }, content: [{ type: "questionStem", attrs: { id: "s2_stem" }, content: [paragraph("s2_p", "外部空")] }] }
    ] }
  ]
};

function target(): { document: ChalkLeeDocument; manifest: ChalkLeeManifest } {
  const document = createEmptyChalkLeeDocument("新卷");
  const styleRef = Object.keys(document.appearance.questionStyles)[0];
  document.content.content = [{ type: "question", attrs: { id: "existing", number: { mode: "auto" }, styleRef }, content: [{ type: "questionStem", attrs: { id: "existing_stem" }, content: [paragraph("existing_p", "已有题")] }] }] as ChalkLeeDocument["content"]["content"];
  document.provenance = { method: "manual", sources: [{ id: "bank-a", type: "chalklee", fileName: "甲.chalklee", relativePath: "甲.chalklee" }], anchors: [] };
  return { document, manifest: { format: "chalklee", formatVersion: "0.1", mediaType: "application/vnd.chalklee+zip", documentPath: "document.json", documentId: document.id, createdAt: "", updatedAt: "", assets: [{ id: "target-img", path: "assets/target-img.png", mediaType: "image/png", byteLength: 3, sha256: sha("a") }] } as ChalkLeeManifest };
}

describe("question bank insertion", () => {
  it("copies the live revision with distinct unsaved pictures and rejects a question removed since indexing", async () => {
    const { document, manifest } = target();
    const ids = ["left", "right"];
    manifest.assets = ids.map(id => ({ ...manifest.assets[0], id, path: `assets/${id}.png`, sha256: "pending-save" }));
    const assets = { left: new Uint8Array(bytes(1)), right: new Uint8Array(bytes(2)) };
    const archive = { document, manifest, assets };
    const schema = new Schema({ nodes: {
      doc: { content: "question*" },
      question: { content: "questionStem questionAnswer", attrs: { id: {} } },
      questionStem: { content: "paragraph image*" },
      questionAnswer: { content: "paragraph" },
      paragraph: { content: "text*" },
      image: { attrs: { assetId: {} } },
      text: {}
    } });
    const line = (text: string) => schema.node("paragraph", null, [schema.text(text)]);
    const question = schema.node("question", { id: "existing" }, [
      schema.node("questionStem", null, [line("修改后"), ...ids.map(assetId => schema.node("image", { assetId }))]),
      schema.node("questionAnswer", null, [line("新答案")])
    ]);
    const location = snapshot("卷.chalklee", "existing", choice("existing")).location;
    const current = await snapshotPaperQuestion(schema.node("doc", null, [question]), archive, location);
    const deleted = await snapshotDeletedQuestion(schema.node("doc", null, [question]), archive, location.path, location.relativePath, "existing");
    expect(deleted.snapshot.node).toEqual(current.node);
    expect(deleted.snapshot.assets.map(a => new Uint8Array(a.data))).toEqual([assets.left, assets.right]);
    expect(deleted.snapshot.assets[0].sha256).not.toEqual(deleted.snapshot.assets[1].sha256);
    expect(deleted.archiveKey).toBeTruthy();
    const copied = prepareQuestionInsertion([current], archive);
    expect(copied.nodes[0].content?.[0].content?.[0].content?.[0].text).toBe("修改后");
    expect(copied.nodes[0].content?.[1].content?.[0].content?.[0].text).toBe("新答案");
    expect(copied.assets.map(asset => asset.data)).toEqual([assets.left, assets.right]);
    expect(copied.nodes[0].content?.[0].content?.slice(1).map(image => image.attrs?.assetId)).toEqual(copied.assets.map(asset => asset.id));
    new Uint8Array(current.assets[0].data)[0] = 0;
    expect(assets.left[0]).toBe(1);
    expect(document.content).toEqual(target().document.content);
    await expect(snapshotPaperQuestion(schema.node("doc"), archive, location)).rejects.toThrow("题目已不存在");
  });

  it("preserves the full paper's subject, citation, section type and math setting when copying one question", async () => {
    const schema = new Schema({ nodes: {
      doc: { content: "(heading | question)*" },
      heading: { content: "text*", attrs: { level: {} } },
      question: { content: "questionStem", attrs: { id: {} } },
      questionStem: { content: "paragraph" },
      paragraph: { content: "(text | mathInline)*" },
      mathInline: { inline: true, attrs: { latex: {} } },
      text: {}
    } });
    const heading = (level: number, value: string) => schema.node("heading", { level }, schema.text(value));
    const item = (id: string, math = false) => schema.node("question", { id }, schema.node("questionStem", null,
      schema.node("paragraph", null, math ? schema.node("mathInline", { latex: "x" }) : schema.text(id))));
    const title = "2025 年高考数学试卷";
    const doc = schema.node("doc", null, [
      heading(1, title), item("first"), item("formula", true), item("before"),
      heading(2, "二、填空题"), item("another"), item("wanted"), item("after")
    ]);
    const { document, manifest } = target();
    const source = snapshot("卷.chalklee", "wanted", choice("wanted")).location;
    const actual = await snapshotPaperQuestion(doc, { document, manifest, assets: {} }, source);
    const expected = await snapshotFromArchive({
      document: { ...document, metadata: { ...document.metadata, title }, content: doc.toJSON() },
      manifest, readAsset: async () => { throw Error("No pictures in this paper"); }
    }, source);
    expect(actual).toEqual(expected);
    expect(actual.paper?.hasMath).toBe(true);
    expect(actual.typeGiven).toBe(true);
  });

  it("copies questions as independent, valid snapshots in the target document", () => {
    const destination = target();
    const keptStyle = Object.keys(destination.document.appearance.questionStyles)[0];
    let next = 0;
    const prepared = prepareQuestionInsertion([
      snapshot("甲.chalklee", "q1", choice("q1", keptStyle, "img"), [{ id: "img", path: "assets/img.png", mediaType: "image/png", sha256: sha("a"), data: bytes(1) }]),
      snapshot("乙.chalklee", "q1", choice("q1", "missing-style", "img"), [{ id: "img", path: "assets/img.jpg", mediaType: "image/jpeg", sha256: sha("b"), data: bytes(2) }]),
      snapshot("丙.chalklee", "q9", choice("q9", undefined, "other"), [{ id: "other", path: "assets/other.jpg", mediaType: "image/jpeg", sha256: sha("b"), data: bytes(2) }]),
      snapshot("乙.chalklee", "g", group)
    ], destination, () => `id${++next}`, () => `asset${++next}`);

    const [first, second, third, copiedGroup] = prepared.nodes as any[];
    expect(first.attrs).toMatchObject({ number: { mode: "auto" }, styleRef: keptStyle, score: 3, tags: ["函数"] });
    expect(second.attrs.styleRef).toBeUndefined();
    expect(second.content[1].attrs.styleRef).toBeUndefined();
    // Identical bytes share one asset: the target's own and one new copy for both JPEG questions.
    expect(first.content[0].content[1].attrs.assetId).toBe("target-img");
    expect(prepared.assets.map(asset => [asset.path.endsWith(".jpg"), asset.data[0]])).toEqual([[true, 2]]);
    expect(third.content[0].content[1].attrs.assetId).toBe(second.content[0].content[1].attrs.assetId);
    expect(first.content[0].content[1].attrs.imagePairId).not.toBe("pair");
    expect(copiedGroup.content[1].content[0].attrs.sourceBlankId).toBe(copiedGroup.content[0].content[0].content[1].attrs.id);
    expect(copiedGroup.content[1].content[1].attrs.sourceBlankId).toBeUndefined();
    expect(copiedGroup.content[1].content[0].attrs.number).toEqual({ mode: "fixed", label: "1" });

    expect(prepared.provenance.sources.map(source => source.relativePath)).toEqual(["甲.chalklee", "乙.chalklee", "丙.chalklee"]);
    expect(prepared.provenance.anchors?.map(anchor => [anchor.nodeId, anchor.sourceId === "bank-a", anchor.locator])).toEqual([
      [prepared.questionIds[0], true, { kind: "chalklee", nodeId: "q1" }],
      [prepared.questionIds[1], false, { kind: "chalklee", nodeId: "q1" }],
      [prepared.questionIds[2], false, { kind: "chalklee", nodeId: "q9" }],
      [prepared.questionIds[3], false, { kind: "chalklee", nodeId: "g" }]
    ]);

    const document = { ...destination.document, content: { ...destination.document.content, content: [...destination.document.content.content, ...prepared.nodes] }, provenance: prepared.provenance } as ChalkLeeDocument;
    const manifest = { ...destination.manifest, assets: [...destination.manifest.assets, ...prepared.assets.map(asset => ({ id: asset.id, path: asset.path, mediaType: asset.mediaType, byteLength: asset.data.byteLength, sha256: asset.sha256 }))] };
    expect(validateChalkLeeSemantics(document, manifest)).toEqual([]);
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(JSON.parse(readFileSync(new URL("../../../../../../packages/format/schema/document.schema.json", import.meta.url), "utf8")));
    expect(validate(document), JSON.stringify(validate.errors)).toBe(true);
  });

  it("remaps the two positions of a picture when adding the question from the bank", () => {
    const source = choice("q1", undefined, "img");
    const figure = (source.content[0] as { content: { attrs: Record<string, unknown> }[] }).content[1];
    figure.attrs = { id: "q1_img", assetId: "img", layout: "wrap-right", freeFloat: true,
      pictureAnchor: { blockId: "q1_answerp", offsetPt: 3, side: "right", insetPt: 0 },
      studentAnchor: { blockId: "q1_options", offsetPt: 5, side: "left", insetPt: 2 } };
    const prepared = prepareQuestionInsertion([
      snapshot("甲.chalklee", "q1", source, [{ id: "img", path: "assets/img.png", mediaType: "image/png", sha256: sha("a"), data: bytes(1) }])
    ], target());
    const [stem, options, answer] = prepared.nodes[0].content!;
    const attrs = stem.content![1].attrs!;
    expect(attrs.pictureAnchor.blockId).toBe(answer.content![0].attrs!.id);
    expect(attrs.studentAnchor.blockId).toBe(options.attrs!.id);
    expect(attrs.pictureAnchor.blockId).not.toBe("q1_answerp");
  });

  it("composes a new paper from the basket that saves and reopens with every question and image", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).buffer;
    const paper = createQuestionPaper("组卷 10月23日", [
      snapshot("甲.chalklee", "q1", choice("q1", undefined, "img"), [{ id: "img", path: "assets/img.png", mediaType: "image/png", sha256: sha("c"), data: png }]),
      snapshot("乙.chalklee", "g", group)
    ]);
    const bytes = await createChalkLeeArchive(paper.document, paper.assets.map(({ id, path, mediaType, data }) => ({ id, path, mediaType, data })));
    const reopened = await readChalkLeeArchive(bytes);
    const blocks = reopened.document.content.content as any[];
    expect(blocks.map(block => block.type)).toEqual(["heading", "question", "questionGroup", "paragraph"]);
    expect(blocks[0].content[0].text).toBe("组卷 10月23日");
    expect(blocks.slice(1, 3).map(block => block.attrs.id)).toEqual(paper.questionIds);
    expect(blocks[1].content[0].content[1].attrs.assetId).toBe(paper.assets[0].id);
    expect(reopened.manifest.assets.map(asset => asset.byteLength)).toEqual([7]);
    expect(reopened.document.provenance?.anchors?.map(anchor => anchor.locator)).toEqual([{ kind: "chalklee", nodeId: "q1" }, { kind: "chalklee", nodeId: "g" }]);
    expect(validateChalkLeeSemantics(reopened.document, reopened.manifest)).toEqual([]);
  });

  it("composes a handout from the basket's knowledge and questions in order, each piece one section under the title", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]).buffer;
    const figure = { id: "img", path: "assets/img.png", mediaType: "image/png", sha256: sha("d"), data: png };
    const knowledge = {
      nodes: [
        { type: "heading", attrs: { id: "k1", level: 3, knowledge: { title: "反比例函数的图象", lastBlockId: "k1fig" } }, content: [{ type: "text", text: "考点一" }] },
        paragraph("k1p", "图象是双曲线。"),
        { type: "image", attrs: { id: "k1fig", assetId: "img" } }
      ],
      assets: [figure],
      tags: ["反比例函数"]
    };
    const paper = createBasketPaper("反比例函数", [
      { kind: "knowledge", snapshot: knowledge },
      { kind: "question", snapshot: snapshot("甲.chalklee", "q1", choice("q1", undefined, "img"), [figure]) }
    ]);
    const bytes = await createChalkLeeArchive(paper.document, paper.assets.map(({ id, path, mediaType, data }) => ({ id, path, mediaType, data })));
    const reopened = await readChalkLeeArchive(bytes);
    const blocks = reopened.document.content.content as any[];
    expect(blocks.map(block => block.type)).toEqual(["heading", "heading", "paragraph", "image", "question", "paragraph"]);
    // Under the title, and still one piece by its mark.
    expect(blocks[1].attrs.level).toBe(2);
    expect(blocks[1].attrs.knowledge).toEqual({ title: "反比例函数的图象", tags: ["反比例函数"], lastBlockId: blocks[3].attrs.id });
    expect(reopened.document.metadata.knowledgeMarked).toBe(true);
    // One picture shown by both.
    expect(reopened.manifest.assets).toHaveLength(1);
    expect(blocks[3].attrs.assetId).toBe(blocks[4].content[0].content[1].attrs.assetId);
    expect(blocks[4].attrs.id).toBe(paper.questionIds[0]);
    expect(reopened.document.provenance?.anchors?.map(anchor => anchor.locator)).toEqual([{ kind: "chalklee", nodeId: "q1" }]);
    expect(validateChalkLeeSemantics(reopened.document, reopened.manifest)).toEqual([]);
    // Questions alone make the paper they always did.
    expect(createBasketPaper("组卷", [{ kind: "question", snapshot: snapshot("甲.chalklee", "q1", choice("q1")) }]).document.metadata.knowledgeMarked).toBe(true);
  });

  it("keeps the citation each copied question carries, which the new paper prints after its number", async () => {
    const cited = choice("q1");
    cited.attrs.citation = "2024 蛟川二模";
    const paper = createQuestionPaper("组卷", [snapshot("二模.chalklee", "q1", cited), snapshot("自编.chalklee", "q2", choice("q2"))]);
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(paper.document, []));
    const questions = (reopened.document.content.content as any[]).filter(block => block.type === "question");
    expect(questions.map(question => question.attrs.citation)).toEqual(["2024 蛟川二模", undefined]);
    expect(reopened.document.metadata).not.toHaveProperty("citation");
  });

  it("keeps authored lines and named types without writing blank room into copied files, so the paper lays out room dynamically", async () => {
    const worked = (id: string, stem: string[], more: unknown[] = [], attrs: Record<string, unknown> = {}): QuestionSnapshot["node"] => ({
      type: "question", attrs: { id, number: { mode: "auto" }, ...attrs },
      content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: stem.map((text, at) => paragraph(`${id}_p${at}`, text)) }, ...more]
    });
    const told = (node: QuestionSnapshot["node"], typeGiven: boolean) => ({ ...snapshot("期中.chalklee", String(node.attrs.id), node), typeGiven });
    const lines = (id: string, count: number) => ({ type: "answerLines", attrs: { id }, content: Array.from({ length: count }, (_, at) => ({ type: "answerLine", attrs: { id: `${id}_${at}` } })) });
    const sub = (id: string, text: string) => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, text)] }] });
    const snapshots = [
      // Under 三、解答题 in its paper (standaloneQuestion writes typeName onto the snapshot), asking two parts, without an answer.
      told(worked("parts", ["已知函数 f(x)=x^2-2ax。(1) 求 a 的值；(2) 求 f(x) 的最小值。"], [], { typeName: "解答题" }), true),
      // A 计算题 with its worked answer.
      told(worked("answered", ["解方程：x^2-5x+6=0。"], [{ type: "questionAnswer", attrs: { id: "answered_a" }, content: ["解：(x-2)(x-3)=0", "所以 x-2=0 或 x-3=0", "x₁=2，x₂=3"].map((text, at) => paragraph(`answered_a${at}`, text)) }], { typeName: "计算题" }), true),
      // Read as a 解答题 only because it has no choices or blanks: answered by circling on its figure.
      told(worked("circled", ["把下面的苹果圈出来。"]), false),
      // Already given lines to write on.
      told({ type: "question", attrs: { id: "roomy", number: { mode: "auto" }, typeName: "证明题" }, content: [
        { type: "questionStem", attrs: { id: "roomy_stem" }, content: [paragraph("roomy_p", "证明：三角形内角和为 180°。"), lines("roomy_lines", 4)] }
      ] }, true),
      told(worked("sums", ["直接写得数：1+4=  5-2=  3+3="], [], { typeName: "计算题" }), true),
      told({ type: "questionGroup", attrs: { id: "group", number: { mode: "auto" }, typeName: "解答题" }, content: [
        { type: "questionMaterial", attrs: { id: "group_m" }, content: [paragraph("group_mp", "如图，抛物线经过 A、B 两点。")] },
        { type: "subQuestionList", attrs: { id: "group_list" }, content: [sub("group_1", "求抛物线的解析式；"), sub("group_2", "求△ABC 的面积。")] }
      ] }, true),
      // An AI similar question carries its type on itself.
      snapshot("@ai-similar", "similar", worked("similar", ["某商店销售一种商品，求每天的最大利润。"], [], { typeName: "解答题" }))
    ];
    const paper = createQuestionPaper("组卷", snapshots);
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(paper.document, []));
    expect(validateChalkLeeSemantics(reopened.document, reopened.manifest)).toEqual([]);
    const room = (stem: any) => stem.content.filter((block: any) => block.type === "answerLines").map((block: any) => [block.attrs.style ?? "lines", block.content.length]);
    const questions = (reopened.document.content.content as any[]).filter(block => block.type === "question" || block.type === "questionGroup");
    const [parts, answered, circled, roomy, sums, copiedGroup, similar] = questions;
    // Copied files stay clean: only authored lines are persisted, while types are preserved for dynamic student room.
    expect(room(parts.content[0])).toEqual([]);
    expect(parts.attrs.typeName).toBe("解答题");
    expect(room(answered.content[0])).toEqual([]);
    expect(room(circled.content[0])).toEqual([]);
    expect(room(roomy.content[0])).toEqual([["lines", 4]]);
    expect(room(sums.content[0])).toEqual([]);
    expect(copiedGroup.content[1].content.map((child: any) => room(child.content[0]))).toEqual([[], []]);
    expect(room(similar.content[0])).toEqual([]);
    // Switching to the student view lays out the expected transient rows dynamically.
    const dynamicRooms = studentAnswerRooms(reopened.document, { answers: false, analysis: false, answerSpace: true });
    // The two stacked parts share six rows below the last part after the paper is reopened.
    const lastPart = copiedGroup.content[1].content.at(-1);
    expect(dynamicRooms).toEqual([
      { stemId: parts.content[0].attrs.id, rows: 7 },
      { stemId: answered.content[0].attrs.id, rows: 3 },
      { stemId: lastPart.content[0].attrs.id, rows: 6 },
      { stemId: similar.content[0].attrs.id, rows: 5 }
    ]);
    // The source's own question stays as it was.
    expect(room(snapshots[0].node.content[0])).toEqual([]);
    // Inserted into a paper already open, the same: no static blank room written, typeName preserved.
    const inserted = prepareQuestionInsertion([snapshots[0]], target());
    expect(room((inserted.nodes[0] as any).content[0])).toEqual([]);
    expect((inserted.nodes[0] as any).attrs.typeName).toBe("解答题");
  });

  it("refuses a question whose image is missing from its snapshot", () => {
    expect(() => prepareQuestionInsertion([snapshot("甲.chalklee", "q1", choice("q1", undefined, "img"))], target())).toThrow("题目图片缺失");
  });

  it("inserts standalone AI similar-question snapshots without creating a fake paper provenance source", () => {
    const destination = target();
    const prepared = prepareQuestionInsertion([snapshot("@ai-similar", "sim_1", choice("sim_1"))], destination);
    expect(prepared.nodes).toHaveLength(1);
    expect((prepared.nodes[0] as any).attrs.number).toEqual({ mode: "auto" });
    expect(prepared.provenance.sources.map(source => source.relativePath)).toEqual(["甲.chalklee"]);
    expect(prepared.provenance.anchors).toEqual([]);
  });
});

describe("replacing a question", () => {
  it("protects a changed blank answer, shape or picture position in live and incoming copies", () => {
    const archive = { ...target(), assets: {} };
    const make = (id: string, shape: string, before: boolean, answer: string): QuestionSnapshot["node"] => {
      const picture = { type: "imageInline", attrs: { id: id + "_img", assetId: "target-img" } };
      const digit = { type: "text", text: "3" };
      return { type: "question", attrs: { id }, content: [
        { type: "questionStem", content: [{ type: "paragraph", content: [
          { type: "text", text: "根据图案在指定位置填数" }, ...(before ? [picture, digit] : [digit, picture]),
          { type: "blank", attrs: { id: id + "_blank", shape, answer } }
        ] }] }
      ] };
    };
    const original = make("a", "circle", true, "4");
    for (const incoming of [false, true]) {
      const check = (shape: string, before: boolean, answer = "4") => {
        const other = make("b", shape, before, answer);
        const source = snapshot("乙.chalklee", "b", other, [{ ...archive.manifest.assets[0], data: bytes(1) }]);
        return replacementQuestion({ type: "doc", content: incoming ? [original] : [original, other] } as JSONContent,
          archive, "/w/甲.chalklee", "甲.chalklee", "a", incoming ? [source] : [], () => false);
      };
      expect(check("circle", true)).toBeNull();
      expect(check("circle", true, "5")?.questionId).toBe("a");
      expect(check("box", true)?.questionId).toBe("a");
      expect(check("circle", false)?.questionId).toBe("a");
    }
  });

  it("checks underlined whitespace in both unsaved and incoming questions", () => {
    const archive = { ...target(), assets: {} };
    const make = (id: string, left: boolean): QuestionSnapshot["node"] => {
      const gap = { type: "text", text: "　　", marks: [{ type: "underline" }] };
      const digit = { type: "text", text: "3" };
      return { type: "question", attrs: { id }, content: [{ type: "questionStem", content: [
        { type: "paragraph", content: [{ type: "text", text: "填一个数字使两位数是7的倍数" }, ...(left ? [gap, digit] : [digit, gap])] }
      ] }] };
    };
    for (const incoming of [false, true]) for (const same of [false, true]) {
      const other = make("b", same);
      const check = replacementQuestion({ type: "doc", content: [make("a", true), ...incoming ? [] : [other]] } as JSONContent,
        archive, "/w/甲.chalklee", "甲.chalklee", "a", incoming ? [snapshot("乙.chalklee", "b", other)] : [], () => false);
      expect(check === null).toBe(same);
    }
  });

  it("notices live copies inside boxes, ignores removed copies and distinguishes unsaved pictures", () => {
    const archive = { ...target(), assets: {} };
    archive.manifest.assets = ["a", "b"].map(id => ({ ...archive.manifest.assets[0], id, sha256: "pending-save" }));
    const original = choice("q1", undefined, "a");
    const check = (other: string, removed = false) => replacementQuestion({ type: "doc", content: [
      original, { type: "box", content: [choice("q2", undefined, other)] }
    ] } as JSONContent, archive, "/w/卷.chalklee", "卷.chalklee", "q1", [], id => removed && id === "q2");
    expect(check("a")).toBeNull();
    expect(check("a", true)?.questionId).toBe("q1");
    expect(check("b")?.figures).toEqual(["asset:a"]);
    expect(replacementQuestion({ type: "doc", content: [group] } as JSONContent,
      archive, "/w/卷.chalklee", "卷.chalklee", "g", [snapshot("别卷.chalklee", "g", group)], () => false)).toBeNull();
  });

  const old = { type: "question", attrs: { id: "old", number: { mode: "fixed", label: "例1" }, score: 5, styleRef: "page-break", tags: ["旧"], note: "去年讲过", citation: "2019 中考", difficulty: "hard" } };

  it("keeps the old question's number, score and style for the one question taking its place, and none of what describes it", () => {
    const { nodes } = prepareQuestionInsertion([snapshot("甲.chalklee", "q1", choice("q1"))], target());
    keepReplacedQuestionPlace(nodes, old);
    expect(nodes[0].attrs).toMatchObject({ number: { mode: "fixed", label: "例1" }, score: 5, styleRef: "page-break", tags: ["函数"] });
    expect(nodes[0].attrs).not.toHaveProperty("note");
    expect(nodes[0].attrs).not.toHaveProperty("citation");
    expect(nodes[0].attrs).not.toHaveProperty("difficulty");
  });

  it("numbers only the first of several questions as the old one, each keeping its own score", () => {
    const { nodes } = prepareQuestionInsertion([snapshot("甲.chalklee", "q1", choice("q1")), snapshot("乙.chalklee", "q2", choice("q2"))], target());
    keepReplacedQuestionPlace(nodes, old);
    expect(nodes.map(node => [node.attrs?.number, node.attrs?.score])).toEqual([[{ mode: "fixed", label: "例1" }, 3], [{ mode: "auto" }, 3]]);
  });

  it("keeps automatic numbering, and a group's numbering carried through its subquestions only for a group", () => {
    const auto = prepareQuestionInsertion([snapshot("甲.chalklee", "q1", choice("q1"))], target()).nodes;
    keepReplacedQuestionPlace(auto, { type: "question", attrs: { id: "old", number: { mode: "auto" } } });
    expect(auto[0].attrs?.number).toEqual({ mode: "auto" });
    keepReplacedQuestionPlace(auto, { type: "question", attrs: { id: "old", number: { mode: "auto", start: 1 } } });
    expect(auto[0].attrs?.number).toEqual({ mode: "auto", start: 1 });
    const continuing = { type: "questionGroup", attrs: { id: "old", number: { mode: "continue" }, score: 10 } };
    const single = prepareQuestionInsertion([snapshot("甲.chalklee", "q1", choice("q1"))], target()).nodes;
    keepReplacedQuestionPlace(single, continuing);
    expect(single[0].attrs).toMatchObject({ number: { mode: "auto" }, score: 3 });
    const grouped = prepareQuestionInsertion([snapshot("乙.chalklee", "g", group)], target()).nodes;
    keepReplacedQuestionPlace(grouped, continuing);
    expect(grouped[0].attrs?.number).toEqual({ mode: "continue" });
    expect(grouped[0].attrs).not.toHaveProperty("score");
  });
});

describe("question insertion anchors", () => {
  const schema = new Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: { group: "block", content: "text*", attrs: { id: { default: null } } },
      question: { group: "block", content: "paragraph+", attrs: { id: { default: null } } },
      text: {}
    }
  });
  const doc = schema.node("doc", null, [
    schema.node("paragraph", { id: "title" }, [schema.text("期中试卷")]),
    schema.node("question", { id: "q1" }, [schema.node("paragraph", { id: "q1_stem" }, [schema.text("第一题")])]),
    schema.node("paragraph", { id: "tail" })
  ]);
  const title = doc.child(0), question = doc.child(1);

  it("places dropped questions before or after the named top-level block", () => {
    expect(questionInsertionAnchorPosition(doc, { beforeId: "title" })).toBe(0);
    expect(questionInsertionAnchorPosition(doc, { afterId: "title" })).toBe(title.nodeSize);
    expect(questionInsertionAnchorPosition(doc, { beforeId: "q1" })).toBe(title.nodeSize);
    expect(questionInsertionAnchorPosition(doc, { afterId: "q1" })).toBe(title.nodeSize + question.nodeSize);
    expect(questionInsertionAnchorPosition(doc, { afterId: "tail" })).toBe(doc.content.size);
  });

  it("does not resolve to blocks nested inside a question or ones already removed", () => {
    expect(questionInsertionAnchorPosition(doc, { afterId: "q1_stem" })).toBeNull();
    expect(questionInsertionAnchorPosition(doc, { beforeId: "deleted" })).toBeNull();
  });
});
