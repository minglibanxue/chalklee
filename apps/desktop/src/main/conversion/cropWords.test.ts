import { describe, expect, it } from "vitest";
import { keepOffWords } from "./pdfFigureFidelity";

describe("a crop that grows to finish its strokes", () => {
  const before: [number, number, number, number] = [100, 500, 500, 110];

  it("stops at the words beyond each of its edges", () => {
    expect(keepOffWords([100, 500, 500, 150], before, [[90, 628, 400, 16]])).toEqual([100, 500, 500, 127]);
    expect(keepOffWords([100, 460, 500, 150], before, [[90, 470, 400, 16]])).toEqual([100, 487, 500, 123]);
    expect(keepOffWords([40, 500, 620, 110], before, [[30, 540, 50, 16], [620, 540, 60, 16]])).toEqual([81, 500, 538, 110]);
  });

  it("grows where nothing is in its way, and is never smaller than it was", () => {
    expect(keepOffWords([90, 490, 520, 130], before, [[90, 700, 400, 16], [700, 500, 100, 16]])).toEqual([90, 490, 520, 130]);
    // Words that touch the crop already, or are inside it.
    expect(keepOffWords([100, 500, 500, 150], before, [[90, 609, 400, 30]])).toEqual(before);
    expect(keepOffWords([90, 490, 520, 130], before, [[200, 540, 60, 16]])).toEqual([90, 490, 520, 130]);
  });
});
