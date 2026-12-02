import { expect, it } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import { parseTranscript } from "./transcript";

const unit = { id: "page_1", page: 1, text: "", blocks: [], images: [] } as unknown as ImportUnit;
const read = (markdown: string, labels: (string | undefined)[] = ["A", "B", "C", "D"]) => parseTranscript(JSON.stringify({ coordinateFormat: "xyxy", markdown,
  figures: labels.map((optionLabel, at) => ({ id: `figure_${at + 1}`, crop: [100 * at, 100, 100 * at + 90, 200], alt: "操作图", questionNumber: "3", optionLabel })),
  uncertainties: [], warnings: [] }), unit, { deferUnresolvedFigures: true, preserveFigurePositions: true }).markdown;
const restated = "\n\nA. A\n\nB. B\n\nC. C\n\nD. D";
const unfolded = "A. [[figure_1]] 配制溶液\nB. [[figure_2]] 润洗\nC. [[figure_3]] 滴定\nD. [[figure_4]] 读数";

it("unfolds a table of pictures over or under their choices' words, though the choices are named again below it", () => {
  const pictures = "| [[figure_1]] | [[figure_2]] | [[figure_3]] | [[figure_4]] |", words = "| A. 配制溶液 | B. 润洗 | C. 滴定 | D. 读数 |";
  for (const rows of [`|  |  |  |  |\n| --- | --- | --- | --- |\n${pictures}\n${words}`, `${words}\n| :---: | :---: | :---: | :---: |\n${pictures}`])
    expect(read(`3. 操作规范的是\n\n${rows}${restated}`)).toContain(unfolded + "\n");
  expect(read(`3. 操作规范的是\n\n|  |  |  |  |\n| --- | --- | --- | --- |\n${pictures}\n${words}${restated}`, [undefined, undefined, undefined, undefined])).toContain(unfolded);
});

it("unfolds one of two rows of pictures", () => {
  expect(read("3. 操作规范的是\n\n|  |  |\n| --- | --- |\n| [[figure_1]] | [[figure_2]] |\n| A. 配制溶液 | B. 润洗 |\n| [[figure_3]] | [[figure_4]] |\n| C. 滴定 | D. 读数 |")).toContain(unfolded);
});

it("leaves a table whose pictures are other choices', or whose cells hold more", () => {
  const table = (words: string) => `3. 操作规范的是\n\n| [[figure_1]] | [[figure_2]] | [[figure_3]] | [[figure_4]] |\n| --- | --- | --- | --- |\n${words}`;
  expect(read(table("| A. 甲 | B. 乙 | C. 丙 | D. 丁 |"), ["B", "A", "C", "D"])).toContain("| --- | --- | --- | --- |");
  expect(read(table("| 甲 | 乙 | 丙 | 丁 |") + "\n\nA. 1\nB. 2\nC. 3\nD. 4")).toContain("| 甲 | 乙 | 丙 | 丁 |");
});

it("puts a picture with the choice that says something, not with the one that only names it", () => {
  expect(read(`3. 操作规范的是\n[[figure_1]]\n[[figure_2]]\n[[figure_3]]\n[[figure_4]]\nA. 配制溶液\nB. 润洗\nC. 滴定\nD. 读数${restated}`).replace(/\s+/g, " "))
    .toContain("A. [[figure_1]] 配制溶液 B. [[figure_2]] 润洗 C. [[figure_3]] 滴定 D. [[figure_4]] 读数");
});
