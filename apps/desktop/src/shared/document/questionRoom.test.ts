import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeQuestionNode } from "@chalklee/format";
import { patchAgentQuestions } from "../agent/editing";
import { createChalkLeeDocx, type DocxExportOptions } from "./docxExport";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { outputQuestionRoomView, savedQuestionRoomPt } from "./questionRoom";

const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
const row = (text?: string) => ({ type: "answerLine", ...(text ? { content: [{ type: "text", text }] } : {}) });
const question = (attrs = {}, ...lines: unknown[]) => ({ type: "question", attrs: { id: "q", number: { mode: "auto" }, ...attrs }, content: [
  { type: "questionStem", attrs: { id: "stem" }, content: [paragraph("p", "解方程"), ...lines] },
  { type: "questionAnswer", attrs: { id: "answer" }, content: [paragraph("a", "x=2")] }
] }) as unknown as ChalkLeeQuestionNode;
const paper = (node: ChalkLeeQuestionNode) => {
  const document = createEmptyChalkLeeDocument("留白");
  document.content.content.push(node);
  return document;
};
const asked = (node: ChalkLeeQuestionNode, roomCm: number | null) => patchAgentQuestions(paper(node), [{ questionId: "q", patch: { attrs: { roomCm } } }])
  .content.content.find(block => block.attrs?.id === "q") as any;
const cm = (value: number) => value / 2.54 * 72;

describe("room left under a question", () => {
  it("shows the students' own height, or at least the teacher's, on each kind of paper", () => {
    const lines = { type: "answerLines", attrs: { id: "lines" }, content: [row(), row()] };
    expect(savedQuestionRoomPt(question({ solvedRoomPt: 90 }), "room")).toBe(90);
    expect(savedQuestionRoomPt(question({ solvedRoomPt: 90 }, lines), "room")).toBe(38);
    expect(savedQuestionRoomPt(question({ solvedRoomPt: 90, roomPt: 0 }), "room")).toBe(0);
    expect(savedQuestionRoomPt(question({ roomPt: 60 }), "solved")).toBe(0);
    expect(outputQuestionRoomView({ answerSpace: false })).toBe("solved");
    expect(outputQuestionRoomView({ answerSpace: false, solutionPlacement: "end" })).toBe("off");
    expect(outputQuestionRoomView({ answers: false, analysis: false, answerSpace: false })).toBe("off");
  });

  it("goes into a Word document as space after the question, by the version put out", async () => {
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(paper(question({ roomPt: 60, solvedRoomPt: 30, answerSpace: "none" }))));
    const after = async (options: DocxExportOptions) => {
      const body = await (await JSZip.loadAsync(await createChalkLeeDocx(archive, options, vi.fn()))).file("word/document.xml")!.async("string");
      return [...body.matchAll(/w:after="(\d+)" w:line="20" w:lineRule="exact"/g)].map(match => Number(match[1]) / 20);
    };
    expect(await after({ answers: false, analysis: false, answerSpace: true })).toEqual([60]);
    expect(await after({ answerSpace: false })).toEqual([30]);
    expect(await after({ answers: false, analysis: false, answerSpace: false })).toEqual([]);
  });

  it("is set by its whole height for an assistant, keeping lines with words on them", () => {
    const blank = asked(question(), 3);
    expect(blank.attrs.roomPt).toBeCloseTo(cm(3), 0);
    expect(blank.attrs).not.toHaveProperty("roomCm");
    expect(blank.attrs.answerSpace).toBe("none");
    expect(asked(question({ roomPt: 60, solvedRoomPt: 20, answerSpace: "none" }), null).attrs).toEqual({ id: "q", number: { mode: "auto" } });

    const lines = (attrs = {}) => ({ type: "answerLines", attrs: { id: "lines", ...attrs }, content: [row("解："), row(), row(), row()] });
    const more = asked(question({}, lines()), 5);
    expect(more.content[0].content[1].content).toHaveLength(4);
    expect(more.attrs.roomPt).toBeCloseTo(cm(5) - 100, 0);
    const none = asked(question({}, lines()), 0);
    expect(none.content[0].content[1].content).toEqual([row("解：")]);
    expect(none.attrs.roomPt).toBeUndefined();
    const filled = asked(question({}, lines({ fill: true })), 6);
    expect(filled.content[0].content[1].content).toHaveLength(6);
    expect(filled.attrs.roomPt).toBeUndefined();
  });
});
