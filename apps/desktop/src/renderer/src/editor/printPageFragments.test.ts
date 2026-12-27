import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { createChalkLeePaginatedPrintRoot } from "./paginatedPrint";

const gap = (page: number) => `<span class="chalklee-page-gap" data-page="${page}" data-top="${page * 100 - 120}"></span>`;
const rect = (top: number, height = 10) => ({ left: 0, width: 60, top, height, bottom: top + height }) as DOMRect;

function snapshot(html: string, { pages, hidden = false, style = "", count = 3 }: {
  pages?: number[]; hidden?: boolean; style?: string; count?: number;
} = {}) {
  const sheets = Array.from({ length: count }, (_, i) =>
    `<div class="chalklee-paper-sheet" data-top="${i * 100}" style="top:${i * 100}px">页${i + 1}</div>`).join("");
  const { document } = parseHTML(`<html><body><div id="editor"><article class="chalklee-paper${hidden ? " hide-answers hide-notes" : ""}">
    ${style ? `<style data-chalklee-design-sheet>${style}</style>` : ""}
    <div class="chalklee-paper-sheets">${sheets}</div><div class="chalklee-editor-surface"><div class="chalklee-editor-content">${html}</div></div>
    </article></div></body></html>`);
  const paper = document.querySelector("article") as unknown as HTMLElement;
  const doc = paper.ownerDocument;
  const top = (node: Element, value: number) => node.closest("#editor") ? value : value % 100;
  vi.stubGlobal("getComputedStyle", () => ({ textAlign: "justify", textAlignLast: "auto", marginBottom: "0px" }));
  vi.spyOn(doc.defaultView!.HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const y = Number(this.dataset.top ?? 0);
    if (this.matches(".chalklee-paper-sheet")) return rect(y, 90);
    const delta = this.closest("#editor") ? 0 : Number(this.dataset.shift ?? 0);
    const height = this.matches("p") && !this.closest("#editor") ? 10 : Number(this.dataset.height ?? 10);
    return rect(top(this, y) + delta, height);
  });
  vi.spyOn(doc, "createRange").mockImplementation(() => {
    let run: Node;
    return {
      selectNodeContents: (node: Node) => { run = node; },
      getClientRects: () => [rect(top(run.parentElement!, Number(run.textContent)))]
    } as unknown as Range;
  });
  for (const link of paper.querySelectorAll<HTMLElement>("a")) link.getClientRects = () => [link.getBoundingClientRect()] as unknown as DOMRectList;
  const before = doc.body.innerHTML;
  const root = createChalkLeePaginatedPrintRoot(paper, createEmptyChalkLeeDocument("讲义").appearance.page, { pages })!;
  expect(doc.body.innerHTML).toBe(before);
  return Array.from(root.querySelectorAll<HTMLElement>(".chalklee-print-sheet"));
}

describe("independent sheet content", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("prints the question number once, resumes with the answer and keeps a selected sheet self-contained", () => {
    const question = '<div class="node-question" data-top="10"><section class="chalklee-question-object">' +
      '<div class="chalklee-question-object-content"><div data-node-view-content-react>' +
      '<section data-chalklee-region="stem" data-top="10">题干</section>' + gap(2) +
      '<section data-chalklee-region="answer" data-top="110">答案<img src="live.svg" data-chalklee-print-src="still.svg"></section>' +
      '</div></div><div class="chalklee-question-object-head">第5题</div></section></div>';
    const html = question + '<p data-top="155"><a href="#end" data-top="155">链接</a></p>' + gap(3) + '<p data-top="210">新题</p>';
    const sheets = snapshot(html);
    expect(sheets.map(page => page.textContent?.trim())).toEqual(["页1题干第5题", "页2答案链接", "页3新题"]);
    expect(sheets[1].querySelector("img")?.getAttribute("src")).toBe("still.svg");
    expect(sheets[1].querySelector("a")!.style.visibility).not.toBe("hidden");
    const [only] = snapshot(html, { pages: [2] });
    expect(only.innerHTML).toBe(sheets[1].innerHTML);
  });

  it("keeps all three pieces when two page boundaries are in the same paragraph", () => {
    const html = '<p data-top="10" data-height="210">10' + gap(2) + "110" + gap(3) + "210</p>";
    const parts = snapshot(html).map(sheet => sheet.querySelector("p")!);
    expect(parts.map(p => p.textContent)).toEqual(["10", "110", "210"]);
    expect(parts[0].style.textAlignLast).toBe("justify");
    expect(parts[1].style.textIndent).toBe("0");
    expect(parts[1].style.textAlignLast).toBe("justify");
    expect(parts[2].style.textAlignLast).not.toBe("justify");
  });

  it("omits hidden answer and note contents even with a template", () => {
    const html = '<p data-top="10">前文</p>' + gap(2) + '<div data-top="110">习题' +
      '<section data-chalklee-region="answer">解答<img src="answer.png"></section>' +
      '<div class="chalklee-question-note">教师备注</div></div>' + gap(3) + '<p data-top="210">后文</p>';
    const [second] = snapshot(html, { pages: [2], hidden: true, style: "p { color: black }" });
    expect(second.textContent?.trim()).toBe("页2习题");
    expect(second.querySelector("img")).toBeNull();
  });

  it("retains the continuous sheet when its measured last block moves after slicing", () => {
    const html = '<p data-top="10">甲</p>' + gap(2) +
      '<p data-top="110">乙</p><p data-top="160" data-shift="4">末行</p>' + gap(3) + '<p data-top="210">丙</p>';
    const [first, second, third] = snapshot(html);
    expect(first.textContent?.trim()).toBe("页1甲");
    expect(second.querySelector(".chalklee-page-gap")).not.toBeNull();
    expect(second.textContent).toContain("末行");
    expect(third.textContent?.trim()).toBe("页3丙");
  });

  it("keeps both sides of a crossing float together but can restart on the next sheet", () => {
    const html = '<div data-top="10">甲<img data-image-layout="wrap-left" data-top="60" data-height="70"></div>' +
      gap(2) + '<p data-top="135">乙</p>' + gap(3) + '<p data-top="210">丙</p>';
    const [first, second, third] = snapshot(html);
    expect(first.querySelector("img")).not.toBeNull();
    expect(second.querySelector("img")).not.toBeNull();
    expect(second.textContent).toContain("乙");
    expect(third.textContent?.trim()).toBe("页3丙");
  });
});
