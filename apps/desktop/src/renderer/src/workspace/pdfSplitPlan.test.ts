import { describe, expect, it } from "vitest";
import { isAnswerFileName } from "../../../shared/conversion/answerFiles";
import { paperName, paperStarts, pdfParts, type PdfTextPiece } from "./pdfSplitPlan";

const page = (header: string, footer: string, title = ""): { pieces: PdfTextPiece[]; height: number } => ({
  height: 800,
  pieces: [
    ...(header ? [{ text: header, y: 780, height: 9 }] : []),
    ...(title ? [{ text: title, y: 700, height: 18 }] : []),
    { text: "1. 下列说法正确的是", y: 600, height: 10.5 },
    ...(footer ? [{ text: footer, y: 30, height: 9 }] : [])
  ]
});

describe("PDF split suggestions", () => {
  it("starts a part where the page numbers go back to 1, named after its title", () => {
    const pages = [
      page("", "第1页 共3页", "期中数学试卷"), page("", "第2页 共3页"), page("", "第3页 共3页"),
      page("", "第 1 页，共 2 页", "参考答案"), page("", "第 2 页，共 2 页")
    ];
    expect(paperStarts(pages)).toEqual([{ page: 4, title: "参考答案" }]);
  });

  it("reads 1/4 and -1- as first pages, and does not start a part on the first page or on numberless pages", () => {
    const pages = [page("", "1/2"), page("", "2/2"), page("", "- 1 -"), page("", ""), page("", "1/3")];
    expect(paperStarts(pages).map(mark => mark.page)).toEqual([3, 5]);
    expect(paperStarts([page("", ""), page("", "")])).toEqual([]);
  });

  it("names a paper and its answers so that they pair when converted together", () => {
    const parts = pdfParts(5, new Set([4]), new Map([[4, "参考答案"]]), "2025 期中数学试题及答案");
    expect(parts).toEqual([{ from: 1, to: 3, name: "2025 期中数学试题" }, { from: 4, to: 5, name: "2025 期中数学试题 答案" }]);
    expect(isAnswerFileName(parts[1].name)).toBe(true);
    expect(isAnswerFileName(parts[0].name)).toBe(false);
    // A file named for the paper alone keeps its name; the questions are named apart from it.
    expect(pdfParts(5, new Set([4]), new Map([[4, "《期中》参考答案"]]), "期中物理试卷").map(part => part.name)).toEqual(["期中物理试卷 题目", "期中物理试卷 答案"]);
  });

  it("names a part after its mark only when it is all of what the mark starts", () => {
    const titles = new Map([[1, "甲卷"], [5, "乙卷"]]);
    expect(pdfParts(8, new Set([3, 5, 7]), titles, "合订").map(part => part.name)).toEqual(["合订 第1–2页", "合订 第3–4页", "合订 第5–6页", "合订 第7–8页"]);
    expect(pdfParts(8, new Set([3, 5]), titles, "合订").map(part => part.name)).toEqual(["合订 第1–2页", "合订 第3–4页", "乙卷"]);
  });

  it("names parts after their titles, else their pages, without repeating a name", () => {
    expect(pdfParts(6, new Set([3, 5, 9]), new Map([[1, "第1期"], [3, "第2期"], [5, "第2期"]]), "小数报")
      .map(part => part.name)).toEqual(["第1期", "第2期", "第2期 2"]);
    expect(pdfParts(5, new Set([2, 4]), new Map(), "期中").map(part => part.name)).toEqual(["期中 第1页", "期中 第2–3页", "期中 第4–5页"]);
  });

  it("takes the words for the answers out of a file's name", () => {
    expect(paperName("南二外一模+答案")).toBe("南二外一模");
    expect(paperName("期中考试（含答案）")).toBe("期中考试");
    expect(paperName("高考数学试题及参考答案")).toBe("高考数学试题");
    expect(paperName("某某卷（解析版）")).toBe("某某卷");
    expect(paperName("答案")).toBe("答案");
  });
});
