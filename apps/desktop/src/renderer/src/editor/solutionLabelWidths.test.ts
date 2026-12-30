import { parseHTML } from "linkedom";
import { afterEach, expect, it, vi } from "vitest";
import { fitChalkLeeSolutionLabels } from "./solutionLabelWidths";

afterEach(() => vi.unstubAllGlobals());

const label = (width: number, left = 0) => ({
  position: "absolute", display: "block", width: width + "px", marginLeft: left + "px", fontSize: "12px"
});

it("shares the wider printed label, then releases its space when the label is shortened", () => {
  const { document } = parseHTML(`<article class="chalklee-paper">
    <div class="chalklee-question-object">
      <section data-chalklee-region="answer" data-label="参考答案">A</section>
      <section data-chalklee-region="analysis" data-label="【解析】">解：代入。</section>
    </div></article>`);
  const paper = document.querySelector("article") as unknown as HTMLElement;
  const question = paper.querySelector("div")!;
  let width = 70;
  vi.stubGlobal("getComputedStyle", (el: HTMLElement) => label(el.dataset.chalkleeRegion === "answer" ? 58 : width));
  const room = () => Number(question.dataset.solutionRoom);
  expect(fitChalkLeeSolutionLabels(paper)).toBe(true);
  expect(room()).toBeGreaterThan(70);
  expect(fitChalkLeeSolutionLabels(paper)).toBe(false);
  width = 35;
  fitChalkLeeSolutionLabels(paper);
  expect(room()).toBeGreaterThan(58);
  expect(room()).toBeLessThan(70);
  expect(question.lastElementChild!.textContent).toBe("解：代入。");
  question.querySelectorAll("section").forEach(region => region.dataset.label = "");
  fitChalkLeeSolutionLabels(paper);
  expect(question.dataset.solutionRoom).toBeUndefined();
});

it("keeps a hanging group heading clear of the first item without counting its nested label", () => {
  const { document } = parseHTML(`<article class="chalklee-paper" data-solution-labels="close">
    <div class="chalklee-question-object group">
      <section class="chalklee-group-solution" data-heading="【解析】" data-heading-ai>
        <section data-chalklee-region="analysis" data-label="解析">解：第一问。</section>
      </section>
      <section class="chalklee-group-solution" data-heading="">第二问。</section>
    </div></article>`);
  const paper = document.querySelector("article") as unknown as HTMLElement;
  vi.stubGlobal("getComputedStyle", (el: HTMLElement) => el.hasAttribute("data-heading-ai") ? label(96, -6) : label(140));
  fitChalkLeeSolutionLabels(paper);
  const room = Number(paper.querySelector("div")!.dataset.solutionRoom);
  expect(room).toBeGreaterThan(90);
  expect(room).toBeLessThan(96);
});
