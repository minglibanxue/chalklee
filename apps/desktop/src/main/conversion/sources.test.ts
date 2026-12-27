import { createHash } from "node:crypto";
import { mkdtemp, realpath, rm, truncate, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../renderer/src/editor/editing";
import { snapshotConversionSources } from "./sources";

vi.mock("electron", () => ({ nativeImage: {}, app: { getPath: () => "" } }));

let root: string;
beforeEach(async () => { root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-paired-sources-"))); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const digest = (content: string) => createHash("sha256").update(content).digest("hex");
async function original(name: string, content: string) { await writeFile(path.join(root, name), content); return path.join(root, name); }
/** A ChalkLee converted from 数学.pdf and, as its answers, 参考答案.pdf: names no rule pairs. */
async function pairedDocument(withAnalysis = false) {
  const document = createEmptyChalkLeeDocument("数学");
  document.provenance = { method: "import", sources: [
    { id: "original", type: "pdf", fileName: "数学.pdf", relativePath: "数学.pdf", sha256: digest("paper") },
    { id: "joined_1", type: "pdf", fileName: "参考答案.pdf", relativePath: "参考答案.pdf", sha256: digest("answers") }
  ] };
  if (withAnalysis) document.provenance.sources.push({ id: "joined_2", type: "docx", fileName: "讲评.docx", relativePath: "讲评.docx", sha256: digest("analysis") });
  await writeFile(path.join(root, "数学.chalklee"), await createChalkLeeArchive(document));
  return path.join(root, "数学.chalklee");
}
const paths = (snapshots: Awaited<ReturnType<typeof snapshotConversionSources>>) => snapshots.map(item => [path.basename(item.source.path), ...(item.joined ?? []).map(entry => path.basename(entry.source.path)), item.into && path.basename(item.into)]);

it("checks the full source size for a page range and the combined size for a paper with answers", async () => {
  const sourcePath = await original("paper.pdf", "paper"), answers = await original("answers.pdf", "");
  await truncate(answers, 100 * 1024 * 1024);
  await expect(snapshotConversionSources(root, { sourcePath, joined: [answers] })).rejects.toThrow("合计超过 100 MB");
  await truncate(answers, 100 * 1024 * 1024 + 1);
  await expect(snapshotConversionSources(root, { sourcePath: answers, part: { from: 1, to: 2 } })).rejects.toThrow("先拆分");
});

describe("what one start converts", () => {
  it("converts a paper and its answer file again together into their ChalkLee, from either of them, the answers edited or not", async () => {
    const paper = await original("数学.pdf", "paper"), answers = await original("参考答案.pdf", "answers"), into = await pairedDocument();
    expect(paths(await snapshotConversionSources(root, { sourcePath: paper, into }))).toEqual([["数学.pdf", "参考答案.pdf", "数学.chalklee"]]);
    await writeFile(answers, "answers, put right");
    expect(paths(await snapshotConversionSources(root, { sourcePath: answers, into }))).toEqual([["数学.pdf", "参考答案.pdf", "数学.chalklee"]]);
  });

  it("keeps both companions exactly once and refuses an incomplete reconversion", async () => {
    const sourcePath = await original("数学.pdf", "paper"), answers = await original("参考答案.pdf", "answers");
    const notes = await original("讲评.docx", "analysis"), into = await pairedDocument(true);
    expect(paths(await snapshotConversionSources(root, { sourcePath, joined: [sourcePath, answers, notes, answers] })))
      .toEqual([["数学.pdf", "参考答案.pdf", "讲评.docx", undefined]]);
    expect(paths(await snapshotConversionSources(root, { sourcePath: notes, into })))
      .toEqual([["数学.pdf", "参考答案.pdf", "讲评.docx", "数学.chalklee"]]);
    await rm(notes);
    await expect(snapshotConversionSources(root, { sourcePath, into })).rejects.toThrow("找不到原来关联的答案或解析");
  });

  it("does not write an answer file alone into its paper's ChalkLee once the paper is gone", async () => {
    const answers = await original("参考答案.pdf", "answers"), into = await pairedDocument();
    await expect(snapshotConversionSources(root, { sourcePath: answers, into })).rejects.toThrow("试卷原稿不在旁边了");
  });

  it("converts a paper and its answers each by itself when together they have more pages than one conversion takes", async () => {
    const paper = await original("练习册.pdf", "paper"), answers = await original("练习册答案.pdf", "answers");
    const pages = (counts: number[]) => async () => counts;
    expect(paths(await snapshotConversionSources(root, { sourcePath: paper, joined: [answers] }, pages([120, 30])))).toEqual([["练习册.pdf", "练习册答案.pdf", undefined]]);
    expect(paths(await snapshotConversionSources(root, { sourcePath: paper, joined: [answers] }, pages([180, 40])))).toEqual([["练习册.pdf", undefined], ["练习册答案.pdf", undefined]]);
    // Asked for from the answer file once the paper had its ChalkLee: the paper is not converted again for nothing.
    expect(paths(await snapshotConversionSources(root, { sourcePath: paper, joined: [answers], into: path.join(root, "练习册.chalklee"), fromJoined: true }, pages([180, 40]))))
      .toEqual([["练习册答案.pdf", undefined]]);
  });
});
