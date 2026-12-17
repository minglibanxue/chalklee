import { describe, expect, it } from "vitest";
import { chalkLeeQuestionCounter, chalkLeeSchemaErrors, validateChalkLeeSemantics, type ChalkLeeBoxStyle, type ChalkLeeDocument } from "@chalklee/format";
import { agentDocumentOutline } from "../agent/documentEditing";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeBoxTitlesAsNumbers, chalkLeeQuestionNumbers, chalkLeeSequentialNumbersAsAuto } from "./numbering";
import { outputSolutionEntries } from "./output";
import { applyChalkLeeLayout, CHALKLEE_BUILTIN_LAYOUTS } from "./layouts";

const example: ChalkLeeBoxStyle = {
  border: { color: "#1d4e89", style: "solid", widthPt: .8 },
  frame: { label: "", design: "line", accentColor: "#1d4e89" }
};
const numbered: ChalkLeeBoxStyle = { ...example, frame: { label: "例", design: "line", accentColor: "#1d4e89", numbered: true } };
const text = (value: string) => [{ type: "paragraph", attrs: { id: `p_${value}` }, content: [{ type: "text", text: value }] }];
const question = (id: string, number: unknown) => ({
  type: "question", attrs: { id, number },
  content: [
    { type: "questionStem", attrs: { id: `${id}_stem` }, content: text(`题干 ${id}`) },
    { type: "questionAnswer", attrs: { id: `${id}_answer` }, content: text(`答案 ${id}`) }
  ]
});
const box = (id: string, styleRef: string, title: string | null, content: unknown[]) => ({ type: "box", attrs: { id, styleRef, ...(title === null ? {} : { label: title }) }, content });
const fixed = (label: string) => ({ mode: "fixed", label });

/** A converted handout: examples in boxes titled 例1, 例2, 例3, each holding one question, then practice numbered 1–3. */
function handout(styles: Record<string, ChalkLeeBoxStyle> = { "box.example": example }, titles: Array<string | null> = ["例1", "例2", "例3"]) {
  const document = createEmptyChalkLeeDocument("讲义");
  document.appearance.boxStyles = styles;
  document.content.content = [
    ...titles.map((title, index) => box(`b${index + 1}`, Object.keys(styles)[0], title, [question(`e${index + 1}`, { mode: "auto" })])),
    question("p1", fixed("1")), question("p2", fixed("2")), question("p3", fixed("3"))
  ] as never;
  return document;
}
const valid = (document: ChalkLeeDocument) => [...chalkLeeSchemaErrors(document), ...validateChalkLeeSemantics(document)];
const boxesOf = (document: ChalkLeeDocument) => (document.content.content as Array<{ type: string; attrs: Record<string, any> }>).filter(block => block.type === "box").map(block => block.attrs);

describe("boxes numbered by their title", () => {
  it("count by title on their own, the question each holds alone taking no place among the paper's numbers", () => {
    const document = handout({ "box.numbered": numbered }, [null, null, "变式"]);
    document.content.content.splice(1, 0, question("a", { mode: "auto" }) as never);
    const { places, frames, boxes } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
    expect([...boxes].map(([id, number]) => [id, number.title])).toEqual([["b1", "例1"], ["b2", "例2"], ["b3", "变式1"]]);
    expect([...frames].map(([id, number]) => [id, number.name])).toEqual([["e1", "例1"], ["e2", "例2"], ["e3", "变式1"]]);
    expect(places.get("a")).toBe(1);
    expect(places.get("p1")).toBe(2);
    expect(places.has("e1")).toBe(false);
  });

  it("number the questions of a box holding several as the paper's", () => {
    const document = handout({ "box.numbered": numbered }, []);
    document.content.content.unshift(box("practice", "box.numbered", "练习", [question("x", { mode: "auto" }), question("y", { mode: "auto" })]) as never);
    const { places, frames, boxes } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
    expect(boxes.get("practice")?.title).toBe("练习1");
    expect(frames.size).toBe(0);
    expect(["x", "y", "p1"].map(id => places.get(id))).toEqual([1, 2, 3]);
  });

  it("print a title written with its number as it is, and hide a hidden one but still count it", () => {
    const counter = chalkLeeQuestionCounter({ boxStyles: { n: numbered } });
    const node = (label?: string) => ({ type: "box", attrs: { styleRef: "n", label } });
    expect(counter.box(node("例7"))?.title).toBe("例7");
    expect(counter.box(node(""))).toEqual({ count: 1, title: "", name: "例1", number: "1", brackets: false });
    expect(counter.box(node())?.title).toBe("例2");
    const english = chalkLeeQuestionCounter({ boxStyles: { n: { frame: { label: "Example", numbered: true } } } });
    expect(english.box(node())?.title).toBe("Example 1");
  });

  it("write their number as their style says: 【例1】, 题型一, and 变式1-1 after the box they follow", () => {
    const styles = {
      "box.example": { frame: { label: "例", numbered: true, numberBrackets: true } },
      "box.variant": { frame: { label: "变式", numbered: true, numberStyle: "sub", numberBrackets: true } },
      "box.type": { frame: { label: "题型", numbered: true, numberStyle: "chinese" } }
    } satisfies Record<string, ChalkLeeBoxStyle>;
    const document = createEmptyChalkLeeDocument("讲义");
    document.appearance.boxStyles = styles;
    document.content.content = [
      box("v0", "box.variant", null, [question("q0", { mode: "auto" })]),
      box("t1", "box.type", null, text("内容1")),
      box("e1", "box.example", null, [question("q1", { mode: "auto" })]),
      box("v1", "box.variant", null, [question("q2", { mode: "auto" })]),
      box("v2", "box.variant", null, [question("q3", { mode: "auto" })]),
      box("e2", "box.example", null, [question("q4", { mode: "auto" })]),
      box("v3", "box.variant", null, [question("q5", { mode: "auto" })]),
      box("t2", "box.type", null, text("内容2")),
      box("e3", "box.example", "例9", [question("q6", { mode: "auto" })]),
      box("t3", "box.type", "题型三", text("内容3"))
    ] as never;
    const { boxes, frames } = chalkLeeQuestionNumbers(document.content.content, document.appearance);
    expect([...boxes.values()].map(number => number.title)).toEqual(["【变式1】", "题型一", "【例1】", "【变式1-1】", "【变式1-2】", "【例2】", "【变式2-1】", "题型二", "【例9】", "题型三"]);
    // A box is named without its brackets, and a title written with its number prints nothing after it.
    expect(frames.get("q2")?.name).toBe("变式1-1");
    expect([...boxes.values()].map(number => number.number)).toEqual(["1", "一", "1", "1-1", "1-2", "2", "2-1", "二", "", ""]);
    expect(valid(document)).toEqual([]);
  });

  it("count in Chinese past ten", () => {
    const counter = chalkLeeQuestionCounter({ boxStyles: { n: { frame: { label: "题型", numbered: true, numberStyle: "chinese" } } } });
    const titles = Array.from({ length: 21 }, () => counter.box({ type: "box", attrs: { styleRef: "n" } })?.title);
    expect([titles[9], titles[10], titles[19], titles[20]]).toEqual(["题型十", "题型十一", "题型二十", "题型二十一"]);
  });

  it("name their question by their title in the appendix of solutions and for ChalkLee AI", () => {
    const document = handout({ "box.numbered": numbered }, [null, null]);
    expect(outputSolutionEntries(document, {}).map(entry => entry.label)).toEqual(["例1", "例2", "第 1 题", "第 2 题", "第 3 题"]);
    expect(agentDocumentOutline(document).blocks.filter(block => "number" in block).map(block => block.number)).toEqual(["例1", "例1", "例2", "例2", "1", "2", "3"]);
  });

  it("name a question numbered by hand with a word as it is printed in the appendix of solutions", () => {
    const document = createEmptyChalkLeeDocument("讲义");
    document.content.content = [question("e1", fixed("例1")), question("a1", fixed("A1")), question("p4", fixed("4"))] as never;
    expect(outputSolutionEntries(document, {}).map(entry => entry.label)).toEqual(["例1", "A1", "第 4 题"]);
  });

  it("stay valid documents", () => {
    expect(valid(handout({ "box.numbered": numbered }, [null, null]))).toEqual([]);
  });
});

describe("box titles written 例1, 例2, 例3 in order", () => {
  it("become questions of 二类 framed by the boxes' style, and the practice after them reads 1, 2, 3 automatically", () => {
    const original = handout();
    const next = chalkLeeSequentialNumbersAsAuto(original);
    // Each box held one question it numbered: the question is of 二类 now, which prints 例 and is framed as the
    // boxes were, and the boxes go.
    expect(boxesOf(next)).toEqual([]);
    const blocks = next.content.content as Array<{ attrs: Record<string, any> }>;
    expect(blocks.slice(0, 3).map(item => [item.attrs.id, item.attrs.category, item.attrs.number.mode])).toEqual([["e1", 2, "auto"], ["e2", 2, "auto"], ["e3", 2, "auto"]]);
    expect(next.appearance.styles?.categories).toEqual({ 2: { boxStyleRef: "box.example" } });
    expect(blocks.slice(3).map(item => item.attrs.number.mode)).toEqual(["auto", "auto", "auto"]);
    const { names, places } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
    expect(["e1", "e2", "e3"].map(id => names.get(id))).toEqual(["例1", "例2", "例3"]);
    expect(["p1", "p2", "p3"].map(id => places.get(id))).toEqual([1, 2, 3]);
    expect(valid(next)).toEqual([]);
  });

  it("copy the boxes' default style, so a box added later is not numbered", () => {
    const original = handout();
    original.appearance.defaults.boxStyleRef = "box.example";
    const next = chalkLeeBoxTitlesAsNumbers(original);
    expect(next.appearance.boxStyles!["box.example"]).toEqual(example);
    expect(boxesOf(next).map(attrs => attrs.styleRef)).toEqual(["box.example.numbered", "box.example.numbered", "box.example.numbered"]);
  });

  it.each([
    ["out of order", ["例1", "例3", "例2"]],
    ["starting past 1", ["例4", "例5", "例6"]],
    ["sharing the style with another title", ["例1", "例2", "典例精讲"]]
  ])("stay as written when %s", (_case, titles) => {
    const original = handout(undefined, titles);
    expect(chalkLeeBoxTitlesAsNumbers(original)).toBe(original);
  });

  it("stay as written when the teacher turned the style's numbering off", () => {
    const original = handout({ "box.example": { ...example, frame: { ...example.frame!, numbered: false } } });
    expect(chalkLeeBoxTitlesAsNumbers(original)).toBe(original);
  });

  it("count each title on its own", () => {
    const document = handout({ "box.example": example, "box.practice": { ...example, frame: { label: "", design: "ribbon" } } }, ["例1", "例2"]);
    document.content.content.push(box("v1", "box.practice", "变式1", [question("x1", { mode: "auto" })]) as never, box("v2", "box.practice", "变式2", [question("x2", { mode: "auto" })]) as never);
    const next = chalkLeeBoxTitlesAsNumbers(document);
    const { boxes } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
    expect([...boxes.values()].map(number => number.title)).toEqual(["例1", "例2", "变式1", "变式2"]);
  });
});

describe("another layout for a handout whose examples their boxes number", () => {
  it("keeps the examples numbered as 二类 in the new layout", () => {
    const document = chalkLeeSequentialNumbersAsAuto(handout());
    for (const layout of CHALKLEE_BUILTIN_LAYOUTS) {
      const next = applyChalkLeeLayout(document, layout);
      const { names, places } = chalkLeeQuestionNumbers(next.content.content, next.appearance);
      expect(["e1", "e2", "e3"].map(id => names.get(id)), layout.name).toEqual(["例1", "例2", "例3"]);
      expect(["p1", "p2", "p3"].map(id => places.get(id))).toEqual([1, 2, 3]);
      expect(valid(next), layout.name).toEqual([]);
    }
  });
});
