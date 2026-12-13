import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { EditorState, Plugin } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { normalizeChalkLeeGroupSolutions } from "./groupSolutions";
import { projectChalkLeeGroupSolutions } from "./groupSolutionContent";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeAiSolutionPositions, chalkLeeConfirmAiSolutionsTransaction } from "./aiSolutions";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
const region = (type: string, id: string, origin: "ai" | null = null) => schema.nodes[type].create({ id, ...(origin ? { origin } : {}) }, schema.nodes.paragraph.create({ id: `${id}-p` }, schema.text(id)));
const question = (id: string, origin: "ai" | null) => schema.nodes.question.create({ id, number: { mode: "auto" } }, [region("questionStem", `${id}-stem`), region("questionAnswer", `${id}-answer`, origin)]);
const group = (children: ReturnType<typeof question>[]) => schema.nodes.questionGroup.create({ id: "g" }, [
  region("questionMaterial", "g-material"), schema.nodes.subQuestionList.create({ id: "g-list" }, children)
]);
const layout = () => new Plugin({ appendTransaction: (transactions, _old, state) => transactions.some(tr => tr.docChanged) ? normalizeChalkLeeGroupSolutions(state) : null });
const state = (...nodes: ReturnType<typeof question>[]) => EditorState.create({ schema, doc: schema.nodeFromJSON(projectChalkLeeGroupSolutions(schema.nodes.doc.create(null, nodes).toJSON())), plugins: [layout()] });
const headings = (current: EditorState) => {
  const found: string[] = [];
  // As the paper shows it: the stylesheet adds “（AI）” to a heading marked as ChalkLee AI's.
  current.doc.descendants(node => { if (node.type.name === "questionSolution" && node.attrs.heading) found.push(`${node.attrs.heading}${node.attrs.aiHeading ? "（AI）" : ""}`); });
  return found;
};

describe("answers ChalkLee AI wrote", () => {
  it("label a question's answer, and a group's summary only when ChalkLee AI wrote every item", () => {
    expect(schema.nodes.questionAnswer.spec.toDOM!(region("questionAnswer", "x", "ai"))).toEqual(expect.arrayContaining([expect.objectContaining({ "data-label": "答案", "data-origin": "ai" })]));
    expect(headings(state(group([question("a", "ai"), question("b", "ai")])))).toEqual(["答案（AI）"]);
    expect(headings(state(group([question("a", "ai"), question("b", null)])))).toEqual(["答案"]);
  });

  it("lose the mark once the teacher has checked them, in the file and in the summary", () => {
    let current = state(question("q", "ai"), group([question("a", "ai"), question("b", "ai")]));
    expect(chalkLeeAiSolutionPositions(current.doc, "q")).toHaveLength(1);
    expect(chalkLeeAiSolutionPositions(current.doc, "g")).toHaveLength(2);
    expect(chalkLeeAiSolutionPositions(current.doc, "a")).toHaveLength(1);

    current = current.apply(chalkLeeConfirmAiSolutionsTransaction(current, "g")!);
    expect(chalkLeeAiSolutionPositions(current.doc, "g")).toEqual([]);
    expect(headings(current)).toEqual(["答案"]);
    // The other question still waits for the teacher.
    expect(chalkLeeAiSolutionPositions(current.doc, "q")).toHaveLength(1);
    expect(chalkLeeConfirmAiSolutionsTransaction(current, "g")).toBeNull();

    const saved = JSON.stringify(sanitizeChalkLeeEditorJson(current.doc.toJSON()));
    expect(saved.match(/"origin":"ai"/g)).toHaveLength(1);
  });
});
