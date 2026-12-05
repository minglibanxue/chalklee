import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkspaceFileNode } from "../../shared/contracts";
import { markOriginalsNotNeedingConversion, relocateNoteMarks, setOriginalConversionNeeded } from "./conversionMarks";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

const node = (file: string, size: number): WorkspaceFileNode => ({ kind: "file", id: `file:${file}`, fileId: file, path: file, name: path.basename(file),
  extension: path.extname(file).slice(1) as WorkspaceFileNode["extension"], size, modifiedAt: 1, status: "unparsed" });

describe("originals and notes kept from conversion", () => {
  it("remembers a Markdown by its place and an original by its content, each without the other", async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-marks-")));
    await mkdir(path.join(root, "讲义"));
    const note = path.join(root, "讲义", "第一课.md"), book = path.join(root, "课本.pdf");
    await writeFile(note, "1. 计算 1+1。\n"); await writeFile(book, "%PDF-1.4 课本");
    await setOriginalConversionNeeded(root, { path: note, size: 1 }, false);
    await setOriginalConversionNeeded(root, { path: book, size: 15 }, false);
    // A note keeps its mark while the teacher edits it.
    await writeFile(note, "1. 计算 1+1。\n2. 计算 2+2。\n");
    const files = [node(note, 30), node(book, 15), node(path.join(root, "其他.md"), 5)];
    await markOriginalsNotNeedingConversion(root, files);
    expect(files.map(file => !!file.noConversion)).toEqual([true, true, false]);

    await setOriginalConversionNeeded(root, { path: note, size: 30 }, true);
    const again = [node(note, 30), node(book, 15)];
    await markOriginalsNotNeedingConversion(root, again);
    expect(again.map(file => !!file.noConversion)).toEqual([false, true]);
  });

  it("keeps a note's mark when it, or its folder, is renamed or moved", async () => {
    root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-marks-")));
    await mkdir(path.join(root, "讲义"));
    const note = path.join(root, "讲义", "第一课.md"), other = path.join(root, "讲义一", "笔记.md");
    await writeFile(note, "笔记\n");
    await setOriginalConversionNeeded(root, { path: note, size: 1 }, false);
    await setOriginalConversionNeeded(root, { path: other, size: 1 }, false);

    const renamed = path.join(root, "讲义", "第1课.md");
    await relocateNoteMarks(root, note, renamed);
    const moved = path.join(root, "七下", "讲义", "第1课.md");
    await relocateNoteMarks(root, path.join(root, "讲义"), path.join(root, "七下", "讲义"));
    const files = [node(moved, 1), node(other, 1), node(note, 1), node(renamed, 1)];
    await markOriginalsNotNeedingConversion(root, files);
    // A folder whose name only starts the same is not inside the one moved.
    expect(files.map(file => !!file.noConversion)).toEqual([true, true, false, false]);
  });
});
