import { describe, expect, it } from "vitest";
import { pdfTextLayerThin } from "./pdfPage";

describe("which PDF pages are read from their picture", () => {
  it("counts a scan that carries a tracking code or a page number as having no text layer", () => {
    expect(pdfTextLayerThin("")).toBe(true);
    expect(pdfTextLayerThin("{#{QQABZw4kggQoQBAAAgRCAQWQCkAQkAEACKgGgEAAMAAAyQNABAA=}#} ")).toBe(true);
    expect(pdfTextLayerThin("第 3 页（共 6 页）")).toBe(true);
  });

  it("reads a page whose text layer carries its words", () => {
    expect(pdfTextLayerThin("5. 如图，直线 a∥b，∠1=50°，求∠2 的度数，并写出推理过程。\n".repeat(5))).toBe(false);
    expect(pdfTextLayerThin("Read the passage and choose the best answer. Tom lives in a small town near the sea.\n".repeat(3))).toBe(false);
  });
});
