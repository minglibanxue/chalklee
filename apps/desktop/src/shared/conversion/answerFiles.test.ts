import { describe, expect, it } from "vitest";
import { answerGroups, isAnswerFileName } from "./answerFiles";

const file = (path: string) => ({ path, name: path.split("/").pop()!, extension: path.split(".").pop()!.toLowerCase() });
const pairsOf = (...paths: string[]) => Object.fromEntries([...answerGroups(paths.map(file))].filter(([path, group]) => path === group.paper.path).map(([paper, { answers }]) => [paper, answers.map(item => item.path).join(",")]));

describe("a paper and its answers in two files", () => {
  it("are told by names that differ only in the words for the version of the file", () => {
    expect(pairsOf("/高一/期中数学试卷.pdf", "/高一/期中数学答案.pdf")).toEqual({ "/高一/期中数学试卷.pdf": "/高一/期中数学答案.pdf" });
    expect(pairsOf("/w/2026年全国高考数学试卷（全国二卷）.pdf", "/w/2026年全国高考数学答案（全国二卷）.pdf")).toEqual({ "/w/2026年全国高考数学试卷（全国二卷）.pdf": "/w/2026年全国高考数学答案（全国二卷）.pdf" });
    expect(pairsOf("/w/八年级期中考试（原卷版）.docx", "/w/八年级期中考试（解析版）(1).docx")).toEqual({ "/w/八年级期中考试（原卷版）.docx": "/w/八年级期中考试（解析版）(1).docx" });
    expect(pairsOf("/w/期中数学.pdf", "/w/期中数学-参考答案.PDF")).toEqual({ "/w/期中数学.pdf": "/w/期中数学-参考答案.PDF" });
    expect(pairsOf("/w/一模 物理.doc", "/w/一模物理答案及解析.docx")).toEqual({ "/w/一模 物理.doc": "/w/一模物理答案及解析.docx" });
  });

  it("are not a file holding both, files of different kinds or folders, or names that are not the same paper's", () => {
    expect(isAnswerFileName("2022年高考全国乙卷文科数学试题及答案.pdf")).toBe(false);
    expect(isAnswerFileName("三模数学试卷+答案.pdf")).toBe(false);
    expect(isAnswerFileName("期中答案与解析.pdf")).toBe(true);
    expect(pairsOf("/w/期中数学试题.pdf", "/w/期中数学试题及答案.pdf")).toEqual({});
    expect(pairsOf("/w/期中数学.docx", "/w/期中数学答案.pdf")).toEqual({});
    expect(pairsOf("/w/a/期中数学.pdf", "/w/b/期中数学答案.pdf")).toEqual({});
    expect(pairsOf("/w/期中数学.pdf", "/w/期中物理答案.pdf")).toEqual({});
  });

  it("are left apart when two answer files fit one paper, as there is no telling which", () => {
    expect(pairsOf("/w/期中数学.pdf", "/w/期中数学答案.pdf", "/w/期中数学答案(1).pdf")).toEqual({});
    expect(pairsOf("/w/期中数学.pdf", "/w/期中数学解析.pdf", "/w/期中数学答案.pdf")).toEqual({ "/w/期中数学.pdf": "/w/期中数学答案.pdf,/w/期中数学解析.pdf" });
    expect(pairsOf("/w/试卷.pdf", "/w/答案.pdf")).toEqual({ "/w/试卷.pdf": "/w/答案.pdf" });
  });

  it("are found from either of the two", () => {
    const siblings = ["/w/期中数学.pdf", "/w/期中数学答案.pdf", "/w/讲义.pdf"].map(file);
    expect(answerGroups(siblings).get(siblings[1].path)).toEqual({ paper: siblings[0], answers: [siblings[1]] });
    expect(answerGroups(siblings).get(siblings[0].path)?.answers[0]).toBe(siblings[1]);
    expect(answerGroups(siblings).get(siblings[2].path)).toBeUndefined();
  });
});
