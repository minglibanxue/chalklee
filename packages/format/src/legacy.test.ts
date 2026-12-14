import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE } from "./appearance";
import { createChalkLeeArchive, readChalkLeeArchive } from "./archive";
import { chalkLeeQuestionFramesAsBoxes } from "./legacy";
import { chalkLeeQuestionCounter } from "./questionNumbering";
import type { ChalkLeeDocument } from "./types";

const date = "2026-12-04T00:00:00.000Z";
const paragraph = (id: string, text = "正文") => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const question = (id: string, attrs: Record<string, unknown> = {}) => ({
  type: "question", attrs: { id, number: { mode: "auto" }, ...attrs },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, `${id} 的题干`)] }]
});
const border = { style: "solid", widthPt: .75, color: "#486879" };
const exampleStyle = {
  border, borderRadiusPt: 6, paddingPt: { top: 15, right: 14, bottom: 10, left: 14 }, gapPt: 6, spaceBeforePt: 14, spaceAfterPt: 10,
  breakInside: "avoid", frame: { label: "例题", design: "line", labelPosition: "top-left", labelStyle: "plain", accentColor: "#486879" }
};

/** A file as ChalkLee wrote it until 2026-12-05, when a question style could frame its questions. */
async function earlierFile(content: unknown[], questionStyles: Record<string, unknown>, boxStyles?: Record<string, unknown>) {
  const plain = { schemaVersion: "chalklee/0.3", id: "doc", metadata: { title: "讲义", createdAt: date, updatedAt: date },
    appearance: structuredClone(CHALKLEE_STANDARD_APPEARANCE), content: { type: "doc", content: [paragraph("p0")] } } as ChalkLeeDocument;
  const zip = await JSZip.loadAsync(await createChalkLeeArchive(plain));
  const document = JSON.parse(await zip.file("document.json")!.async("text"));
  document.content.content = content;
  document.appearance = { ...document.appearance, questionStyles: { ...document.appearance?.questionStyles, ...questionStyles }, ...(boxStyles ? { boxStyles } : {}) };
  zip.file("document.json", JSON.stringify(document));
  return zip.generateAsync({ type: "uint8array" });
}

it("recovers whole questions from a subquestion solution without moving its other blocks", async () => {
  const group = (id: string, part: unknown) => ({
    type: "questionGroup", attrs: { id, number: { mode: "auto" } },
    content: [
      { type: "questionMaterial", attrs: { id: id + "_material" }, content: [paragraph(id + "_p")] },
      { type: "subQuestionList", attrs: { id: id + "_list" }, content: [part] }
    ]
  });
  const first = question("part");
  const before = paragraph("before"), after = paragraph("after");
  const withAnalysis = (content: unknown[]) => group("outer", {
    ...first, content: [...first.content, { type: "questionAnalysis", attrs: { id: "analysis" }, content }]
  });
  const second = group("second", question("secondPart")), third = question("third"), last = question("last");
  const bytes = await earlierFile([withAnalysis([before, second, third, after]), last], {});
  const { document } = await readChalkLeeArchive(bytes);
  expect(document.content.content).toEqual([withAnalysis([before, after]), second, third, last]);
});

/** What each question and numbered box prints, in order: its paper number, or its name as 例1. */
function printed(document: ChalkLeeDocument) {
  const counter = chalkLeeQuestionCounter(document.appearance);
  const result: string[] = [];
  const take = (node: any) => {
    const place = counter.next(node), named = counter.frame(node);
    result.push(`${node.attrs.id}:${named ? named.name : place}`);
  };
  for (const node of document.content.content as any[]) {
    if (node.type === "box") {
      const own = counter.box(node, node.content);
      if (own) result.push(`${node.attrs.id}:${own.title}`);
      node.content.filter((child: any) => child.type === "question").forEach(take);
    } else if (node.type === "question") take(node);
  }
  return result;
}

describe("questions framed by their style, as files had them until 2026-12-05", () => {
  it("are read as boxes holding them alone, with the same look, title, numbers and words", async () => {
    const bytes = await earlierFile([
      question("q1"),
      question("q2", { styleRef: "question.example", frameLabel: "典例精讲" }),
      question("q3", { styleRef: "question.numbered" }),
      question("q4", { styleRef: "question.numbered" }),
      question("q5"),
      { type: "box", attrs: { id: "b1", label: "随堂练习" }, content: [question("q6", { styleRef: "question.example", frameLabel: "不再显示" })] }
    ], {
      "question.example": exampleStyle,
      "question.numbered": { ...exampleStyle, frame: { ...exampleStyle.frame, label: "例", numbered: true } },
      "question.practice": { backgroundColor: "#f0f8f5", gapPt: 4, frame: { label: "变式训练" } },
      "question.slide": { gapPt: 3, breakBefore: "page" }
    });
    const { document } = await readChalkLeeArchive(bytes);
    const blocks = document.content.content as any[];
    expect(blocks.map(node => node.type === "box" ? `box:${node.attrs.id}:${node.attrs.styleRef ?? ""}:${node.attrs.label ?? ""}` : `${node.type}:${node.attrs.id}`)).toEqual([
      "question:q1", "box:box_q2:box.example:典例精讲", "box:box_q3:box.numbered:", "box:box_q4:box.numbered:", "question:q5", "box:b1::随堂练习"
    ]);
    // The question itself is unchanged but for the title its box now has; a question in a box had nothing to title.
    expect(blocks[1].content).toEqual([question("q2", { styleRef: "question.example" })]);
    expect(blocks[5].content[0].attrs).not.toHaveProperty("frameLabel");
    expect(blocks[5].content[0].content).toEqual(question("q6").content);
    // The frame, surface and space around the question are the box's; the space inside stays the question's.
    const { boxStyles = {}, questionStyles } = document.appearance;
    expect(boxStyles["box.example"]).toEqual({ border, borderRadiusPt: 6, paddingPt: exampleStyle.paddingPt, spaceBeforePt: 14, spaceAfterPt: 10, breakInside: "avoid", frame: exampleStyle.frame });
    expect(boxStyles["box.numbered"].frame).toMatchObject({ label: "例", numbered: true });
    // A frame no question used, as a layout's 变式训练, is kept for boxes.
    expect(boxStyles["box.practice"]).toEqual({ backgroundColor: "#f0f8f5", frame: { label: "变式训练" } });
    expect(questionStyles["question.example"]).toEqual({ gapPt: 6, breakInside: "avoid" });
    expect(questionStyles["question.practice"]).toEqual({ gapPt: 4 });
    expect(questionStyles["question.slide"]).toEqual({ gapPt: 3, breakBefore: "page" });
    // Numbered as before: 例1 and 例2 take no place among the paper's numbers.
    expect(printed(document)).toEqual(["q1:1", "q2:2", "box_q3:例1", "q3:例1", "box_q4:例2", "q4:例2", "q5:3", "q6:4"]);
  });

  it("are converted once: saving and reading again changes nothing", async () => {
    const bytes = await earlierFile([question("q1", { styleRef: "question.example" }), question("q2")], { "question.example": exampleStyle });
    const { document } = await readChalkLeeArchive(bytes);
    expect(chalkLeeQuestionFramesAsBoxes(document)).toBe(document);
    const again = await readChalkLeeArchive(await createChalkLeeArchive(document));
    expect(again.document).toEqual(document);
  });

  it("take box ids and style names nothing else has, and reuse an equal box style", async () => {
    const { frame, border: line, borderRadiusPt, paddingPt, spaceBeforePt, spaceAfterPt, breakInside } = exampleStyle;
    const bytes = await earlierFile([
      paragraph("box_q1"),
      question("q1", { styleRef: "question.example" }),
      question("q2", { styleRef: "question.note" })
    ], { "question.example": exampleStyle, "question.note": { border, frame: { label: "注意" } } }, {
      "box.example": { border: line, borderRadiusPt, paddingPt, spaceBeforePt, spaceAfterPt, breakInside, frame },
      "box.note": { backgroundColor: "#ffffff", frame: { label: "提示" } }
    });
    const blocks = (await readChalkLeeArchive(bytes)).document.content.content as any[];
    expect(blocks.map(node => [node.attrs.id, node.attrs.styleRef ?? null])).toEqual([["box_q1", null], ["box_q1_2", "box.example"], ["box_q2", "box.note.2"]]);
  });

  it("leave a document without frames as it was", async () => {
    const { document } = await readChalkLeeArchive(await earlierFile([question("q1"), paragraph("p1")], {}));
    expect(chalkLeeQuestionFramesAsBoxes(document)).toBe(document);
    expect((document.content.content as any[]).map(node => node.type)).toEqual(["question", "paragraph"]);
  });
});
