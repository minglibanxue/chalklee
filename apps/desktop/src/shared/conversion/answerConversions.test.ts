import { describe, expect, it } from "vitest";
import type { WorkspaceFileNode } from "../contracts";
import { conversionItemFor, conversionItems } from "./answerConversions";

const file = (path: string, more: Partial<WorkspaceFileNode> = {}): WorkspaceFileNode => ({ kind: "file", id: `file:${path}`, fileId: path, path, name: path.split("/").pop()!,
  extension: path.split(".").pop() as WorkspaceFileNode["extension"], size: 1, modifiedAt: 1, status: "unparsed", ...more });
const paths = (item: ReturnType<typeof conversionItemFor>) => ({ file: item.file.path, joined: item.joined?.map(entry => entry.path).join(","), into: item.into });

describe("what converting an original takes", () => {
  const paper = file("/w/期中数学试卷.pdf"), answers = file("/w/期中数学答案.pdf"), notes = file("/w/讲义.pdf"), elsewhere = file("/w/旧/期中数学答案.pdf");
  it("is the paper with its answer file beside it, from either of the two", () => {
    expect(paths(conversionItemFor(paper, [paper, answers, notes, elsewhere]))).toEqual({ file: paper.path, joined: answers.path, into: undefined });
    expect(paths(conversionItemFor(answers, [paper, answers, notes]))).toEqual({ file: paper.path, joined: answers.path, into: undefined });
    expect(paths(conversionItemFor(notes, [paper, answers, notes]))).toEqual({ file: notes.path, joined: undefined, into: undefined });
  });

  it("puts an answer file into its paper's ChalkLee converted before, and leaves alone what is converting or in parts", () => {
    const done = file(paper.path, { convertedTo: ["/w/期中数学试卷.chalklee"] });
    expect(paths(conversionItemFor(answers, [done, answers]))).toEqual({ file: paper.path, joined: answers.path, into: "/w/期中数学试卷.chalklee" });
    expect(paths(conversionItemFor(answers, [file(paper.path, { convertedTo: ["/w/a.chalklee", "/w/b.chalklee"] }), answers])).joined).toBeUndefined();
    expect(paths(conversionItemFor(paper, [paper, answers], new Set([answers.path]))).joined).toBeUndefined();
    expect(paths(conversionItemFor(answers, [file(paper.path, { partConversion: { path: "/w/期中数学试卷.chalklee", count: 9, parts: [{ from: 1, to: 4 }] } }), answers])).joined).toBeUndefined();
  });

  it("is the paper and its answers for two picked together, one answers by its name, however else they are named", () => {
    const math = file("/w/数学.pdf"), key = file("/w/参考答案.pdf");
    expect(conversionItems([math, key], [math, key, notes]).map(paths)).toEqual([{ file: math.path, joined: key.path, into: undefined }]);
    // Not three, not a file that holds both, not two kinds or two folders.
    expect(conversionItems([math, key, notes], [math, key, notes]).every(item => !item.joined)).toBe(true);
    expect(conversionItems([file("/w/数学试题及答案.pdf"), key], []).every(item => !item.joined)).toBe(true);
    expect(conversionItems([file("/w/数学.docx"), key], []).every(item => !item.joined)).toBe(true);
    expect(conversionItems([file("/w/甲/数学.pdf"), key], []).every(item => !item.joined)).toBe(true);
  });

  it("in a batch, is one conversion for each paper and its answers, and one for each other original", () => {
    const items = conversionItems([paper, answers, notes], [paper, answers, notes]).map(paths);
    expect(items).toEqual([{ file: paper.path, joined: answers.path, into: undefined }, { file: notes.path, joined: undefined, into: undefined }]);
    const done = file(paper.path, { convertedTo: ["/w/期中数学试卷.chalklee"] });
    expect(conversionItems([answers, notes], [done, answers, notes]).map(paths)[0]).toEqual({ file: paper.path, joined: answers.path, into: "/w/期中数学试卷.chalklee" });
    // A paper takes its answer file along though it was left out, as it does by itself, unless the answers are converting.
    expect(conversionItems([paper, notes], [paper, answers, notes]).map(paths)[0]).toEqual({ file: paper.path, joined: answers.path, into: undefined });
    expect(conversionItems([paper, notes], [paper, answers, notes], new Set([answers.path])).map(paths)[0]).toEqual({ file: paper.path, joined: undefined, into: undefined });
  });
});
