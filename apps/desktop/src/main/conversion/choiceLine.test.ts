import { expect, it } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import { aboveChoices, parseTranscript } from "./transcript";

const unit = { id: "page_1", page: 1, text: "", blocks: [], images: [] } as unknown as ImportUnit;
const read = (markdown: string, figure: Record<string, unknown> = {}) => parseTranscript(JSON.stringify({ coordinateFormat: "xyxy", markdown,
  figures: [{ id: "figure_1", crop: [100, 100, 200, 200], alt: "题图", questionNumber: "2", ...figure }], uncertainties: [], warnings: [] }), unit,
  { deferUnresolvedFigures: true, preserveFigurePositions: true });
const choices = "2. 下列说法正确的是\nA. 甲\nB. 乙\nC. 丙\n";

it("takes a figure in a choice's own line for that choice's, and leaves it there", () => {
  for (const number of ["2", undefined]) {
    const result = read(`${choices}D. 原子结构示意图为 [[figure_1]]`, { questionNumber: number });
    expect(result.markdown).toContain("D. 原子结构示意图为 [[figure_1]]");
    expect(result.figures[0]).toMatchObject({ optionLabel: "D", choiceByLine: true });
  }
  expect(read("2. 下列说法正确的是\nA. 甲 B. 如图 [[figure_1]] C. 丙 D. 丁").figures[0].optionLabel).toBe("B");
});

it("still moves a figure on a line of its own below the choices above them", () => {
  const result = read(`${choices}D. 丁\n[[figure_1]]`);
  expect(result.markdown.indexOf("[[figure_1]]")).toBeLessThan(result.markdown.indexOf("A. 甲"));
  expect(result.figures[0]).not.toHaveProperty("optionLabel");
});

it("leaves a label the model gave, and letters named in the question's own words", () => {
  expect(read(`${choices}D. 示意图为 [[figure_1]]`, { optionLabel: "D" }).figures[0]).not.toHaveProperty("choiceByLine");
  expect(read("2. 已知 A、 B、 C 三点如图 [[figure_1]]\nA. 甲\nB. 乙").figures[0]).not.toHaveProperty("optionLabel");
});

it("puts a figure taken for a choice's by its line above the choices", () => {
  const moved = aboveChoices(read(`${choices}D. 丁 [[figure_1]]`), ["figure_1"])!;
  expect(moved.markdown.split("[[figure_1]]")).toHaveLength(2);
  expect(moved.markdown.indexOf("[[figure_1]]")).toBeLessThan(moved.markdown.indexOf("A. 甲"));
  expect(moved.figures[0]).not.toHaveProperty("optionLabel");
  expect(moved.figures[0]).not.toHaveProperty("choiceByLine");
});

it("moves none whose question is unknown, or whose label the model gave", () => {
  expect(aboveChoices(read(`${choices}D. 丁 [[figure_1]]`, { questionNumber: undefined }), ["figure_1"])).toBeUndefined();
  expect(aboveChoices(read(`${choices}D. 丁 [[figure_1]]`, { optionLabel: "D" }), ["figure_1"])).toBeUndefined();
});
