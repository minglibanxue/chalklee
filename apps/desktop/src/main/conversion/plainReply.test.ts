import { expect, it } from "vitest";
import type { ImportUnit } from "../../shared/conversion/types";
import { parseTranscript } from "./transcript";

const unit = { id: "page_1", page: 1, text: "", blocks: [], images: [] } as unknown as ImportUnit;
const read = (text: string, plain = true) => parseTranscript(text, unit, { deferUnresolvedFigures: true, preserveFigurePositions: true, plain });
const words = "阅读下面的文字，完成下面小题。\n\n" + "湖面上的光点在跳动，她想起了很久以前的事。".repeat(6);

it("takes a page's whole text without the part that lists its figures as a page without figures", () => {
  expect(read(words)).toMatchObject({ markdown: words, figures: [], uncertainties: [], warnings: [] });
  expect(read(words)).not.toHaveProperty("hasAnswers");
  expect(read(`[注]${words}`).markdown).toContain("[注]");
});

it("takes none with a figure, with part of that list or of another form, or too short to tell from a remark", () => {
  for (const text of [`${words}\n[[figure_1]]`, `${words}\n<chalklee-metadata>\n{"figures":[`, `{"markdown":"${words.replace(/\n/g, "")}"`, "```\n" + words + "\n```", "抱歉，无法识别这一页。"])
    expect(() => read(text)).toThrow();
  expect(() => read(words, false)).toThrow();
});
