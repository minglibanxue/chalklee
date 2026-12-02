import { describe, expect, it } from "vitest";
import type { ChalkLeeImageRedraw } from "@chalklee/format";
import { earlierChanges, earlierStep, figureStatus, keptStep, laterStep, shownStep, type FigureStep } from "./figureHistory";
import { FIGURE_EARLIER_MAX, FIGURE_EARLIER_MAX_LENGTH } from "./figureRedraw";

const drawn = (...lines: string[]): ChalkLeeImageRedraw => ({ tikz: lines.join("\n"), svg: `<svg>${lines.join()}</svg>` });
const step = (id: string, from: string | null, redraw?: ChalkLeeImageRedraw, rest: Partial<FigureStep> = {}): FigureStep =>
  ({ id, assetId: "asset", at: 0, kind: "revise", from, said: `改${id}`, ...(redraw ? { redraw } : {}), ...rest });
const first = step("first", null, drawn("a", "b"), { kind: "draw", said: undefined });
const second = step("second", "first", drawn("a", "c")), third = step("third", "second", drawn("d", "c"));
const back = (from: string): FigureStep => ({ id: "back", assetId: "asset", at: 0, kind: "original", from });

describe("going back and forward", () => {
  it("follows the drawing the document shows, step by step", () => {
    const steps = [first, second, third], at = (redraw: ChalkLeeImageRedraw) => shownStep(steps, redraw);
    expect(at(drawn("d", "c"))).toBe(third);
    expect([earlierStep(steps, third), earlierStep(steps, second), earlierStep(steps, first)]).toEqual([second, first, null]);
    expect([laterStep(steps, first), laterStep(steps, second), laterStep(steps, third)]).toEqual([second, third, null]);
    expect(at(drawn("unknown"))).toBeNull();
    expect([earlierStep(steps, null), laterStep(steps, null)]).toEqual([null, null]);
  });

  it("goes forward to what was made last, and back from a new drawing to the one before it", () => {
    const other = step("other", "first", drawn("x")), anew = step("anew", "other", drawn("y"), { kind: "draw", said: undefined });
    const steps = [first, second, step("no", "first"), other, anew, step("copied", "first", drawn("z"), { elsewhere: true })];
    expect(laterStep(steps, first)).toBe(other);
    expect(earlierStep(steps, anew)).toBe(other);
  });

  it("tells two steps that drew the same apart by the one given last", () => {
    const again = step("again", "second", first.redraw), steps = [first, second, again];
    expect(shownStep(steps, first.redraw!)).toBe(again);
    expect(shownStep(steps, first.redraw!, "first")).toBe(first);
    expect(shownStep(steps, first.redraw!, "second")).toBe(again);
  });
});

describe("what became of a picture", () => {
  it("is told by its steps and the document", () => {
    expect(figureStatus([], null, false)).toBe("none");
    expect(figureStatus([], null, true)).toBe("running");
    expect(figureStatus([step("no", null, undefined, { kind: "draw" })], null, false)).toBe("failed");
    expect(figureStatus([first], null, false)).toBe("original");
    expect(figureStatus([{ ...first, waits: true }], null, false)).toBe("review");
    expect(figureStatus([first], first.redraw!, false)).toBe("used");
    expect(figureStatus([first, back("first")], null, false)).toBe("original");
    // Brought back, or drawn again, after going back to the original.
    expect(figureStatus([first, back("first")], first.redraw!, false)).toBe("used");
    expect(figureStatus([first, back("first"), step("anew", null, drawn("n"), { kind: "draw", waits: true })], null, false)).toBe("review");
  });

  it("keeps the drawing shown before the original was restored, not just the last one made", () => {
    expect(keptStep([first, second, third, back("second")])).toBe(second);
    expect(keptStep([first, second, step("no", "second")])).toBe(second);
    expect(keptStep([first, back("missing")])).toBeNull();
  });

  it("is a picture's own in a copy of the document", () => {
    const copied = { ...first, elsewhere: true as const };
    expect([keptStep([copied]), figureStatus([copied], null, false)]).toEqual([null, "none"]);
    // Here the copy's drawing was turned down, whatever was done in the other document.
    expect(keptStep([copied, { ...second, elsewhere: true }, back("first")])).toBe(copied);
  });
});

describe("what was asked for before", () => {
  it("says what was kept, taken back and never made, with the lines that changed", () => {
    const undone = step("undone", "second", drawn("a", "c", "e")), failed = step("failed", "second");
    expect(earlierChanges([first, second, undone, failed, third], third)).toEqual([
      { said: "改second", outcome: "kept", removed: "b", added: "c" },
      { said: "改undone", outcome: "undone", removed: "", added: "e" },
      { said: "改failed", outcome: "failed" },
      { said: "改third", outcome: "kept", removed: "a", added: "d" }
    ]);
    expect(earlierChanges([first, second, third], first).map(change => change.outcome)).toEqual(["undone", "undone"]);
  });

  it("starts afresh from a new drawing", () => {
    const anew = step("anew", "third", drawn("n"), { kind: "draw", said: undefined }), next = step("next", "anew", drawn("m"));
    expect(earlierChanges([first, second, third, anew], anew)).toEqual([]);
    expect(earlierChanges([first, second, third, anew, next], next).map(change => change.said)).toEqual(["改next"]);
    // Back on the old drawing, what was asked of it counts again and what was asked of the new one does not.
    expect(earlierChanges([first, second, third, anew, next], third).map(change => change.said)).toEqual(["改second", "改third"]);
  });

  it("leaves out what was only tried in a copy of the document", () => {
    const elsewhere = { elsewhere: true as const };
    const tried = { ...step("tried", "second", drawn("t")), ...elsewhere }, failed = { ...step("failed", "second"), ...elsewhere };
    expect(earlierChanges([{ ...first, ...elsewhere }, { ...second, ...elsewhere }, tried, failed, third], third).map(change => change.said)).toEqual(["改second", "改third"]);
  });

  it("counts repeated lines and leaves out long changes and old requests", () => {
    const start = step("start", null, drawn("same", "same"), { kind: "draw" }), fewer = step("fewer", "start", drawn("same"));
    expect(earlierChanges([start, fewer], fewer)[0]).toMatchObject({ removed: "same", added: "" });
    const long = step("long", "start", drawn("x".repeat(FIGURE_EARLIER_MAX_LENGTH + 1)));
    expect(earlierChanges([start, long], long)).toEqual([{ said: "改long", outcome: "kept" }]);

    const many = [start];
    for (let i = 0; i < 10; i++) many.push(step(String(i), many.at(-1)!.id, drawn(String(i))));
    expect(earlierChanges(many, many.at(-1)!).map(change => change.said)).toEqual([4, 5, 6, 7, 8, 9].map(i => `改${i}`).slice(-FIGURE_EARLIER_MAX));
    // The oldest steps are gone: what is left still makes sense.
    expect(earlierChanges(many.slice(5), many.at(-1)!).map(change => change.said)).toEqual([5, 6, 7, 8, 9].map(i => `改${i}`));
  });

  it("is nothing for a drawing nothing is known about", () => {
    expect(earlierChanges([first, second], null)).toEqual([]);
  });

  it("ends even when damaged steps refer to each other", () => {
    const a = step("a", "b", drawn("a")), b = step("b", "a", drawn("b"));
    expect(earlierChanges([a, b], b).length).toBeLessThanOrEqual(2);
  });
});
