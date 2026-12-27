import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentOutputOptions } from "../../../shared/document/output";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { createChalkLeePaginatedPrintRoot } from "./paginatedPrint";

const SHEET = 100, COLUMN_HEIGHT = 80, COLUMN = 50;
type Box = { left: number; width: number; top: number; height: number; bottom: number };
const box = (top: number, height: number, left = 0, width = 40): Box => ({ left, width, top, height, bottom: top + height });

/**
 * A paper of blocks one under another, each `data-h` tall, laid out by adding the heights up: on the paper, and in the
 * copies printing makes of parts of it. With columns, each is as tall as COLUMN_HEIGHT and pages follow one another.
 */
function print(html: string, { sheets, columns = 1, paperClass = "", attributes = "", style = "", grown = "", options = {}, pages }: {
  options?: DocumentOutputOptions; sheets: number; columns?: number; paperClass?: string; attributes?: string; style?: string; grown?: string; pages?: number[];
}) {
  const running = Array.from({ length: sheets }, (_, i) => `<div class="chalklee-running-line" data-line="${i}">第${i + 1}页页脚</div>`).join("");
  const { document } = parseHTML(`<html><body><div id="editor"><article class="chalklee-paper ${paperClass}" data-column-count="${columns}" ${attributes}>
    ${style ? `<style data-chalklee-design-sheet>${style}</style>` : ""}
    <div class="chalklee-paper-sheets">${Array.from({ length: sheets }, (_, i) => `<div class="chalklee-paper-sheet" style="top:${i * SHEET}px"></div>`).join("")}</div>
    <div class="chalklee-paper-running">${running}</div>
    <div class="chalklee-editor-surface"><div class="chalklee-editor-content">${html}</div></div></article></div></body></html>`);
  const paper = document.querySelector("article") as unknown as HTMLElement, live = (node: Element) => node.closest("#editor") !== null;
  /** Without a box of its own, as the solutions' contents are: its blocks follow those before it. */
  const boxless = (node: HTMLElement) => node.matches(".chalklee-output-appendix-contents");
  const height = (node: HTMLElement): number => boxless(node) ? (Array.from(node.children) as HTMLElement[]).reduce((sum, child) => sum + height(child), 0) : node.style.position === "absolute" ? 0 : (node.style.height ? parseFloat(node.style.height) : Number(node.dataset.h ?? 0))
    + (grown && !live(node) && node.id === grown ? 3 : 0);
  /** How far down the text a block of its flow starts, the text itself starting at 0. */
  const along = (node: HTMLElement): number => {
    const flow = node.parentElement!; let at = flow.matches(".chalklee-editor-content") ? 0 : along(flow);
    for (const before of Array.from(flow.children) as HTMLElement[]) { if (before === node) break; at += height(before); }
    return at;
  };
  const rects = (node: HTMLElement): Box[] => {
    if (node.matches(".chalklee-paper-sheet")) return [box(parseFloat(node.style.top), 90, 0, 200)];
    if (node.matches(".chalklee-running-line")) return [box(Number(node.dataset.line) * SHEET + 82, 6, 0, 200)];
    if (node.matches(".chalklee-editor-content, .chalklee-editor-surface, .chalklee-paper")) return [box(0, sheets * SHEET, 0, columns * COLUMN - 10)];
    if (!node.closest(".chalklee-editor-content")) return [box(0, 0)];
    if (node.matches("[data-reach]")) return [box(along(node.closest<HTMLElement>("[data-h]")!), Number(node.dataset.reach))];
    if (boxless(node)) return [];
    const at = along(node), size = height(node);
    if (columns === 1) return [box(at, size)];
    const parts: Box[] = [];
    for (let from = at; from < at + size || !parts.length;) {
      const index = Math.floor(from / COLUMN_HEIGHT), until = Math.min(at + size, (index + 1) * COLUMN_HEIGHT);
      parts.push(box(Math.floor(index / columns) * SHEET + from % COLUMN_HEIGHT, until - from, index % columns * COLUMN));
      if (until === from) break;
      from = until;
    }
    return parts;
  };
  const prototype = document.defaultView!.HTMLElement.prototype as unknown as HTMLElement;
  prototype.getClientRects = function (this: HTMLElement) { return rects(this) as unknown as DOMRectList; };
  vi.spyOn(prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const all = rects(this).length ? rects(this) : [box(0, 0, 0, 0)], top = Math.min(...all.map(r => r.top)), left = Math.min(...all.map(r => r.left));
    return box(top, Math.max(...all.map(r => r.bottom)) - top, left, Math.max(...all.map(r => r.left + r.width)) - left) as DOMRect;
  });
  vi.stubGlobal("getComputedStyle", () => ({ columnHeight: `${COLUMN_HEIGHT}px`, rowGap: `${SHEET - COLUMN_HEIGHT}px`, columnGap: "10px", marginBottom: "0px" }));
  const before = document.body.innerHTML;
  const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("讲义").appearance.page, { ...options, pages })!;
  expect(document.body.innerHTML).toBe(before);
  return Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet"));
}
const shown = (sheet: Element) => Array.from(sheet.querySelectorAll<HTMLElement>("[data-h]")).filter(block => block.style.visibility !== "hidden" && !block.querySelector("[data-h]")).map(block => block.textContent);
/** Questions 1 to n, each as tall as `h`. */
const questions = (n: number, h: number) => Array.from({ length: n }, (_, i) => `<div id="q${i + 1}" data-h="${h}">第${i + 1}题</div>`).join("");

describe("a page that breaks inside a question", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("prints the questions on it and leaves out the rest, however long the paper is", () => {
    const sheets = print(questions(40, 30), { sheets: 12 });
    expect(shown(sheets[0])).toEqual(["第1题", "第2题", "第3题"]);
    // The question a page breaks in is whole on both sheets, each showing its own part.
    expect(shown(sheets[1])).toEqual(["第4题", "第5题", "第6题", "第7题"]);
    expect(shown(sheets[6])).toEqual(["第21题", "第22题", "第23题"]);
    expect(sheets.every(sheet => sheet.querySelectorAll(".chalklee-editor-content > *").length < 14)).toBe(true);
    // Its text stands as far down as on the paper.
    expect((sheets[6].querySelector(".chalklee-editor-content")!.firstElementChild as HTMLElement).style.height).toBe("600px");
  });

  it("prints a chosen page as it is among all of them", () => {
    const all = print(questions(40, 30), { sheets: 12 }), [only] = print(questions(40, 30), { sheets: 12, pages: [7] });
    expect(only.innerHTML).toBe(all[6].innerHTML);
  });

  it("keeps a picture that runs beside the questions after its own", () => {
    const html = '<div data-h="30">第1题</div><div data-h="60">第2题<img data-image-layout="wrap-right" data-reach="190"></div>' + questions(40, 30);
    const sheets = print(html, { sheets: 12 });
    expect(sheets[1].querySelector("img")).not.toBeNull();
    expect(sheets[2].querySelector("img")).not.toBeNull();
    expect(sheets[4].querySelector("img")).toBeNull();
  });

  it("goes on from the numbers of the blocks left out", () => {
    const list = Array.from({ length: 40 }, (_, i) => `<p data-chalklee-list="ordered" data-h="30">第${i + 1}项</p>`).join("");
    const [sheet] = print(list, { sheets: 12, pages: [7] });
    expect(shown(sheet)).toEqual(["第21项", "第22项", "第23项"]);
    expect(sheet.querySelectorAll('p[data-chalklee-list="ordered"]')).toHaveLength(40);
  });

  it("prints only its part of the solutions collected at the end", () => {
    const html = `${questions(4, 30)}<section class="chalklee-output-appendix" data-h="920"><h2 data-h="20">参考答案</h2><div class="chalklee-output-appendix-contents">${
      Array.from({ length: 30 }, (_, i) => `<article data-h="30">第${i + 1}题答案</article>`).join("")}</div></section>`;
    const sheets = print(html, { sheets: 11, paperClass: "solutions-at-end", options: { solutionPlacement: "end" } });
    expect(shown(sheets[5])).toEqual(["第13题答案", "第14题答案", "第15题答案"]);
    expect(shown(sheets[1])).toEqual(["第4题", "参考答案", "第1题答案", "第2题答案"]);
  });

  it("keeps every block's place in the order where the author's rules count them", () => {
    const [sheet] = print(questions(40, 30), { sheets: 12, pages: [7], style: ".chalklee-editor-content > :nth-child(2n) { color: blue }" });
    const blocks = Array.from(sheet.querySelectorAll<HTMLElement>(".chalklee-editor-content > *"));
    expect(blocks.map(block => block.id)).toEqual(Array.from({ length: 40 }, (_, i) => `q${i + 1}`));
    expect(shown(sheet)).toEqual(["第21题", "第22题", "第23题"]);
  });

  it("prints the whole text where a page would not come out the same", () => {
    const sheets = print(questions(40, 30), { sheets: 12, grown: "q21" });
    expect(sheets[6].textContent).toContain("第1题");
    expect(shown(sheets[5])).toEqual(["第17题", "第18题", "第19题", "第20题"]);
  });

  it("prints the whole text when the author's rules count it", () => {
    const sheets = print(questions(40, 30), { sheets: 12, style: ".chalklee-editor-content:has(table) p { color: red }" });
    expect(sheets[6].textContent).toContain("第1题");
  });

  it("has only its own header and footer", () => {
    const sheets = print(questions(40, 30), { sheets: 12 });
    expect(sheets.map(sheet => Array.from(sheet.querySelectorAll(".chalklee-running-line"), line => line.textContent))).toEqual(sheets.map((_, i) => [`第${i + 1}页页脚`]));
  });
});

describe("a paper in columns", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it("prints each page with the questions in its columns", () => {
    // Two columns of 80 a page: 160 of the text, or five and a third questions.
    const sheets = print(questions(48, 30), { sheets: 9, columns: 2 });
    expect(shown(sheets[0])).toEqual(["第1题", "第2题", "第3题", "第4题", "第5题", "第6题"]);
    expect(shown(sheets[4])).toEqual(["第22题", "第23题", "第24题", "第25题", "第26题", "第27题"]);
    // Four pages of two columns come before, but for the part of question 22 on the page before.
    expect((sheets[4].querySelector(".chalklee-editor-content")!.firstElementChild as HTMLElement).style.height).toBe("630px");
  });
});
