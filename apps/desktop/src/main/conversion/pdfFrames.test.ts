import { describe, expect, it } from "vitest";
import type { ChalkLeeBlockNode } from "@chalklee/format";
import { wordSourceText } from "../../shared/conversion/wordSource";
import { framedImportBlocks } from "./pdfFrames";

const p = (id: string, text: string): ChalkLeeBlockNode => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const frame = { box: [80, 400, 800, 300] as [number, number, number, number], refs: [] as string[] };
const at = (y: number) => [100, y, 600, 20] as [number, number, number, number];

describe("what a PDF page frames", () => {
  it("reads the blocks a frame holds as one table of one cell, in their place, by the lines it lists or where they are", () => {
    const blocks = [p("a", "四、语法"), p("b", "▼分类：定冠词、不定冠词、零冠词"), { type: "image", attrs: { id: "c", assetId: "c", widthPt: 10, heightPt: 10 } } as ChalkLeeBlockNode, p("d", "▼位置：名词前面"), p("e", "五、作文")];
    const places: Record<string, [number, number, number, number]> = { a: at(350), b: at(420), d: at(600), e: at(750) };
    const { blocks: framed, places: added } = framedImportBlocks(blocks, [frame], block => places[block.attrs.id as string]);
    expect(framed.map(block => block.type)).toEqual(["paragraph", "table", "paragraph"]);
    const table = framed[1] as any;
    expect(table.content[0].content[0].content.map((block: ChalkLeeBlockNode) => block.attrs.id)).toEqual(["b", "c", "d"]);
    expect(added[table.attrs.id]).toEqual(frame.box);
    expect(framedImportBlocks(blocks, [{ ...frame, refs: ["b", "d"] }], () => undefined).blocks.map(block => block.type)).toEqual(["paragraph", "table", "paragraph"]);
    // One with no place, last on the page, goes with the frame above it when the frame goes on below; not when it ends there.
    const last = [p("a", "四、语法"), p("b", "▼分类：定冠词、不定冠词、零冠词"), p("c", "【除：the United States 美国】")];
    const cells = (bottom: number) => (framedImportBlocks(last, [{ ...frame, box: [80, 400, 800, bottom - 400] }], block => block.attrs.id === "c" ? undefined : places[block.attrs.id as string]).blocks[1] as any)?.content[0].content[0].content.length;
    expect(cells(700)).toBe(2);
    expect(cells(442)).toBe(1);
  });

  it("makes a title the frame opens with a bold line, as a cell holds no heading", () => {
    const heading = { type: "heading", attrs: { id: "h", level: 3 }, content: [{ type: "text", text: "方法总结" }] } as ChalkLeeBlockNode;
    const framed = framedImportBlocks([heading, p("b", "先找等量关系，再列方程。")], [{ ...frame, refs: ["h", "b"] }], () => undefined).blocks[0] as any;
    expect(framed.content[0].content[0].content[0]).toMatchObject({ type: "paragraph", content: [{ text: "方法总结", marks: [{ type: "bold" }] }] });
  });

  it("leaves a frame round a question, an answer or choices, and numbered points of knowledge are framed", () => {
    const framed = (...texts: string[]) => framedImportBlocks(texts.map((text, index) => p(`x${index}`, text)), [{ ...frame, refs: texts.map((_, index) => `x${index}`) }], () => undefined).blocks.map(block => block.type);
    expect(framed("例1 计算 3+5。")).toEqual(["paragraph"]);
    expect(framed("解析", "延长 AD 至 A′，使 AD = DA′。")).toEqual(["paragraph", "paragraph"]);
    expect(framed("分析与解由观察可以知道，前两行都相同。")).toEqual(["paragraph"]);
    expect(framed("3. 下列说法正确的是（　　）", "A. 甲 B. 乙")).toEqual(["paragraph", "paragraph"]);
    expect(framed("1. 求 x 的值？")).toEqual(["paragraph"]);
    expect(framed("1. 复杂的图形是由若干个基本图形复合而成。", "2. 用字母表示相等的角，设而不求。").map(String)).toEqual(["table"]);
    expect(wordSourceText(framedImportBlocks([p("k", "要点")], [{ ...frame, refs: ["k"] }], () => undefined).blocks[0])).toContain("要点");
  });
});
