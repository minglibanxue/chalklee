import { getSchema, type JSONContent } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeReferencedAssetIds, type ChalkLeeDocument } from "@chalklee/format";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { prepareEditorContent } from "./editorContent";
import { chalkLeeExtensions } from "./editorSchema";
import { UNKNOWN_ATTRS } from "./unknownAttrs";

const schema = getSchema(chalkLeeExtensions);
const date = "2026-12-04T00:00:00.000Z";
const document = (content: unknown[]) => ({
  schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "测试", createdAt: date, updatedAt: date },
  appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content: { type: "doc", content }
}) as unknown as ChalkLeeDocument;
/** A document opened in the editor and saved again without an edit. */
const reopened = (content: unknown[]) => sanitizeChalkLeeEditorJson(schema.nodeFromJSON(prepareEditorContent(document(content))).toJSON()).content!;
const mentions = (value: unknown, key: string): boolean => JSON.stringify(value).includes(`"${key}"`);

const question = (attrs: Record<string, unknown> = {}, stem: unknown[] = [{ type: "paragraph", attrs: { id: "q1_p" }, content: [{ type: "text", text: "题干" }] }]) => ({
  type: "question", attrs: { id: "q1", number: { mode: "auto" }, ...attrs }, content: [
    { type: "questionStem", attrs: { id: "q1_stem" }, content: stem },
    { type: "optionGroup", attrs: { id: "q1_options", layout: "auto" }, content: [
      { type: "option", attrs: { id: "q1_a", label: "A" }, content: [{ type: "paragraph", attrs: { id: "q1_a_p" }, content: [{ type: "mathInline", attrs: { latex: "x^2" } }] }] }] },
    { type: "questionAnswer", attrs: { id: "q1_answer", origin: "ai" }, content: [{ type: "paragraph", attrs: { id: "q1_answer_p" }, content: [{ type: "text", text: "A" }] }] }]
});
const closing = { type: "paragraph", attrs: { id: "end" } };

describe("knowledge marks", () => {
  it("are saved as they were on headings, paragraphs and boxes when the document is opened and saved", () => {
    const content = [
      { type: "heading", attrs: { id: "h1", level: 2, knowledge: { title: "滑片移动的动态分析", tags: ["动态电路"], lastBlockId: "b1" } }, content: [{ type: "text", text: "考点一" }] },
      { type: "paragraph", attrs: { id: "p1", knowledge: { lastBlockId: "p1" } }, content: [{ type: "text", text: "方法" }] },
      { type: "box", attrs: { id: "b1", label: "大招", knowledge: {} }, content: [{ type: "paragraph", attrs: { id: "b1_p" }, content: [{ type: "text", text: "串大大" }] }] },
      closing
    ];
    expect(reopened(content)).toEqual(content);
  });
});

describe("attributes from a later version", () => {
  it("are saved as they were written when the document is opened and saved", () => {
    const content = [
      { type: "heading", attrs: { id: "h1", level: 2, futureNumbering: "roman" }, content: [{ type: "text", text: "一、选择题" }] },
      question({ typeName: "多选题", futureWeight: 2 }, [{ type: "paragraph", attrs: { id: "q1_p", textAlign: "center", futureEmphasis: { style: "wave" } }, content: [
        { type: "text", text: "加点字", marks: [{ type: "textStyle", attrs: { color: "#1F5F98", futureDots: true } }, { type: "bold" }] },
        { type: "blank", attrs: { id: "q1_blank", widthPt: 60, futureKind: "word" } }] }]),
      closing
    ];
    expect(reopened(content)).toEqual(content);
  });

  it("stay out of sight in the editor", () => {
    const content = [{ type: "paragraph", attrs: { id: "p1", futureEmphasis: "wave" }, content: [{ type: "text", text: "正文" }] }, closing];
    const paragraph = schema.nodeFromJSON(prepareEditorContent(document(content))).child(0);
    expect(paragraph.attrs[UNKNOWN_ATTRS]).toEqual({ futureEmphasis: "wave" });
    expect(paragraph.attrs).not.toHaveProperty("futureEmphasis");
  });
});

it("leaves a document of this version as it was", () => {
  const content: JSONContent[] = [
    { type: "heading", attrs: { id: "h1", level: 2 }, content: [{ type: "text", text: "一、选择题" }] },
    question({ score: 3, difficulty: "medium" }),
    { type: "paragraph", attrs: { id: "p1" }, content: [{ type: "text", text: "粗体", marks: [{ type: "textStyle", attrs: { fontSizePt: 12 } }, { type: "bold" }] }] },
    closing
  ];
  const saved = reopened(content);
  expect(saved).toEqual(content);
  expect(mentions(saved, UNKNOWN_ATTRS)).toBe(false);
});

it("keeps the assets that fields from a later version refer to", () => {
  const paper = document([
    { type: "paragraph", attrs: { id: "p1", futureBackdrop: { assetId: "backdrop" } }, content: [{ type: "imageInline", attrs: { id: "i1", assetId: "inline" } }] },
    { type: "image", attrs: { id: "i2", assetId: "figure" } }
  ]);
  paper.appearance.page = { ...paper.appearance.page, background: { type: "image", assetId: "paper", fit: "cover", opacity: 1, fallbackColor: "#FFFFFF" } };
  (paper.appearance as unknown as Record<string, unknown>).futureWatermark = { assetId: "watermark" };
  expect([...chalkLeeReferencedAssetIds(paper)].sort()).toEqual(["backdrop", "figure", "inline", "paper", "watermark"]);
});
