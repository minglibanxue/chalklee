import { expect, it } from "vitest";
import type { ChalkLeeDocument, ChalkLeeQuestionNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { singleQuestionContent } from "./WhiteboardQuestionView";

const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
const question = (id: string): ChalkLeeQuestionNode => ({ type: "question", attrs: { id, number: { mode: "auto" } }, content: [
  { type: "questionStem", attrs: { id: `${id}-stem` }, content: [paragraph(`${id}-p`, id)] }
] });
function paper(mode: "auto" | "none" | "continue"): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("期末复习");
  document.content.content.push(question("first"), { type: "questionGroup", attrs: { id: "group", number: { mode } }, content: [
    { type: "questionMaterial", attrs: { id: "material" }, content: [paragraph("material-p", "阅读材料")] },
    { type: "subQuestionList", attrs: { id: "list" }, content: [question("a"), question("b")] }
  ] });
  return document;
}
const shown = (mode: "auto" | "none" | "continue", number?: string) => {
  const group = singleQuestionContent(paper(mode), "group", number).content![0];
  return { group: group.attrs!.number, subs: group.content!.find(part => part.type === "subQuestionList")!.content!.map(sub => sub.attrs!.number) };
};

it("shows a question with subquestions under the number it has in its document", () => {
  const auto = [{ mode: "auto" }, { mode: "auto" }];
  expect(shown("auto", "2")).toEqual({ group: { mode: "fixed", label: "2" }, subs: auto });
  expect(shown("auto", "例2")).toEqual({ group: { mode: "fixed", label: "例2" }, subs: auto });
  expect(shown("none")).toEqual({ group: { mode: "none" }, subs: auto });
});

it("counts subquestions that go on with the paper's numbers from the first of them", () => {
  expect(shown("continue", "4–5")).toEqual({ group: { mode: "continue" }, subs: [{ mode: "fixed", label: "4" }, { mode: "fixed", label: "5" }] });
});
