import { describe, expect, it } from "vitest";
import { chalkLeeStickyBarOffset } from "./QuestionNodeView";

describe("chalkLeeStickyBarOffset", () => {
  it("stays at 0 while the question's top bar is inside the viewport", () => {
    expect(chalkLeeStickyBarOffset({
      naturalTop: 120,
      barHeight: 30,
      questionBottom: 420,
      viewportTop: 80,
      zoom: 1
    })).toBe(0);
  });

  it("pins near the top of the viewport once a tall question scrolls past it", () => {
    expect(chalkLeeStickyBarOffset({
      naturalTop: -120,
      barHeight: 30,
      questionBottom: 500,
      viewportTop: 80,
      zoom: 1
    })).toBe(208);
  });

  it("converts screen pixels into unscaled paper pixels at non-100% zoom", () => {
    expect(chalkLeeStickyBarOffset({
      naturalTop: -112,
      barHeight: 30,
      questionBottom: 500,
      viewportTop: 80,
      zoom: 1.25
    })).toBe(160);
  });

  it("clamps before the bottom of the question so the bar scrolls away with it", () => {
    expect(chalkLeeStickyBarOffset({
      naturalTop: -200,
      barHeight: 30,
      questionBottom: 110,
      viewportTop: 80,
      zoom: 1
    })).toBe(276);

    expect(chalkLeeStickyBarOffset({
      naturalTop: -200,
      barHeight: 30,
      questionBottom: -180,
      viewportTop: 80,
      zoom: 1
    })).toBe(0);
  });

  it("steps past a clipped inter-page gap when scrolling across a page break", () => {
    expect(chalkLeeStickyBarOffset({
      naturalTop: -300,
      barHeight: 30,
      questionBottom: 600,
      viewportTop: 80,
      zoom: 1,
      pageGaps: [{ top: 96, bottom: 116 }]
    })).toBe(422);
  });
});
