import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { captureChalkLeeZoomAnchor, restoreChalkLeeZoomAnchor } from "./pageView";

afterEach(() => { vi.unstubAllGlobals(); });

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
