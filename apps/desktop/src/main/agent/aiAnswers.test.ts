import { describe, expect, it } from "vitest";
import type { ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import { patchAgentQuestions } from "../../shared/agent/editing";
import { agentContentBlocks } from "./content";

const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
function paper(): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("练习");
  document.content.content = [{ type: "question", attrs: { id: "q1", kind: "choice", number: { mode: "auto" } }, content: [
    { type: "questionStem", attrs: { id: "q1_stem" }, content: [paragraph("q1_p", "1+1=?")] },
    { type: "questionAnswer", attrs: { id: "q1_answer" }, content: [paragraph("q1_ap", "2")] }
  ] }] as ChalkLeeDocument["content"]["content"];
  return document;
}
const parts = (document: ChalkLeeDocument) => ((document.content.content[0] as any).content as any[])
  .filter(part => part.type === "questionAnswer" || part.type === "questionAnalysis").map(part => [part.type, part.attrs.origin]);
const solutionOrigins = (node: any): unknown[] => [
  ...(node.content ?? []).filter((part: any) => part.type === "questionAnswer" || part.type === "questionAnalysis").map((part: any) => part.attrs.origin),
  ...(node.content ?? []).filter((part: any) => part.type === "subQuestionList").flatMap((list: any) => list.content.flatMap(solutionOrigins))
];

describe("answers written by ChalkLee AI and external agents", () => {
  it("are marked where the agent writes them, and only those", () => {
    // Writing only the analysis leaves the original's answer as it was.
    expect(parts(patchAgentQuestions(paper(), [{ questionId: "q1", patch: { analysis: ["因为 $1+1=2$"] } }]))).toEqual([["questionAnswer", undefined], ["questionAnalysis", "ai"]]);
    expect(parts(patchAgentQuestions(paper(), [{ questionId: "q1", patch: { answer: ["3"] } }]))).toEqual([["questionAnswer", "ai"]]);
    // Editing the stem or the attributes is not writing an answer.
    expect(parts(patchAgentQuestions(paper(), [{ questionId: "q1", patch: { stem: ["1+2=?"], attrs: { score: 3 } } }]))).toEqual([["questionAnswer", undefined]]);
  });

  it("are not marked when they are the teacher's or the original's, which also clears an earlier mark", () => {
    const marked = patchAgentQuestions(paper(), [{ questionId: "q1", patch: { answer: ["3"] } }]);
    expect(parts(patchAgentQuestions(marked, [{ questionId: "q1", patch: { answer: ["2"], given: true } }]))).toEqual([["questionAnswer", undefined]]);
  });

  it("are marked in new questions unless given, for a whole group too", () => {
    const [written, given, group] = agentContentBlocks([
      { type: "question", kind: "choice", stem: ["1+1=?"], answer: ["2"], analysis: ["加法"] },
      { type: "question", kind: "choice", stem: ["2+2=?"], answer: ["4"], given: true },
      { type: "questionGroup", kind: "reading", material: ["材料"], given: true, questions: [{ stem: ["第一问"], answer: ["A"] }] }
    ]);
    expect(solutionOrigins(written)).toEqual(["ai", "ai"]);
    expect(solutionOrigins(given)).toEqual([undefined]);
    expect(solutionOrigins(group)).toEqual([undefined]);
  });
});
