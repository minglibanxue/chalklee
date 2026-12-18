import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE } from "./appearance";
import { createChalkLeeArchive, readChalkLeeArchive } from "./archive";
import { chalkLeeBoxedQuestionsByClass, chalkLeeCategoriesByClass, chalkLeeCategoriesByKind, chalkLeeClassBadgesAsNumbers, chalkLeeQuestionFramesAsBoxes } from "./legacy";
import { chalkLeeQuestionCounter } from "./questionNumbering";
import { chalkLeeCategoryNumberText, chalkLeeCategoryNumbering } from "./styleTable";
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
    const count = counter.category(node);
    const look = chalkLeeCategoryNumbering(document.appearance.styles, node.attrs.category);
    const own = count && look ? chalkLeeCategoryNumberText(look, count.count, count.lead) : null;
    result.push(`${node.attrs.id}:${named ? named.name : own ?? place}`);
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
      "question:q1", "box:box_q2:box.example:典例精讲", "question:q3", "question:q4", "question:q5", "box:b1::随堂练习"
    ]);
    // Framed by a numbered title, 例1 and 例2 are 二类题 now, the class framing them as their boxes did.
    expect(blocks.map(node => node.attrs.category ?? null)).toEqual([null, null, 2, 2, null, null]);
    expect(document.appearance.styles?.categories).toEqual({ 2: { boxStyleRef: "box.numbered" } });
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
    expect(printed(document)).toEqual(["q1:1", "q2:2", "q3:例1", "q4:例2", "q5:3", "q6:4"]);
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

describe("题类 kept by name", () => {
  it("reads them as the classes they are now, their numbering and looks with them", () => {
    const document = {
      schemaVersion: "chalklee/0.3", id: "old", metadata: { title: "讲义", createdAt: "2026-12-15T00:00:00.000Z", updatedAt: "2026-12-15T00:00:00.000Z" },
      appearance: { ...CHALKLEE_STANDARD_APPEARANCE, styles: { version: 1, paragraphs: { "q.练习.stem": { id: "q.练习.stem", name: "练习的题干", look: { color: "#aa0000" } }, "q.stem": { id: "q.stem", name: "题干", look: {} } },
        categories: { 例题: { label: "典例" }, 跟踪训练: { brackets: true } } } },
      content: { type: "doc", content: [
        { type: "question", attrs: { id: "a", number: { mode: "auto" }, category: "例题" }, content: [] },
        { type: "question", attrs: { id: "b", number: { mode: "auto" }, category: "练习" }, content: [] },
        { type: "question", attrs: { id: "c", number: { mode: "auto" }, category: "跟踪训练" }, content: [] }
      ] }
    } as unknown as ChalkLeeDocument;
    const read = chalkLeeCategoriesByKind(document);
    // 例题 printed 例, 二类's prefix; 练习 is 三类's; 跟踪训练 takes the next class, printing its name.
    expect((read.content.content as any[]).map(node => node.attrs.category)).toEqual([2, 3, 4]);
    expect(read.appearance.styles?.categories).toEqual({ 2: { label: "典例" }, 4: { label: "跟踪训练", brackets: true } });
    expect(Object.keys(read.appearance.styles?.paragraphs ?? {})).toEqual(["q.3.stem", "q.stem"]);
    expect(read.appearance.styles?.paragraphs["q.3.stem"]?.id).toBe("q.3.stem");
    expect(chalkLeeCategoriesByKind(read)).toBe(read);
    expect(chalkLeeCategoriesByClass(read)).toBe(read);
  });

  it("reads kinds named in the sheet as the classes printing what they printed", async () => {
    const document = {
      schemaVersion: "chalklee/0.3", id: "old", metadata: { title: "讲义", createdAt: date, updatedAt: date },
      appearance: { ...CHALKLEE_STANDARD_APPEARANCE, styles: { version: 1, paragraphs: { "q.1.stem": { id: "q.1.stem", name: "例题的题干", look: { color: "#aa0000" } } },
        categories: { 1: { name: "例题" }, 2: { name: "练习", brackets: true }, 4: { name: "变式", numberStyle: "sub" }, 5: { name: "巩固", label: "" } } } },
      content: { type: "doc", content: [
        question("a", { category: 1 }), question("b", { category: 2 }), question("c", { category: 4 }), question("d", { category: 5 }), question("e")
      ] }
    } as unknown as ChalkLeeDocument;
    const read = chalkLeeCategoriesByClass(document);
    expect((read.content.content as any[]).map(node => node.attrs.category ?? null)).toEqual([2, 3, 4, 5, null]);
    expect(read.appearance.styles?.categories).toEqual({ 3: { brackets: true }, 4: { label: "变式", numberStyle: "sub" }, 5: {} });
    expect(Object.keys(read.appearance.styles?.paragraphs ?? {})).toEqual(["q.2.stem"]);
    expect(chalkLeeCategoriesByClass(read)).toBe(read);
    const opened = await readChalkLeeArchive(await createChalkLeeArchive(document));
    expect((opened.document.content.content as any[]).map(node => node.attrs.category ?? null)).toEqual([2, 3, 4, 5, null]);
  });
});


describe("boxes numbering the single question they hold, as documents had them until 2026-12-17", () => {
  const box = (id: string, styleRef: string, content: unknown[], label?: string) => ({ type: "box", attrs: { id, styleRef, ...(label !== undefined ? { label } : {}) }, content });
  const numbered = (label: string, more: Record<string, unknown> = {}) => ({ ...exampleStyle, frame: { ...exampleStyle.frame, label, numbered: true, ...more } });
  // What the paper prints for each box and each question a class numbers, in order.
  const printed = (document: ChalkLeeDocument) => {
    const counter = chalkLeeQuestionCounter({ ...document.appearance });
    const classNumber = (node: any) => {
      const count = counter.category(node);
      const look = chalkLeeCategoryNumbering(document.appearance.styles, node.attrs.category);
      if (!count || !look) return null;
      const text = chalkLeeCategoryNumberText({ ...look, brackets: false }, count.count, count.lead);
      return look.brackets ? `【${text}】` : text;
    };
    return (document.content.content as any[]).flatMap(node => {
      if (node.type === "question") return node.attrs.category ? [classNumber(node)] : [];
      if (node.type !== "box") return [];
      const number = counter.box(node, node.content);
      for (const child of node.content) if (child.type === "question") counter.category(child);
      return [number?.title ?? null];
    });
  };
  const paper = () => ({
    schemaVersion: "chalklee/0.3", id: "old", metadata: { title: "讲义", createdAt: date, updatedAt: date },
    appearance: { ...CHALKLEE_STANDARD_APPEARANCE, boxStyles: { ...CHALKLEE_STANDARD_APPEARANCE.boxStyles, "box.example": numbered("例"),
      "box.variant": numbered("变式", { numberStyle: "sub", numberBrackets: true }), "box.whole": numbered("例题"), "box.method": numbered("方法") } },
    content: { type: "doc", content: [
      box("b1", "box.example", [question("q1", { number: { mode: "fixed", label: "1" } })]),
      box("b2", "box.variant", [question("q2")]),
      box("b3", "box.variant", [question("q3")]),
      box("b4", "box.example", [question("q4")]),
      box("b5", "box.whole", [question("q5")]),
      box("b6", "box.method", [paragraph("m")]),
      question("q6")
    ] }
  }) as unknown as ChalkLeeDocument;

  it("give the question the class its title prints, which then frames and numbers it as the box did", () => {
    const before = paper(), read = chalkLeeBoxedQuestionsByClass(before);
    const shape = (read.content.content as any[]).map(node => node.type === "box" ? `box:${node.attrs.id}` : `${node.attrs.id}:${node.attrs.category ?? "-"}`);
    // 例 is 二类's prefix and 变式 starts a class of its own; 例题, counted apart from 例 as the boxes were, is left as
    // it was, as are a box of no question and a question outside.
    expect(shape).toEqual(["q1:2", "q2:4", "q3:4", "q4:2", "box:b5", "box:b6", "q6:-"]);
    expect(read.appearance.styles?.categories).toEqual({
      2: { boxStyleRef: "box.example" }, 4: { label: "变式", numberStyle: "sub", brackets: true, boxStyleRef: "box.variant" }
    });
    // A number written by hand no longer says anything: the class counts.
    expect((read.content.content as any[])[0].attrs.number).toEqual({ mode: "auto" });
    expect(printed(before)).toEqual(["例1", "【变式1-1】", "【变式1-2】", "例2", "例题1", "方法1"]);
    expect(printed(read)).toEqual(printed(before));
    expect(chalkLeeBoxedQuestionsByClass(read)).toBe(read);
  });

  it("take a box out from around a question that has its class already, the class taking the box's frame", () => {
    const before = paper();
    const content = before.content.content as any[];
    content[0] = box("b1", "box.example", [question("q1", { category: 2, number: { mode: "fixed", label: "例1" } })]);
    content[3] = box("b4", "box.example", [question("q4", { category: 2 })]);
    const read = chalkLeeBoxedQuestionsByClass(before);
    const shape = (read.content.content as any[]).map(node => node.type === "box" ? `box:${node.attrs.id}` : `${node.attrs.id}:${node.attrs.category ?? "-"}`);
    expect(shape).toEqual(["q1:2", "q2:4", "q3:4", "q4:2", "box:b5", "box:b6", "q6:-"]);
    expect(read.appearance.styles?.categories?.[2]).toEqual({ boxStyleRef: "box.example" });
    // Its number stays as the question had it.
    expect((read.content.content as any[])[0].attrs.number).toEqual({ mode: "fixed", label: "例1" });
  });

  it("copy a box style other boxes still use for the class, so each changes apart", () => {
    const before = paper();
    const content = before.content.content as any[];
    content[5] = box("b6", "box.example", [paragraph("m")]);
    const read = chalkLeeBoxedQuestionsByClass(before);
    expect(read.appearance.styles?.categories?.[2]?.boxStyleRef).toBe("class.2");
    expect(read.appearance.boxStyles?.["class.2"]).toEqual(read.appearance.boxStyles?.["box.example"]);
  });

  it("are read so when the file opens", async () => {
    const before = paper();
    const read = await readChalkLeeArchive(await createChalkLeeArchive(before));
    expect((read.document.content.content as any[])[1].attrs.category).toBe(4);
  });
});

describe("classes drawn in a badge, as templates drew 例 and 练习 until 2026-12-18", () => {
  const LABEL = "[data-chalklee-box] > [data-chalklee-frame-label]";
  // The number on white in the words' colour (双色), or on a colour of its own on a slant (斜标), left of the first line.
  const badge = (words: string, number: string, slash = false) => ({
    paddingPt: { top: 2, right: 0, bottom: 2, left: 0 }, frame: { label: "例", accentColor: words },
    css: [`${LABEL} { top: 2pt; left: auto; right: calc(100% - 3.2em + 5pt); }`,
      `${LABEL} > .chalklee-question-frame-label-text { color: #ffffff; background: ${words}; }`,
      slash ? `${LABEL} > [data-chalklee-frame-number] { color: #ffffff; background: ${number}; clip-path: polygon(4pt 0, 100% 0, 100% 100%, 0 100%); }`
        : `${LABEL} > [data-chalklee-frame-number] { color: ${number}; background: #ffffff; }`].join(" ")
  });
  const paper = (categories: Record<string, unknown>) => ({
    schemaVersion: "chalklee/0.3", id: "badges", metadata: { title: "讲义", createdAt: date, updatedAt: date },
    appearance: { ...CHALKLEE_STANDARD_APPEARANCE, design: { css: ":root { --design-primary: #1f2d5c; --design-secondary: #cc4e00; }" },
      boxStyles: { ...CHALKLEE_STANDARD_APPEARANCE.boxStyles, "box.example": badge("#1f2d5c", "#cc4e00", true), "box.practice": badge("#0d8a7c", "#0d8a7c"),
        "box.frame": { border: { style: "solid", widthPt: .75, color: "#111111" }, frame: { label: "例题" } } },
      styles: { version: 1, paragraphs: {}, categories } },
    content: { type: "doc", content: [question("q1", { category: 2 }), question("q2", { category: 3 })] }
  }) as unknown as ChalkLeeDocument;

  it("number the class in the badge's look and colours, with no frame", () => {
    const read = chalkLeeClassBadgesAsNumbers(paper({ 2: { boxStyleRef: "box.example" }, 3: { label: "练习", boxStyleRef: "box.practice", brackets: true } }));
    // 斜标 on the template's own two colours says none of them; 双色 in a colour of its own keeps it.
    // 练习, 三类's own prefix anyway, is not written either.
    expect(read.appearance.styles?.categories).toEqual({ 2: { numberLook: "slash" }, 3: { numberLook: "duo", color: "#0d8a7c" } });
  });

  it("leave a class in a frame as it is", () => {
    const before = paper({ 2: { boxStyleRef: "box.frame" } });
    expect(chalkLeeClassBadgesAsNumbers(before)).toBe(before);
  });

  it("are read so when the file opens", async () => {
    const read = await readChalkLeeArchive(await createChalkLeeArchive(paper({ 2: { boxStyleRef: "box.example" } })));
    expect(read.document.appearance.styles?.categories?.[2]).toEqual({ numberLook: "slash" });
  });
});
