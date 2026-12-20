import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { createQuestionTemplate } from "./editing";
import { ChalkLeeBlankNode, ChalkLeeDocumentNode, ChalkLeeInlineImageNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { ChalkLeeTableCellNode, ChalkLeeTableNode, ChalkLeeTableRowNode } from "./extensions/tableNodes";
import { chalkLeeQuestionTypeChoice } from "./questionTypeChoice";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeBlankNode, ChalkLeeInlineImageNode, ChalkLeeTableNode, ChalkLeeTableRowNode, ChalkLeeTableCellNode,
  ...chalkLeeStructuralExtensions
]);

/** What the type row shows for a choice question under a section, with the type stored on it. */
function row(section: string, typeName: string | null, course = "高中物理") {
  const question = createQuestionTemplate("choice");
  question.attrs = { ...question.attrs, id: "q", typeName };
  const doc = schema.nodeFromJSON({ type: "doc", content: [{ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: section }] }, question] });
  return chalkLeeQuestionTypeChoice(doc, doc.firstChild!.nodeSize, doc.child(1), course);
}

describe("a question's type row", () => {
  it("shows what its section says and offers 单选题 and 多选题, not 选择题", () => {
    const shown = row("二、选择题：在每小题给出的四个选项中，有多项符合题目要求", null);
    expect(shown).toMatchObject({ shown: "多选题", auto: "多选题", own: false });
    expect(shown.choices.slice(0, 3)).toEqual(["单选题", "多选题", "填空题"]);
    // Without a word of which it is, the row says only that much.
    expect(row("一、选择题", null)).toMatchObject({ shown: "选择题", own: false });
  });

  it("reads a 选择题 written on a question earlier the same way, and leaves any other type as set", () => {
    expect(row("一、选择题（每小题只有一个选项正确）", "选择题")).toMatchObject({ shown: "单选题", own: true });
    expect(row("一、选择题（每小题只有一个选项正确）", "多选题")).toMatchObject({ shown: "多选题", auto: "单选题", own: true });
  });
});
