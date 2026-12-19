import { describe, expect, it } from "vitest";
import { chalkLeeSchemaErrors, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../document/newDocument";
import { extractKnowledgeEntries } from "./knowledge";
import { knowledgeEditTarget, knowledgeContentKey, withEditedKnowledge, withKnowledgeCopyEdit, withKnowledgeEditUndone } from "./knowledgeEdit";
import { knowledgeMarkState } from "./knowledgeMarks";
import { nodeText } from "./search";

const text = (value: string) => ({ type: "text", text: value });
const paragraph = (id: string, value: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [text(value)] });
const heading = (id: string, level: number, value: string, attrs: Record<string, unknown> = {}) => ({ type: "heading", attrs: { id, level, ...attrs }, content: [text(value)] });
const question = (id: string, stem: string) => ({
  type: "question", attrs: { id, number: { mode: "auto" } },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }]
});

function documentWith(content: unknown[], marked = false): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument("讲义");
  // As documents made before knowledge was said on its blocks are: it is found by their headings.
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  if (!marked) delete document.metadata.knowledgeMarked;
  return document;
}
const LONG = "滑片向右移动时接入电路的电阻变大，总电阻变大，电流变小，定值电阻两端电压变小。";
const file = { path: "/w/讲义.chalklee", relativePath: "讲义.chalklee", documentTitle: "讲义" };
const ids = (document: ChalkLeeDocument) => document.content.content.map(node => (node.attrs as { id: string }).id);
const words = (document: ChalkLeeDocument) => document.content.content.map(node => nodeText(node as never));
let counter = 0;
const createId = () => `new_${++counter}`;

/** A piece ChalkLee AI named, its heading saying only where it is, with a heading inside that leads into examples. */
const named = () => documentWith([
  heading("title", 1, "第一讲 数的整除"),
  heading("k1", 2, "一、知识要点和基本方法", { knowledge: { lastBlockId: "p2", title: "整除与同余", tags: ["整除"] } }),
  paragraph("p1", "能被 2 整除的数叫偶数。"),
  heading("lead", 3, "例题精讲"),
  paragraph("p2", "同余的数除以同一个数余数相同。"),
  question("q1", "求 24 的约数。")
], true);

describe("editing a piece of knowledge on its card", () => {
  it("shows it as its card does and opens what it says now", () => {
    const target = knowledgeEditTarget(named(), file.relativePath, "k1")!;
    expect(target.blocks.map(block => block.attrs?.id)).toEqual(["k1", "p1", "lead", "p2"]);
    expect(target.shown.map(block => nodeText(block as never))).toEqual(["整除与同余", "能被 2 整除的数叫偶数。", "同余的数除以同一个数余数相同。"]);
  });

  it("keeps its heading's words under its name and the heading the card left out, and runs to a paragraph added at its end", () => {
    const document = named();
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k1")!.shown);
    shown[1].content = [text("能被 2 整除的数叫偶数，否则叫奇数。")];
    shown.push(paragraph("added", "余数小于除数。"));
    const result = withEditedKnowledge(document, file.relativePath, "k1", shown, createId);
    expect(ids(result.document)).toEqual(["title", "k1", "p1", "lead", "p2", "added", "q1"]);
    expect(words(result.document).slice(1, 6)).toEqual(["一、知识要点和基本方法", "能被 2 整除的数叫偶数，否则叫奇数。", "例题精讲", "同余的数除以同一个数余数相同。", "余数小于除数。"]);
    expect(knowledgeMarkState(result.document).marks).toEqual({ k1: { lastBlockId: "added", title: "整除与同余", tags: ["整除"] } });
    expect(result.renamed).toBe(false);
    const [entry] = extractKnowledgeEntries(result.document, file);
    expect(entry).toMatchObject({ knowledgeId: "k1", title: "整除与同余", blockCount: 5 });
    expect(chalkLeeSchemaErrors(result.document)).toEqual([]);
  });

  it("takes words typed over its name as its heading and its name", () => {
    const document = named();
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k1")!.shown);
    shown[0].content = [text("整除的特征")];
    const result = withEditedKnowledge(document, file.relativePath, "k1", shown, createId);
    expect(result.renamed).toBe(true);
    expect(words(result.document)[1]).toBe("整除的特征");
    expect(knowledgeMarkState(result.document).marks.k1).toEqual({ lastBlockId: "p2", tags: ["整除"] });
    expect(extractKnowledgeEntries(result.document, file)[0].title).toBe("整除的特征");
  });

  it("moves its mark to a new first block and leaves out the empty line the editor keeps after it", () => {
    const document = named();
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k1")!.shown).slice(1);
    shown.push({ type: "paragraph", attrs: { id: "trail" } } as never);
    const result = withEditedKnowledge(document, file.relativePath, "k1", shown, createId);
    expect(ids(result.document)).toEqual(["title", "p1", "lead", "p2", "q1"]);
    expect(result.knowledgeId).toBe("p1");
    expect(knowledgeMarkState(result.document).marks).toEqual({ p1: { lastBlockId: "p2", title: "整除与同余", tags: ["整除"] } });
  });

  it("marks a document found by its headings as it was found, so the edit changes no other piece", () => {
    const document = documentWith([
      heading("k1", 2, "【考点一】滑动变阻器"), paragraph("a", LONG), question("q1", "闭合开关后滑片向右移动……"),
      heading("k2", 2, "【考点二】开关通断"), paragraph("b", LONG), question("q2", "开关 S 由断开到闭合……")
    ]);
    const before = extractKnowledgeEntries(document, file).map(entry => [entry.knowledgeId, entry.blockCount]);
    expect(before).toEqual([["k1", 2], ["k2", 2]]);
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k2")!.shown);
    shown[1].content = [text(`${LONG}开关断开时电路中没有电流。`)];
    const result = withEditedKnowledge(document, file.relativePath, "k2", shown, createId);
    expect(result.document.metadata.knowledgeMarked).toBe(true);
    expect(extractKnowledgeEntries(result.document, file).map(entry => [entry.knowledgeId, entry.blockCount])).toEqual(before);
  });

  it("refuses an edit that leaves nothing, holds a question or starts with something that cannot start a piece", () => {
    const document = named();
    expect(() => withEditedKnowledge(document, file.relativePath, "k1", [{ type: "paragraph", attrs: { id: "x" } }], createId)).toThrow("知识不能为空");
    expect(() => withEditedKnowledge(document, file.relativePath, "k1", [paragraph("x", "讲解"), question("q9", "题")], createId)).toThrow("不能放题目");
    expect(() => withEditedKnowledge(document, file.relativePath, "gone", [paragraph("x", "讲解")], createId)).toThrow("已不存在");
  });

  it("is put back by undoing, unless the piece has changed since", () => {
    const document = named();
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k1")!.shown);
    shown.push(paragraph("added", "余数小于除数。"));
    const edited = withEditedKnowledge(document, file.relativePath, "k1", shown, createId);
    const change = { before: edited.before, after: edited.after, marks: edited.marks };
    const undone = withKnowledgeEditUndone(edited.document, change, new Map())!;
    expect(ids(undone)).toEqual(ids(document));
    expect(knowledgeMarkState(undone)).toEqual(knowledgeMarkState(document));
    const changedAgain = structuredClone(edited.document);
    ((changedAgain.content.content as unknown as Array<{ attrs: { id: string }; content: unknown[] }>).find(node => node.attrs.id === "added")!).content = [text("改过了")];
    expect(withKnowledgeEditUndone(changedAgain, change, new Map())).toBeNull();
  });

  it("reaches a copy in another document that reads the same, keeping its own ids, and not one that reads differently", () => {
    const document = named();
    const shown = structuredClone(knowledgeEditTarget(document, file.relativePath, "k1")!.shown);
    shown[1].content = [text("能被 2 整除的数叫偶数，否则叫奇数。")];
    const edited = withEditedKnowledge(document, file.relativePath, "k1", shown, createId);
    const copy = documentWith([
      heading("c1", 2, "一、知识要点和基本方法", { knowledge: { lastBlockId: "c3", title: "整除与同余" } }),
      paragraph("c2", "能被 2 整除的数叫偶数。"),
      heading("c4", 3, "例题精讲"),
      paragraph("c3", "同余的数除以同一个数余数相同。")
    ], true);
    const result = withKnowledgeCopyEdit(copy, "副本.chalklee", "c1", { before: edited.before, after: edited.after, renamed: false }, new Map(), new Map(), createId)!;
    expect(ids(result.document)).toEqual(["c1", "c2", "c4", "c3"]);
    expect(words(result.document)[1]).toBe("能被 2 整除的数叫偶数，否则叫奇数。");
    expect(knowledgeContentKey(result.after, new Map())).toBe(knowledgeContentKey(edited.after, new Map()));
    const different = documentWith([heading("c1", 2, "一、知识要点和基本方法", { knowledge: { lastBlockId: "c2" } }), paragraph("c2", "别的讲解。")], true);
    expect(withKnowledgeCopyEdit(different, "别处.chalklee", "c1", { before: edited.before, after: edited.after, renamed: false }, new Map(), new Map(), createId)).toBeNull();
  });
});
