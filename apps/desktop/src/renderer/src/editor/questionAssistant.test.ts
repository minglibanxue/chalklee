import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeRecognizableImage, imageRecognitionNotice, QUESTION_ASSISTANT_PROMPTS, questionAssistantUsesDraft } from "./questionAssistant";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions
]);
const image = (id: string) => schema.nodes.image.create({ id, src: "data:image/png;base64,AA==" });
const doc = schema.nodes.doc.create({}, [
  image("body"),
  schema.nodes.box.create({ id: "box", label: "例题" }, [image("boxed")]),
  schema.nodes.question.create({ id: "q" }, schema.nodes.questionStem.create({ id: "stem" }, [
    schema.nodes.paragraph.create({ id: "stem_p" }, schema.text("如图")), image("figure")
  ]))
]);

describe("pictures whose questions ChalkLee AI can recognize", () => {
  it("offers pictures in the body and in boxes, with the box they are in", () => {
    expect(chalkLeeRecognizableImage(doc, "body")).toMatchObject({ box: null });
    expect(chalkLeeRecognizableImage(doc, "boxed")?.box?.attrs.id).toBe("box");
  });

  it("leaves a question's own figures alone", () => {
    expect(chalkLeeRecognizableImage(doc, "figure")).toBeNull();
    expect(chalkLeeRecognizableImage(doc, "missing")).toBeNull();
  });
});

describe("what the teacher is told once a picture is read", () => {
  it("says what it became, with the undo at the end, and what to check first", () => {
    expect(imageRecognitionNotice({ status: "done", questions: 2, unsure: [] })).toBe("已识别出 2 道题并替换图片，可撤销");
    expect(imageRecognitionNotice({ status: "done", questions: 0, unsure: [] })).toBe("已识别成文字并替换图片，可撤销");
    expect(imageRecognitionNotice({ status: "done", questions: 1, unsure: ["第 3 题的选项 B"] })).toBe("请核对：第 3 题的选项 B。已识别出 1 道题并替换图片，可撤销");
    expect(imageRecognitionNotice({ status: "empty" })).toContain("没有改动");
    expect(imageRecognitionNotice({ status: "cancelled" })).toBeNull();
  });
});

describe("question six-dot ChalkLee AI actions", () => {
  it("keeps similar-question generation interactive and direct actions immediate", () => {
    expect(QUESTION_ASSISTANT_PROMPTS.similar).toBe("给这道题出 3 道不同思路的相似题，展示在右侧供我挑选");
    expect(questionAssistantUsesDraft("similar")).toBe(true);
    for (const action of ["easier", "harder", "solution", "answer", "analysis"] as const) {
      expect(questionAssistantUsesDraft(action)).toBe(false);
    }
  });
});
