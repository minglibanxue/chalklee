import { describe, expect, it } from "vitest";
import { chalkLeeQuestionCounter, chalkLeeSchemaErrors, validateChalkLeeSemantics, type ChalkLeeDocument, type ChalkLeeQuestionStyle } from "@chalklee/format";
import { agentDocumentOutline } from "../agent/documentEditing";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeFixedNumberRunsAfterEdit, chalkLeeFrameTitlesAsNumbers, chalkLeeQuestionNumbers, chalkLeeSequentialNumbersAsAuto } from "./numbering";
import { outputSolutionEntries } from "./output";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";

const example: ChalkLeeQuestionStyle = {
  border: { color: "#1d4e89", style: "solid", widthPt: .8 },
  frame: { label: "", design: "line", accentColor: "#1d4e89" }
};
const numbered: ChalkLeeQuestionStyle = { ...example, frame: { label: "例", design: "line", accentColor: "#1d4e89", numbered: true } };
const text = (value: string) => [{ type: "paragraph", attrs: { id: `p_${value}` }, content: [{ type: "text", text: value }] }];
const question = (id: string, number: unknown, extra: Record<string, unknown> = {}) => ({
  type: "question", attrs: { id, kind: "free-response", number, ...extra },
  content: [
    { type: "questionStem", attrs: { id: `${id}_stem` }, content: text(`题干 ${id}`) },
    { type: "questionAnswer", attrs: { id: `${id}_answer` }, content: text(`答案 ${id}`) }
  ]
});
const fixed = (label: string) => ({ mode: "fixed", label });

/** A converted handout: five examples titled 例1–例5 with no number of their own, then practice numbered 1–3. */
function handout(styles: Record<string, ChalkLeeQuestionStyle> = { "question.example": example }, titles: Array<string | null> = ["例1", "例2", "例3"]) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.appearance.questionStyles = { ...document.appearance.questionStyles, ...styles };
  document.content.content = [
    ...titles.map((title, index) => question(`e${index + 1}`, { mode: "none" }, { styleRef: Object.keys(styles)[0], ...(title === null ? {} : { frameLabel: title }) })),
    question("p1", fixed("1")), question("p2", fixed("2")), question("p3", fixed("3"))
  ] as never;
  return document;
}
const valid = (document: ChalkLeeDocument) => [...chalkLeeSchemaErrors(document), ...validateChalkLeeSemantics(document)];
const attrsOf = (document: ChalkLeeDocument) => (document.content.content as Array<{ attrs: Record<string, any> }>).map(block => block.attrs);

describe("questions numbered by their frame", () => {
  it("count by title on their own and take no place among the paper's numbers", () => {
    const document = handout({ "question.numbered": numbered }, [null, null, "变式"]);
    document.content.content.splice(1, 0, question("a", { mode: "auto" }) as never);
    const { places, frames } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
    expect([...frames].map(([id, number]) => [id, number.title])).toEqual([["e1", "例1"], ["e2", "例2"], ["e3", "变式1"]]);
    expect(places.get("a")).toBe(1);
    expect(places.get("p1")).toBe(2);
    expect(places.has("e1")).toBe(false);
  });

  it("print a title written with its number as it is, and hide a hidden one but still count it", () => {
    const counter = chalkLeeQuestionCounter({ questionStyles: { n: numbered } });
    const node = (frameLabel?: string) => ({ type: "question", attrs: { styleRef: "n", frameLabel } });
    expect(counter.frame(node("例7"))?.title).toBe("例7");
    expect(counter.frame(node(""))).toEqual({ count: 1, title: "", name: "例1" });
    expect(counter.frame(node())?.title).toBe("例2");
    const english = chalkLeeQuestionCounter({ questionStyles: { n: { frame: { label: "Example", numbered: true } } } });
    expect(english.frame(node())?.title).toBe("Example 1");
  });

  it("are named by their title in the appendix of solutions and for ChalkLee AI", () => {
    const document = handout({ "question.numbered": numbered }, [null, null]);
    expect(outputSolutionEntries(document, {}).map(entry => entry.label)).toEqual(["例1", "例2", "第 1 题", "第 2 题", "第 3 题"]);
    expect(agentDocumentOutline(document).blocks.map(block => block.number)).toEqual(["例1", "例2", "1", "2", "3"]);
  });

  it("stay valid documents", () => {
    expect(valid(handout({ "question.numbered": numbered }, [null, null]))).toEqual([]);
  });
});

describe("frame titles written 例1, 例2, 例3 in order", () => {
  it("become a frame that numbers them, and the practice after them reads 1, 2, 3 automatically", () => {
    const original = handout();
    const next = chalkLeeSequentialNumbersAsAuto(original);
    const attrs = attrsOf(next);
    expect(attrs.slice(0, 3).map(item => [item.frameLabel, item.styleRef])).toEqual([[undefined, "question.example.numbered"], [undefined, "question.example.numbered"], [undefined, "question.example.numbered"]]);
    expect(next.appearance.questionStyles["question.example.numbered"].frame).toMatchObject({ label: "例", numbered: true });
    // The old style stays for earlier versions.
    expect(next.appearance.questionStyles["question.example"]).toEqual(example);
    expect(attrs.slice(3).map(item => item.number.mode)).toEqual(["auto", "auto", "auto"]);
    const { frames, places } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
    expect([...frames.values()].map(number => number.title)).toEqual(["例1", "例2", "例3"]);
    expect(["p1", "p2", "p3"].map(id => places.get(id))).toEqual([1, 2, 3]);
    expect(valid(next)).toEqual([]);
  });

  it.each([
    ["out of order", ["例1", "例3", "例2"]],
    ["starting past 1", ["例4", "例5", "例6"]],
    ["sharing the style with another title", ["例1", "例2", "典例精讲"]]
  ])("stay as written when %s", (_case, titles) => {
    const original = handout(undefined, titles);
    expect(chalkLeeFrameTitlesAsNumbers(original)).toBe(original);
  });

  it("stay as written when the teacher turned the frame's numbering off", () => {
    const original = handout({ "question.example": { ...example, frame: { ...example.frame!, numbered: false } } });
    expect(chalkLeeFrameTitlesAsNumbers(original)).toBe(original);
  });

  it("count each title on its own", () => {
    const document = handout({ "question.example": example, "question.practice": { ...example, frame: { label: "", design: "ribbon" } } }, ["例1", "例2"]);
    document.content.content.push(question("v1", { mode: "none" }, { styleRef: "question.practice", frameLabel: "变式1" }) as never,
      question("v2", { mode: "none" }, { styleRef: "question.practice", frameLabel: "变式2" }) as never);
    const next = chalkLeeFrameTitlesAsNumbers(document);
    const { frames } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
    expect([...frames.values()].map(number => number.title)).toEqual(["例1", "例2", "变式1", "变式2"]);
  });
});

describe("another layout for a handout whose examples their frame numbers", () => {
  it("keeps the examples numbered in the new layout's example frame", () => {
    const document = chalkLeeSequentialNumbersAsAuto(handout());
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const next = applyChalkLeeLayout(document, layout);
      const { frames, places } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
      expect([...frames.values()].map(number => number.title), layout.name).toEqual(["例1", "例2", "例3"]);
      expect(["p1", "p2", "p3"].map(id => places.get(id))).toEqual([1, 2, 3]);
    }
  });
});

describe("fixed numbers around questions their frame numbers", () => {
  it("keep running across an example when a question is added", () => {
    const before = handout({ "question.numbered": numbered }, []);
    before.content.content.splice(2, 0, question("e1", { mode: "none" }, { styleRef: "question.numbered" }) as never);
    // A paper excerpt numbered 4, 5 | 例1 | 6: a new question after 4 takes 5 and the rest move up.
    const labels = ["4", "5", "6"];
    (before.content.content as Array<{ type: string; attrs: Record<string, any> }>).filter(block => block.attrs.id.startsWith("p")).forEach((block, index) => { block.attrs.number = fixed(labels[index]); });
    const after = structuredClone(before);
    after.content.content.splice(1, 0, question("new", { mode: "auto" }) as never);
    const numbers = attrsOf(chalkLeeFixedNumberRunsAfterEdit(before, after)).map(item => item.number.label ?? item.number.mode);
    expect(numbers).toEqual(["4", "5", "6", "none", "7"]);
  });
});
