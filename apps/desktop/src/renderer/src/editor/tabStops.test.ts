import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { chalkLeeCleanupScan } from "./cleanup";
import { chalkLeeExtensions } from "./editorSchema";
import { chalkLeeChangedTabStops, chalkLeeTabKeyTransaction, chalkLeeTabStops, chalkLeeTabStopsAttribute, chalkLeeTabStopsTransaction, chalkLeeTabTargets } from "./tabStops";

const schema = getSchema(chalkLeeExtensions);
const p = (id: string, words: string, attrs: Record<string, unknown> = {}) => ({ type: "paragraph", attrs: { id, ...attrs }, content: [{ type: "text", text: words }] });
const at = (...stops: number[]) => stops.map(positionPt => ({ positionPt }));
function open(content: unknown[], from?: number, to = from) {
  const doc = schema.nodeFromJSON({ type: "doc", content });
  const state = EditorState.create({ doc });
  return state.apply(state.tr.setSelection(from === undefined ? TextSelection.between(doc.resolve(0), doc.resolve(doc.content.size)) : TextSelection.create(doc, from, to)));
}

describe("a paragraph's tab stops", () => {
  it("are kept in order, without doubles or anything that is not one", () => {
    expect(chalkLeeTabStops([{ positionPt: 200, align: "right" }, { positionPt: 72 }, { positionPt: 72.4 }, { positionPt: -3 }, { positionPt: "x" }, null, { positionPt: 100, align: "decimal" }]))
      .toEqual([{ positionPt: 72 }, { positionPt: 100 }, { positionPt: 200, align: "right" }]);
    expect(chalkLeeTabStops("72")).toEqual([]);
    expect(chalkLeeTabStopsAttribute([{ positionPt: 200, align: "right" }, { positionPt: 72 }])).toBe("72 200:right");
    expect(chalkLeeTabStopsAttribute(null)).toBeNull();
  });

  it("are added, moved, given an alignment and taken away one at a time", () => {
    expect(chalkLeeChangedTabStops(at(72), { to: { positionPt: 36 } })).toEqual(at(36, 72));
    expect(chalkLeeChangedTabStops(at(36, 72), { at: 36, to: { positionPt: 100 } })).toEqual(at(72, 100));
    // Moved onto another, it takes its place.
    expect(chalkLeeChangedTabStops(at(36, 72), { at: 36, to: { positionPt: 72, align: "center" } })).toEqual([{ positionPt: 72, align: "center" }]);
    expect(chalkLeeChangedTabStops(at(36, 72), { at: 36 })).toEqual(at(72));
    expect(chalkLeeChangedTabStops(at(72), { at: 36, to: { positionPt: 100 } })).toEqual(at(72));
  });

  it("change in every selected paragraph in one step, each keeping its others, and never in a question's options", () => {
    const question = { type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [p("stem", "题干")] },
      { type: "optionGroup", content: [{ type: "option", attrs: { id: "o", label: "A" }, content: [p("choice", "选项")] }] }] };
    const state = open([p("a", "一", { tabStops: at(72) }), p("b", "二"), question]);
    const next = state.apply(chalkLeeTabStopsTransaction(state, { to: { positionPt: 144 } }));
    const stops: Record<string, unknown> = {};
    next.doc.descendants(node => { if (node.type.name === "paragraph") stops[node.attrs.id] = node.attrs.tabStops; });
    expect(stops).toEqual({ a: at(72, 144), b: at(144), stem: at(144), choice: null });
    const back = next.apply(chalkLeeTabStopsTransaction(next, { at: 144 }));
    expect(back.doc.eq(state.doc)).toBe(true);
  });

  it("go to the next line's paragraph with it", () => {
    const state = open([p("a", "姓名", { tabStops: at(72) })], 3);
    expect(state.apply(state.tr.split(3)).doc.child(1).attrs.tabStops).toEqual(at(72));
  });
});

describe("where the text after a tab starts", () => {
  const stops = [{ x: 100 }, { x: 200, align: "center" as const }, { x: 300, align: "right" as const }];
  const run = (before: number, after: number, x?: number) => ({ before, after, x });
  it("is on the stop, centred on it or ending at it, each tab going on to the next", () => {
    expect(chalkLeeTabTargets(stops, [run(0, 20, 30), run(20, 40), run(40, 50)], 4, 28)).toEqual([100, 180, 250]);
  });
  it("passes over the stops the words before have reached", () => {
    expect(chalkLeeTabTargets(stops, [run(0, 40, 130)], 4, 28)).toEqual([180]);
    // Too near to leave a gap.
    expect(chalkLeeTabTargets(stops, [run(0, 40, 98)], 4, 28)).toEqual([180]);
  });
  it("follows at once where the words are too long for the stop, and is a plain gap past the last", () => {
    expect(chalkLeeTabTargets(stops, [run(0, 150, 220), run(150, 10)], 4, 28)).toEqual([224, null]);
    expect(chalkLeeTabTargets(stops, [run(0, 10, 299)], 4, 28)).toEqual([null]);
  });
});

describe("Tab in a paragraph with stops", () => {
  const cell = (words: string, attrs = {}) => ({ type: "table", attrs: { id: "t" }, content: [{ type: "tableRow", content: [{ type: "tableCell", attrs: { id: "c" }, content: [p("in", words, attrs)] }] }] });
  it("puts in a tab, and is left to indent where there are none or words are selected", () => {
    const state = open([p("a", "姓名", { tabStops: at(72) })], 3);
    expect(state.apply(chalkLeeTabKeyTransaction(state, 24)!).doc.textContent).toBe("姓名\t");
    expect(chalkLeeTabKeyTransaction(state, 90)).not.toBeNull();
    expect(chalkLeeTabKeyTransaction(open([p("a", "姓名")], 3), 24)).toBeNull();
    expect(chalkLeeTabKeyTransaction(open([p("a", "姓名", { tabStops: at(72) })], 1, 3), 24)).toBeNull();
  });
  it("goes on to the next cell or part of a question past the last stop", () => {
    const table = open([cell("姓名", { tabStops: at(72) })]);
    const inside = table.apply(table.tr.setSelection(TextSelection.create(table.doc, 5)));
    expect(inside.selection.$from.parent.attrs.id).toBe("in");
    expect(chalkLeeTabKeyTransaction(inside, 24)).not.toBeNull();
    expect(chalkLeeTabKeyTransaction(inside, 80)).toBeNull();
    const question = open([{ type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [p("stem", "题干", { tabStops: at(72) })] }] }], 4);
    expect(chalkLeeTabKeyTransaction(question, 24)).not.toBeNull();
    expect(chalkLeeTabKeyTransaction(question, 80)).toBeNull();
  });
});

it("tidying spaces leaves the tabs that line text up", () => {
  const doc = (attrs = {}) => schema.nodeFromJSON({ type: "doc", content: [p("a", "\t甲\t\t乙\t", attrs)] });
  expect(chalkLeeCleanupScan(doc()).items.length).toBeGreaterThan(0);
  expect(chalkLeeCleanupScan(doc({ tabStops: at(72, 144) })).items).toEqual([]);
});
