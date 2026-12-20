import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chalkLeeNumberHang, chalkLeePressOnQuestionNumber } from "./questionDrag";

type Box = { left: number; top: number; right: number; bottom: number; width: number; height: number };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height, right: left + width, bottom: top + height });

/** A question 600px wide on a paper drawn at `scale`, its words `room` px in and its 24px number just before them. */
function printed(room: number, { scale = 1, pieces, border = 0 }: { scale?: number; pieces?: Box[]; border?: number } = {}) {
  const { window, document } = parseHTML('<section class="chalklee-question-object" data-stem-empty="false"><div class="chalklee-question-object-content"><div data-node-view-content-react=""><div data-chalklee-region="stem"><p>题干</p></div></div></div></section>');
  const question = document.querySelector("section") as unknown as HTMLElement, paragraph = document.querySelector("p") as unknown as HTMLElement;
  const line = box(100 + room * scale, 50, 200 * scale, 20 * scale);
  Object.defineProperty(question, "clientLeft", { value: border });
  Object.defineProperty(question, "getClientRects", { value: () => pieces ?? [box(100 - border * scale, 50, (600 + border) * scale, 40 * scale)] });
  Object.defineProperty(paragraph, "offsetWidth", { value: 600 });
  Object.defineProperty(paragraph, "getBoundingClientRect", { value: () => box(100, 50, 600 * scale, 40 * scale) });
  vi.stubGlobal("Element", window.Element);
  vi.stubGlobal("document", { createRange: () => ({ selectNodeContents: () => undefined, getClientRects: () => [line] }) });
  vi.stubGlobal("getComputedStyle", (_element: Element, pseudo?: string) => pseudo
    ? { content: '"2."', width: "24px", marginRight: "0px" }
    : { paddingLeft: `${room}px`, lineHeight: "20px", fontSize: "14px" });
  return { question, paragraph };
}

afterEach(() => vi.unstubAllGlobals());

describe("the number printed beside a question's first line", () => {
  it("hangs out of the question only where the document takes its room away", () => {
    expect(chalkLeeNumberHang(printed(24).question)).toBe(0);
    expect(chalkLeeNumberHang(printed(0).question)).toBe(24);
    expect(chalkLeeNumberHang(printed(10, { scale: 2 }).question)).toBe(14);
  });

  it("is measured from the piece of the question its first line is in, and not from the border that takes it in", () => {
    expect(chalkLeeNumberHang(printed(0, { pieces: [box(-600, 700, 600, 2), box(100, 50, 600, 40)] }).question)).toBe(24);
    expect(chalkLeeNumberHang(printed(0, { border: 24 }).question)).toBe(24);
  });

  it("takes a click inside the question and out in the margin, and no click on the words", () => {
    const inside = printed(24);
    expect(chalkLeePressOnQuestionNumber(inside.question, inside.paragraph, 110, 60)).toBe(true);
    expect(chalkLeePressOnQuestionNumber(inside.question, inside.paragraph, 130, 60)).toBe(false);
    const hanging = printed(0);
    expect(chalkLeePressOnQuestionNumber(hanging.question, hanging.paragraph, 85, 60)).toBe(true);
    expect(chalkLeePressOnQuestionNumber(hanging.question, hanging.paragraph, 110, 60)).toBe(false);
    expect(chalkLeePressOnQuestionNumber(hanging.question, hanging.paragraph, 85, 85)).toBe(false);
  });
});
