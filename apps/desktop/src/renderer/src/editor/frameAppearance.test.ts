import { readChalkLeeFixture } from "../../../test-fixtures/documents";
import { readFileSync } from "node:fs";
import { getSchema, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState } from "@tiptap/pm/state";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument, createQuestionTemplate, sanitizeChalkLeeEditorJson } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeQuestionProperties } from "./extensions/QuestionNodeView";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeFrameAppearance, chalkLeeQuestionAppearance } from "./questionAppearance";
import { ChalkLeeFrameLabel, normalizeChalkLeeFrameLabel } from "./ChalkLeeFrameLabel";
import { chalkLeeFrameLabelText, chalkLeeFrameTint, chalkLeeFrameWithRoom } from "./frameCustomization";
import { THEME_COLOR_OPTIONS } from "../theme/palette";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const fixture = readChalkLeeFixture("handout") as ChalkLeeDocument;

describe("间距 of a frame", () => {
  const frame = { label: "" } as never;

  it("sets the room round the words, keeping what the style leaves above them for a title inside it", () => {
    const style = { paddingPt: { top: 24, right: 4, bottom: 10, left: 4 }, frame };
    expect(chalkLeeFrameWithRoom(style, { sidePt: 8 }).paddingPt).toEqual({ top: 24, right: 8, bottom: 10, left: 8 });
    expect(chalkLeeFrameWithRoom(style, { endPt: 6 }).paddingPt).toEqual({ top: 20, right: 4, bottom: 6, left: 4 });
    expect(chalkLeeFrameWithRoom({ frame }, { sidePt: 8 }).paddingPt).toEqual({ top: 12, right: 8, bottom: 10, left: 8 });
  });

  it("sets and takes back the distances to what is round it, and leaves the rest of the look alone", () => {
    const set = chalkLeeFrameWithRoom({ backgroundColor: "#eeeeee", frame }, { spaceBeforePt: 0, spaceAfterPt: 20, textFlush: true });
    expect(set).toEqual({ backgroundColor: "#eeeeee", frame, spaceBeforePt: 0, spaceAfterPt: 20, textFlush: true });
    expect(chalkLeeFrameWithRoom(set, { spaceBeforePt: null, spaceAfterPt: null, textFlush: false })).toEqual({ backgroundColor: "#eeeeee", frame });
  });

  it("reaches out by its padding and line, so its words stand under the body text", () => {
    const out = (style: object) => { const css = chalkLeeFrameAppearance({ frame, ...style } as never).runtimeStyle as Record<string, string>; return [css["--chalklee-box-out-left"], css["--chalklee-box-out-right"]]; };
    expect(out({ textFlush: true, paddingPt: { top: 2, right: 5, bottom: 2, left: 6 }, border: { style: "solid", widthPt: 1, color: "#000000" } })).toEqual(["7pt", "6pt"]);
    expect(out({ textFlush: true, border: { style: "none", widthPt: 3, color: "#000000" } })).toEqual(["14pt", "14pt"]);
    expect(out({ paddingPt: { top: 2, right: 5, bottom: 2, left: 6 } })).toEqual([undefined, undefined]);
  });
});

describe("frames, which only boxes have", () => {
  it("leave questions unframed: their style only spaces them, and their properties offer no frame", () => {
    const document = createEmptyChalkLeeDocument("试卷");
    const plain = chalkLeeQuestionAppearance({ gapPt: 6, spaceBeforePt: 4, breakBefore: "page" });
    expect(plain).toEqual({ runtimeStyle: { "--chalklee-question-gap": "6pt", marginTop: "4pt", "--chalklee-break-before": "page" } });
    const question = createQuestionTemplate("free-response");
    question.attrs = { ...question.attrs, id: "q1", ...chalkLeeQuestionAppearance(document.appearance.questionStyles["question.exam"]) };
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON({ type: "doc", content: [question] }) });
    const inspector = renderToStaticMarkup(createElement(ChalkLeeQuestionProperties, { editor: { state } as Editor, context: findChalkLeeQuestionContext(state.doc, "q1")! }));
    for (const word of ["题框", "边框标题", "边框样式", "单独编号"]) expect(inspector).not.toContain(word);
    expect(inspector).toContain('aria-label="题目难度"');
    expect(inspector).toContain('aria-label="题号"');
    // Frames and styles drawn at run time are never kept, nor taken from a file.
    const clean = sanitizeChalkLeeEditorJson({ type: "question", attrs: { id: "q1", runtimeFrame: { label: "forged" }, runtimeStyle: { position: "fixed" }, styleRef: "question.exam" } });
    expect(clean.attrs).toEqual({ id: "q1", styleRef: "question.exam" });
  });

  it("print a box's title where it is edited, hidden titles still editable, and a numbered box's count after it", () => {
    const appearance = chalkLeeFrameAppearance(fixture.appearance.boxStyles!["box.example"]);
    const label = (frame: { label: string }, count?: string) => renderToStaticMarkup(createElement(ChalkLeeFrameLabel, {
      editor: { isEditable: true } as Editor, frame: { ...appearance.runtimeFrame!, ...frame }, count, labelTransaction: () => null, bodyTransaction: () => null
    }));
    const hidden = label({ label: "" });
    expect(hidden).toContain('aria-label="边框标题"');
    expect(hidden).toContain('contenteditable="plaintext-only"');
    expect(hidden).toContain('data-label-empty="true"');
    expect(hidden).toContain('aria-placeholder="添加标题"');
    expect(hidden).not.toContain("<input");
    expect(label({ label: "例" }, "2")).toMatch(/>例<\/span><span class="chalklee-question-frame-number" data-chalklee-frame-number="">2</);
    expect(normalizeChalkLeeFrameLabel("课堂\r\n精讲\t练习")).toBe("课堂 精讲 练习");
    expect(normalizeChalkLeeFrameLabel("题".repeat(119) + "📚复习")).toBe("题".repeat(119) + "📚");
    const source = "计算 $\\frac{" + "x+".repeat(60) + "1}{2}$";
    for (let end = 0; end <= source.length; end++) {
      const draft = source.slice(0, end);
      expect(normalizeChalkLeeFrameLabel(draft)).toBe(draft);
      expect(normalizeChalkLeeFrameLabel(draft, 40)).toBe(draft);
    }
  });

  it("keep bright plain titles readable on white, tinted and dark surfaces without changing their border", () => {
    const luminance = (hex: string) => hex.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255)
      .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
    for (const color of THEME_COLOR_OPTIONS.map(option => option.light.preview[1])) {
      for (const surface of ["#ffffff", chalkLeeFrameTint(color), "#18212b"]) {
        const title = chalkLeeFrameLabelText(color, surface);
        const values = [luminance(title), luminance(surface)].sort((a, b) => a - b);
        expect((values[1] + .05) / (values[0] + .05)).toBeGreaterThanOrEqual(4.5);
        const appearance = chalkLeeFrameAppearance({ border: { style: "solid", widthPt: 1, color }, backgroundColor: surface, frame: { label: "例题", accentColor: color } });
        expect(appearance.runtimeStyle.border).toBe(`1pt solid ${color}`);
        expect(appearance.runtimeStyle["--chalklee-frame-label-text"]).toBe(title);
      }
    }
    expect(chalkLeeFrameLabelText("#123456")).toBe("#123456");
    expect(chalkLeeFrameLabelText("#ffe10080")).toBe("#ffe10080");
    expect(chalkLeeFrameLabelText("#123456", "#ffffff80")).toBe("#123456");
  });

  it("are valid in the native handout, in every design, and rejected when malformed or on a question style", () => {
    const ajv = new Ajv2020({ strict: true, allErrors: true });
    addFormats(ajv);
    const validate = ajv.compile(JSON.parse(readFileSync(new URL("../../../../../../packages/format/schema/document.schema.json", import.meta.url), "utf8")));
    expect(validate(fixture)).toBe(true);
    for (const design of ["line", "ribbon", "fold", "dashed", "rail", "double", "band"] as const) {
      const decorated = structuredClone(fixture);
      decorated.appearance.boxStyles!["box.challenge"].frame!.design = design;
      expect(validate(decorated)).toBe(true);
    }
    for (const patch of [{ frame: { label: "标题", design: "invalid" } }, { frame: { label: "标题", labelPosition: "bottom" } }, { spaceBeforePt: -1 }, { frame: { label: "标题", accentColor: "url(https://invalid.test)" } }]) {
      const invalid = structuredClone(fixture);
      Object.assign(invalid.appearance.boxStyles!["box.challenge"], patch);
      expect(validate(invalid)).toBe(false);
    }
    const framedQuestionStyle = structuredClone(fixture);
    Object.assign(framedQuestionStyle.appearance.questionStyles["question.example"], { frame: { label: "例题" } });
    expect(validate(framedQuestionStyle)).toBe(false);
  });
});
