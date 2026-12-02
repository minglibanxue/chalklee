import { describe, expect, it } from "vitest";
import { skippedNumbers } from "./skippedNumbers";

const lines = ["15. What is the purpose?", "Travel is good, but some places are crowded. 16. Certainly not.", "Choose a place that really draws you. 17", "* Be creative. 18 You will have choices.",
  "* 19 Avoid the holidays.", "Do your part. 20 You may be amazed.", "A. Travel alone.", "B. Go early.", "21. Read the text."];
const entriesOf = (texts: readonly string[]) => texts.map((text, index) => ({ ref: `r${index}`, text }));
/** Question 15 is the first line and 21 the last; what is between is loose, but for the lines given. */
const skipped = (texts: readonly string[] = lines, inQuestions: readonly number[] = [], last = 21) => {
  const entries = entriesOf(texts), end = texts.length - 1;
  return skippedNumbers(entries, new Map([[15, ["r0"]], [last, [`r${end}`]]]), new Set(entries.filter((_, index) => index && index < end && !inQuestions.includes(index)).map(entry => entry.ref)))
    .map(({ from, to, ref }) => [from, to, ref]);
};

describe("numbers the questions skip", () => {
  it("are found where each stands by itself, in order, in the words between that are in no question", () => {
    expect(skipped()).toEqual([[16, 20, "r1"]]);
    expect(skipped([lines[0], "One 16 and 17, 18; 19 and 20.", lines[8]])).toEqual([[16, 20, "r1"]]);
  });

  it("are not where one is missing, out of order, or in a question already", () => {
    expect(skipped(lines.map(line => line.replace("draws you. 17", "draws you.")))).toEqual([]);
    expect(skipped([lines[0], "20 19 18 17 16", lines[8]])).toEqual([]);
    expect(skipped(lines, [2])).toEqual([]);
  });

  it("are not parts of other numbers, years, prices, times and counts", () => {
    for (const other of ["in 2017", "$17", "17%", "17.5", "17:30", "16-17", "17 years", "17 岁", "第 17 题", "17a", "1,017"])
      expect(skipped(lines.map(line => line.replace("draws you. 17", `draws you ${other}`))), other).toEqual([]);
  });

  it("are a run of a few, between two questions in the order of the original", () => {
    const one = [lines[0], "Some words 16 here.", "17. Read."];
    expect(skipped(one, [], 17)).toEqual([]);
    const numbers = Array.from({ length: 14 }, (_, index) => `x ${index + 16} x`);
    expect(skipped([lines[0], ...numbers, "30. Read."], [], 30)).toEqual([]);
    const entries = entriesOf(lines);
    expect(skippedNumbers(entries, new Map([[15, ["r8"]], [21, ["r0"]]]), new Set(entries.map(entry => entry.ref)))).toEqual([]);
    expect(skippedNumbers(entries, new Map([[15, []], [21, ["r8"]]]), new Set(entries.map(entry => entry.ref)))).toEqual([]);
  });
});
