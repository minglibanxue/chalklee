import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { captureChalkLeeZoomAnchor, pageSizePx, paperSheetGeometry, restoreChalkLeeZoomAnchor } from "./pageView";
import { paperDisplayGeometry } from "./viewport";

afterEach(() => { vi.unstubAllGlobals(); });

it("keeps one layout grid across displays without moving a zoomed sheet or its text", () => {
  const pitch = pageSizePx(createEmptyChalkLeeDocument("试卷")).height + DOCUMENT_PAGE_GAP_PX;
  const reference = paperDisplayGeometry(1, 1).zoom;
  for (const ratio of [1, 1.25, 1.5, 1.75, 2, 3]) {
    for (const scale of [.75, 1, 1.3, 2]) {
      const display = paperDisplayGeometry(scale, ratio, pitch * 10 * scale);
      expect(display.zoom * ratio).toBeCloseTo(reference);
      const onScreen = (y: number) => (y * display.scale - display.offset) * display.zoom;
      expect(onScreen(pitch * 10)).toBeCloseTo(0);
      expect(onScreen(pitch * 10 + 37)).toBeCloseTo(37 * scale);
    }
  }
});

it("locates a distant page and its preceding gap without mounting any sheets", () => {
  const { document } = parseHTML('<article class="chalklee-paper" data-zoom="0.86"></article>');
  const paper = document.querySelector("article")!;
  const model = createEmptyChalkLeeDocument("试卷");
  const pitch = (pageSizePx(model).height + DOCUMENT_PAGE_GAP_PX) * .86;
  const top = 75 - 9999 * pitch;
  paper.getBoundingClientRect = () => ({ top, left: 12, right: 692 } as DOMRect);
  const sheets = paperSheetGeometry(paper, model.appearance.page, 10000);
  expect(sheets.top(9999)).toBeCloseTo(75);
  expect(sheets.pageAt(top - 2)).toBeNull();
  expect(sheets.pageAt(top)).toBe(1);
  expect(sheets.pageAt(73)).toBe(9999);
  expect(sheets.pageAt(75)).toBe(10000);
  expect(sheets.pageAt(75 + pitch)).toBe(10000);
});

it("keeps the same part of the question under the pointer across zoom and repagination", () => {
  const { document, window } = parseHTML('<html><body><article><p data-node-id="q">Text</p></article></body></html>');
  const paper = document.querySelector("article")!;
  const question = paper.querySelector("p")!;
  vi.stubGlobal("document", document);
  vi.stubGlobal("Element", window.Element);
  vi.stubGlobal("CSS", { escape: (id: string) => id });
  vi.stubGlobal("getComputedStyle", () => ({ paddingLeft: "20px", paddingRight: "20px" }));
  document.elementFromPoint = () => question;
  const box = (top: number, height: number, width: number) => () => ({ top, height, width, left: 0 } as DOMRect);
  const scroller = document.body;
  Object.defineProperty(scroller, "clientWidth", { value: 840 });
  scroller.scrollTop = 1000;
  scroller.scrollLeft = 0;
  scroller.scrollTo = (options: ScrollToOptions | number = {}) => {
    if (typeof options === "number") throw Error("Expected scroll coordinates");
    scroller.scrollTop = options.top!;
    scroller.scrollLeft = options.left!;
  };
  paper.getBoundingClientRect = box(-1000, 4000, 800);
  question.getBoundingClientRect = box(100, 200, 300);
  const anchor = captureChalkLeeZoomAnchor(scroller, paper, { clientX: 400, clientY: 150 });

  paper.getBoundingClientRect = box(-1000, 8000, 1600);
  question.getBoundingClientRect = box(1200, 400, 600);
  restoreChalkLeeZoomAnchor(scroller, paper, anchor);
  expect([scroller.scrollTop, scroller.scrollLeft]).toEqual([2150, 400]);

  const replacement = document.createElement("p");
  replacement.dataset.nodeId = "q";
  question.replaceWith(replacement);
  paper.getBoundingClientRect = box(-2150, 4200, 800);
  replacement.getBoundingClientRect = box(-1000, 200, 300);
  restoreChalkLeeZoomAnchor(scroller, paper, anchor);
  expect([scroller.scrollTop, scroller.scrollLeft]).toEqual([1050, 0]);
});
