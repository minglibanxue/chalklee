import { describe, expect, it } from "vitest";
import type { OutlineItem } from "../viewers/types";
import { outlineAtDepth, outlineDepthChoice, outlineDepthChoices } from "./outlineDepth";

const heading = (id: string, level: number): OutlineItem => ({ id, label: id, level, kind: "heading" });
const question = (id: string): OutlineItem => ({ id, label: id, level: 4, kind: "question" });
const handout = [heading("title", 1), heading("a", 2), heading("a1", 3), question("q1"), heading("b", 2), heading("b1", 3), heading("b11", 4), question("q2")];
const labels = (outline: OutlineItem[], markdown = false) => outlineDepthChoices(outline, markdown).map(choice => choice.label);
const at = (outline: OutlineItem[], depth: Parameters<typeof outlineDepthChoice>[1], markdown = false) =>
  outlineAtDepth(outline, outlineDepthChoice(outlineDepthChoices(outline, markdown), depth, markdown)).map(item => item.id);

describe("outline depth", () => {
  it("offers only the depths that tell the document apart, by the names its headings go by", () => {
    expect(labels(handout)).toEqual(["标题和题目", "所有标题", "到标题 2", "到标题 1"]);
    expect(labels(handout.filter(item => item.kind === "heading"), true)).toEqual(["所有标题", "到标题 3", "到标题 2"]);
    expect(labels([heading("title", 1), heading("a", 2), question("q1")])).toEqual(["标题和题目", "所有标题"]);
    expect(labels([question("q1")])).toEqual([]);
    // The answers collected at the end are no section of the paper's own.
    expect(labels([heading("title", 1), heading("a", 2), heading("chalklee_output_appendix", 1)])).toEqual(["所有标题"]);
  });

  it("lists the headings down to the depth", () => {
    expect(at(handout, "questions")).toEqual(handout.map(item => item.id));
    expect(at(handout, "headings")).toEqual(["title", "a", "a1", "b", "b1", "b11"]);
    expect(at(handout, 2)).toEqual(["title", "a", "a1", "b", "b1"]);
    expect(at(handout, 1)).toEqual(["title", "a", "b"]);
    expect(at([heading("a", 1), heading("a1", 2), heading("b", 1)], 1, true)).toEqual(["a", "b"]);
  });

  it("keeps an outline to find a place by where a document has no such depth", () => {
    expect(at([question("q1"), question("q2")], 1)).toEqual(["q1", "q2"]);
    expect(at([heading("a1", 4), question("q1"), heading("b1", 4)], 1)).toEqual(["a1", "b1"]);
    expect(at([heading("title", 1), heading("a1", 3), question("q1")], 1)).toEqual(["title", "a1"]);
    expect(at([heading("a", 2), question("q1"), heading("b", 2)], 3)).toEqual(["a", "b"]);
  });
});
