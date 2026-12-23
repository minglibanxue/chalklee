import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "./newDocument";
import { chalkLeeFixedNumberRunChanges, chalkLeeFixedNumberRunsAfterEdit, chalkLeeQuestionNumbers, chalkLeeSequentialNumbersAsAuto } from "./numbering";

const question = (id: string, number: unknown) => ({ type: "question", attrs: { id, number }, content: [] });
function paper(...numbers: unknown[]) {
  const document = createEmptyChalkLeeDocument("卷");
  document.content.content = [
    { type: "heading", attrs: { id: "h", level: 2 }, content: [{ type: "text", text: "一、选择题" }] },
    ...numbers.map((number, index) => question(`q${index}`, number))
  ] as never;
  return document;
}
const modes = (document: ReturnType<typeof paper>) => (document.content.content as Array<{ type: string; attrs: { number?: { mode: string } } }>)
  .filter(block => block.type === "question").map(block => block.attrs.number?.mode);

describe("printed numbers that are the paper's own sequence", () => {
  it("become automatic when every question is numbered 1, 2, 3… in order", () => {
    const fixed = (label: string) => ({ mode: "fixed", label });
    const converted = chalkLeeSequentialNumbersAsAuto(paper(fixed("1"), fixed("2"), fixed("3")));
    expect(modes(converted)).toEqual(["auto", "auto", "auto"]);
  });

  it("become automatic when typed questions and pasted numbers together read 1, 2, 3…", () => {
    const converted = chalkLeeSequentialNumbersAsAuto(paper(
      { mode: "auto" }, undefined, { mode: "fixed", label: "3" }, { mode: "fixed", label: " 4 " }
    ));
    expect(modes(converted)).toEqual(["auto", "auto", "auto", "auto"]);
  });

  it("leaves an all-automatic paper untouched", () => {
    const original = paper({ mode: "auto" }, { mode: "auto" });
    expect(chalkLeeSequentialNumbersAsAuto(original)).toBe(original);
  });

  it.each([
    ["an excerpt starting at 13", [{ mode: "fixed", label: "13" }, { mode: "fixed", label: "14" }]],
    ["a gap", [{ mode: "fixed", label: "1" }, { mode: "fixed", label: "3" }]],
    ["a gap after typed questions", [{ mode: "auto" }, { mode: "auto" }, { mode: "fixed", label: "4" }]],
    ["pasted numbers restarting after typed questions", [{ mode: "auto" }, { mode: "fixed", label: "1" }]],
    ["an unnumbered question", [{ mode: "fixed", label: "1" }, { mode: "none" }]]
  ])("stay as written with %s", (_case, numbers) => {
    const original = paper(...numbers);
    expect(chalkLeeSequentialNumbersAsAuto(original)).toBe(original);
  });
});

describe("a run of fixed numbers when questions are added or removed", () => {
  const fixed = (label: string) => ({ mode: "fixed", label });
  const auto = { mode: "auto" };
  type Item = string | { id: string; number: unknown; blankAbove?: boolean };
  // "4" is an existing fixed question with id q4; "+" a new automatic question; "|" a heading line.
  const questions = (items: Item[]) => {
    const result: Array<{ id: string; number: unknown; adjacentToPrevious: boolean }> = [];
    let adjacent = true;
    let added = 0;
    for (const item of items) {
      if (item === "|") { adjacent = false; continue; }
      const question = typeof item === "string"
        ? item === "+" ? { id: `new${added += 1}`, number: auto } : item === "a" ? { id: "auto1", number: auto } : { id: `q${item}`, number: fixed(item) }
        : item;
      result.push({ id: question.id, number: question.number, adjacentToPrevious: result.length > 0 && adjacent });
      adjacent = true;
    }
    return result;
  };
  const labels = (beforeItems: Item[], afterItems: Item[]) => {
    const after = questions(afterItems);
    const changes = new Map(chalkLeeFixedNumberRunChanges(questions(beforeItems), after).map(({ index, label }) => [index, label]));
    return after.map((question, index) => changes.get(index) ?? (question.number as { label?: string }).label ?? "auto");
  };

  it("gives a new question the next number and moves later ones up", () => {
    expect(labels(["4", "5", "6", "7"], ["4", "5", "6", "7", "+"])).toEqual(["4", "5", "6", "7", "8"]);
    expect(labels(["4", "5", "6", "7"], ["4", "5", "+", "6", "7"])).toEqual(["4", "5", "6", "7", "8"]);
    expect(labels(["4", "5", "6", "7"], ["+", "4", "5", "6", "7"])).toEqual(["4", "5", "6", "7", "8"]);
    expect(labels(["4", "5"], ["4", "5", "+", "+"])).toEqual(["4", "5", "6", "7"]);
  });

  it("keeps the run intact when a replacement inherits its place", () => {
    const replacement = { id: "replacement", number: fixed("5") };
    expect(labels(["4", "5", "6", "7"], ["4", replacement, "6", "7"])).toEqual(["4", "5", "6", "7"]);
    expect(labels(["4", "5", "a"], ["4", "5", "+"])).toEqual(["4", "5", "auto"]);
    expect(labels(["4", "5", "6", "7"], ["4", "6", "7", "+"])).toEqual(["4", "5", "6", "7"]);
  });

  it("closes the gap a deleted question leaves", () => {
    expect(labels(["4", "5", "6", "7"], ["4", "6", "7"])).toEqual(["4", "5", "6"]);
    expect(labels(["4", "5", "6", "7"], ["5", "6", "7"])).toEqual(["4", "5", "6"]);
    expect(labels(["4", "5", "6", "7"], ["4", "5", "6"])).toEqual(["4", "5", "6"]);
  });

  it("keeps sections that restart at 1 apart", () => {
    const sections: Item[] = ["1", "2", "3", "|", { id: "s1", number: fixed("1") }, { id: "s2", number: fixed("2") }];
    expect(labels(sections, ["1", "2", "3", "|", "+", { id: "s1", number: fixed("1") }, { id: "s2", number: fixed("2") }])).toEqual(["1", "2", "3", "1", "2", "3"]);
    expect(labels(sections, ["1", "2", "3", "+", "|", { id: "s1", number: fixed("1") }, { id: "s2", number: fixed("2") }])).toEqual(["1", "2", "3", "4", "1", "2"]);
    expect(labels(sections, ["1", "3", "|", { id: "s1", number: fixed("1") }, { id: "s2", number: fixed("2") }])).toEqual(["1", "2", "1", "2"]);
  });

  it("runs on numbers written after a letter or words, each kind in its own run", () => {
    expect(labels(["A1", "A2", "A3"], ["A1", "+", "A2", "A3"])).toEqual(["A1", "A2", "A3", "A4"]);
    expect(labels(["例1", "例2", "例3"], ["例1", "例3"])).toEqual(["例1", "例2"]);
    expect(labels(["【例1】", "【例2】"], ["【例1】", "【例2】", "+"])).toEqual(["【例1】", "【例2】", "【例3】"]);
    // A new letter starts a run of its own; numbers with parts, as 变式1-1, stay as written.
    expect(labels(["A1", "A2", "B1", "B2"], ["A1", "A2", "+", "B1", "B2"])).toEqual(["A1", "A2", "A3", "B1", "B2"]);
    expect(labels(["变式1-1", "变式1-2"], ["变式1-1", "+", "变式1-2"])).toEqual(["变式1-1", "auto", "变式1-2"]);
  });

  it("leaves automatic numbering alone", () => {
    expect(labels(["a"], ["a", "+"])).toEqual(["auto", "auto"]);
    expect(labels(["a", "13"], ["a", "+", "13"])).toEqual(["auto", "auto", "13"]);
  });

  it("applies to papers edited by ChalkLee AI outside the editor", () => {
    const question = (id: string, number: unknown, sourceBlankId?: string) => ({ type: "question", attrs: { id, number, ...(sourceBlankId ? { sourceBlankId } : {}) }, content: [] });
    const passage = { type: "paragraph", attrs: { id: "passage" }, content: [{ type: "blank", attrs: { id: "b6", label: "6" } }] };
    const before = createEmptyChalkLeeDocument("卷");
    before.content.content = [passage, question("q4", fixed("4")), question("q5", fixed("5")), question("q6", fixed("6"), "b6")] as never;
    const after = { ...before, content: { ...before.content, content: [passage, question("q4", fixed("4")), question("q6", fixed("6"), "b6")] as never } };
    const blocks = chalkLeeFixedNumberRunsAfterEdit(before, after).content.content as Array<{ attrs: { number?: { label: string }; id: string }; content?: Array<{ attrs: { label: string } }> }>;
    expect(blocks.slice(1).map(block => block.attrs.number?.label)).toEqual(["4", "5"]);
    expect(blocks[0].content?.[0].attrs.label).toBe("5");
  });
});

describe("a section whose numbers begin again", () => {
  const one = { mode: "auto", start: 1 }, fixed = (label: string) => ({ mode: "fixed", label });
  const printed = (document: ReturnType<typeof paper>) => [...chalkLeeQuestionNumbers(document.content.content, document.appearance).places.values()];
  const starts = (document: ReturnType<typeof paper>) => (document.content.content as Array<{ attrs: { id: string; number?: { start?: number } } }>)
    .filter(block => block.attrs.number?.start).map(block => block.attrs.id);

  it("counts from there, and its printed numbers become automatic where they fit", () => {
    const document = paper({ mode: "auto" }, { mode: "auto" }, { ...fixed("1"), start: 1 }, fixed("2"));
    expect(printed(document)).toEqual([1, 2, 1, 2]);
    const converted = chalkLeeSequentialNumbersAsAuto(document);
    expect(modes(converted)).toEqual(["auto", "auto", "auto", "auto"]);
    expect(starts(converted)).toEqual(["q2"]);
  });

  it("goes on doing so when ChalkLee AI deletes or adds its first question outside the editor", () => {
    const before = paper(undefined, one, undefined);
    const [heading, first, second, third] = before.content.content as never[];
    const edited = (...content: unknown[]) => chalkLeeFixedNumberRunsAfterEdit(before, { ...before, content: { ...before.content, content: content as never } });
    expect(starts(edited(heading, first, heading, third))).toEqual(["q2"]);
    expect(starts(edited(heading, first, heading, question("new", { mode: "auto" }), second, third))).toEqual(["new"]);
    const same = { ...before };
    expect(chalkLeeFixedNumberRunsAfterEdit(before, same)).toBe(same);
  });
});

describe("a class's own numbers", () => {
  const counted = (id: string, category?: number, number: Record<string, unknown> = { mode: "auto" }) => ({ type: "question", attrs: { id, number, ...(category ? { category } : {}) }, content: [] });
  const count = (value: number, lead: number | null = 1) => ({ count: value, lead });
  it("counts 二类 and 三类 through the document, 例1 and 例2 before 练习1, apart from the paper's numbers", () => {
    const numbers = chalkLeeQuestionNumbers([counted("a", 2), counted("b", 2), counted("c", 3), counted("d"), counted("e", 1)], undefined);
    expect([...numbers.categories]).toEqual([["a", count(1, null)], ["b", count(2, null)], ["c", count(1, null)]]);
    // 二类、三类题 take none of the paper's numbers: the 一类题 after 例1, 例2 and 练习1 are 1 and 2.
    expect([...numbers.places]).toEqual([["d", 1], ["e", 2]]);
    // Each prints its class's prefix: 二类 例, 三类 练习.
    expect([...numbers.names]).toEqual([["a", "例1"], ["b", "例2"], ["c", "练习1"]]);
  });

  it("counts 变式 after the question it follows, and leaves a number written as it is", () => {
    const appearance = { styles: { version: 1 as const, paragraphs: {}, categories: { 4: { label: "变式", numberStyle: "sub" as const } } } };
    const numbers = chalkLeeQuestionNumbers([counted("a", 2), counted("b", 4), counted("c", 4), counted("d", 2), counted("e", 4),
      counted("f", 2, { mode: "fixed", label: "例9" })], appearance);
    expect([...numbers.names]).toEqual([["a", "例1"], ["b", "变式1-1"], ["c", "变式1-2"], ["d", "例2"], ["e", "变式2-1"], ["f", "例9"]]);
  });

  it("writes a number a question of a class is given as its class writes its numbers", () => {
    const appearance = { styles: { version: 1 as const, paragraphs: {}, categories: { 3: { label: "练习", numberStyle: "chinese" as const, brackets: true } } } };
    const numbers = chalkLeeQuestionNumbers([counted("a", 2, { mode: "fixed", label: "5" }), counted("b", 2, { mode: "fixed", label: "5A" }),
      counted("c", 3, { mode: "fixed", label: "(3)" }), counted("d", 2, { mode: "none" })], appearance);
    // Only a number takes the class's prefix and way of writing; words without the prefix take the prefix.
    expect([...numbers.names]).toEqual([["a", "例5"], ["b", "例5A"], ["c", "【练习三】"]]);
  });

  it("counts what is inside a box with the rest", () => {
    const boxed = { type: "box", attrs: { id: "box" }, content: [counted("a", 3), counted("b", 3)] };
    expect([...chalkLeeQuestionNumbers([boxed, counted("c", 3)], undefined).categories].map(([id, value]) => [id, value.count])).toEqual([["a", 1], ["b", 2], ["c", 3]]);
  });
});
