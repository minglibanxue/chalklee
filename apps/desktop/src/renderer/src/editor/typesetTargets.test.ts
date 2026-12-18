import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { ChalkLeeDocumentNode, ChalkLeeHeadingNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeParagraphKindAt } from "./kindLook";

const schema = getSchema([
  StarterKit.configure({ document: false, paragraph: false, heading: false }),
  ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeHeadingNode, ...chalkLeeStructuralExtensions
]);
const text = (id: string, words: string) => schema.nodes.paragraph.create({ id }, schema.text(words));
const question = (id: string, words: string, category: number | null = null) => schema.nodes.question.create({ id, number: { mode: "auto" }, category },
  schema.nodes.questionStem.create({ id: `${id}_stem` }, text(`${id}_body`, words)));

describe("排版时点中的段落归哪一类", () => {
  it("takes the words of a question in parts for a stem, and the passage of questions numbered one by one for 正文", () => {
    const group = (id: string, mode: string, category: number | null = null) => schema.nodes.questionGroup.create({ id, number: { mode }, category }, [
      schema.nodes.questionMaterial.create({ id: `${id}_m` }, text(`${id}_mp`, "阅读下面的材料")),
      schema.nodes.subQuestionList.create({ id: `${id}_l` }, [question(`${id}_1`, "第一问"), question(`${id}_2`, "第二问")])
    ]);
    const paper = schema.nodes.doc.create(null, [text("p", "说明文字。"), group("g", "auto"), group("r", "continue"), group("h", "auto", 2)]);
    const keys: Array<string | null> = [];
    paper.descendants((node, position) => { if (node.type.name === "paragraph") keys.push(chalkLeeParagraphKindAt(paper, position)); });
    expect(keys).toEqual(["body", "q.stem", "q.stem", "q.stem", "body", "q.stem", "q.stem", "q.2.stem", "q.2.stem", "q.2.stem"]);
  });
});
