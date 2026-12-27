import { mkdtemp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEmptyWhiteboardData, type WhiteboardData, type WhiteboardItem } from "../../shared/whiteboard/types";
import { readQuestionWhiteboard, readWhiteboardBlob, relocateQuestionWhiteboards, safeWhiteboardExportName, saveWhiteboardBlob, whiteboardStorageKey, writeQuestionWhiteboard } from "./whiteboard";

const tempDirs: string[] = [];

async function makeWorkspace() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "chalklee-wb-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) await rm(tempDirs.pop()!, { recursive: true, force: true });
});

describe("whiteboard workspace storage", () => {
  it("isolates boards for byte-copied documents sharing documentId and questionId", async () => {
    const root = await makeWorkspace();
    const original = path.join(root, "期中.chalklee");
    const copy = path.join(root, "期中 副本.chalklee");
    await writeFile(original, "a");
    await writeFile(copy, "a");

    const boardA = createEmptyWhiteboardData("期中.chalklee", "doc_1", "q_1");
    boardA.pages[0].items.push({ id: "s1", kind: "stroke", tool: "pen", color: "#111", width: 3, points: [[1, 2], [10, 20]] });
    await writeQuestionWhiteboard(root, original, boardA);

    // Duplicate has same documentId & questionId but must not share or overwrite original's board.
    expect(await readQuestionWhiteboard(root, copy, "doc_1", "q_1", { uniqueDocumentInWorkspace: false })).toBeNull();

    const boardB = createEmptyWhiteboardData("期中 副本.chalklee", "doc_1", "q_1");
    boardB.pages[0].items.push({ id: "t1", kind: "text", x: 50, y: 60, width: 200, text: "副本笔记", color: "#222", fontSize: 18 });
    await writeQuestionWhiteboard(root, copy, boardB);

    const readA = await readQuestionWhiteboard(root, original, "doc_1", "q_1", { uniqueDocumentInWorkspace: false });
    const readB = await readQuestionWhiteboard(root, copy, "doc_1", "q_1", { uniqueDocumentInWorkspace: false });
    expect(readA?.pages[0].items.map(i => i.id)).toEqual(["s1"]);
    expect(readB?.pages[0].items.map(i => i.id)).toEqual(["t1"]);
  });

  it("keeps what lines can be lined up with on a picture, without what is no share of it", async () => {
    const root = await makeWorkspace(), file = path.join(root, "几何.chalklee");
    await writeFile(file, "a");
    const board = createEmptyWhiteboardData("几何.chalklee", "doc_1", "q_1"), picture = { kind: "image" as const, x: 10, y: 10, width: 300, height: 200, assetId: "asset_1" };
    board.pages[0].items.push(
      { ...picture, id: "new", guides: { points: [[0.25, 0.5], [0.5, 0.5, true], [Number.NaN, 0]], lines: [[0.25, 0.5, 0.75, 0.5], [0, 0, 0.1, 0.1, true], [0, 0, 40, 0]] } },
      { ...picture, id: "old" }
    );
    await writeQuestionWhiteboard(root, file, board);
    const [kept, old] = (await readQuestionWhiteboard(root, file, "doc_1", "q_1", { uniqueDocumentInWorkspace: true }))!.pages[0].items;
    expect(kept).toEqual({ ...picture, id: "new", guides: { points: [[0.25, 0.5], [0.5, 0.5, true]], lines: [[0.25, 0.5, 0.75, 0.5], [0, 0, 0.1, 0.1, true]] } });
    expect(old).toEqual({ ...picture, id: "old" });
  });

  it("adopts board after an external rename/move when the documentId is unique and old path is gone", async () => {
    const root = await makeWorkspace();
    const oldPath = path.join(root, "旧名.chalklee");
    const newPath = path.join(root, "sub", "新名.chalklee");
    await mkdir(path.dirname(newPath), { recursive: true });
    await writeFile(newPath, "content");

    const board = createEmptyWhiteboardData("旧名.chalklee", "doc_unique", "q_2");
    board.pages[0].clearedBackup = [{ id: "s_old", kind: "stroke", tool: "pen", color: "#111", width: 3, points: [[0, 0], [5, 5]] }];
    await writeQuestionWhiteboard(root, oldPath, board);

    const adopted = await readQuestionWhiteboard(root, newPath, "doc_unique", "q_2", { uniqueDocumentInWorkspace: true });
    expect(adopted?.relativePath).toBe("sub/新名.chalklee");
    expect(adopted?.pages[0].clearedBackup?.[0].id).toBe("s_old");
  });

  it("relocates boards when a file or folder moves inside the workspace", async () => {
    const root = await makeWorkspace();
    const folderA = path.join(root, "高一");
    const folderB = path.join(root, "归档", "高一");
    const fileA = path.join(folderA, "函数.chalklee");
    const fileB = path.join(folderB, "函数.chalklee");

    const board = createEmptyWhiteboardData("高一/函数.chalklee", "doc_3", "q_9");
    board.pages[0].items.push({ id: "img_1", kind: "image", x: 10, y: 20, width: 300, height: 200, assetId: "asset_1", sha256: "a".repeat(64) });
    await writeQuestionWhiteboard(root, fileA, board);

    await relocateQuestionWhiteboards(root, folderA, folderB);
    expect(await readQuestionWhiteboard(root, fileA, "doc_3", "q_9")).toBeNull();
    const moved = await readQuestionWhiteboard(root, fileB, "doc_3", "q_9");
    expect(moved?.relativePath).toBe("归档/高一/函数.chalklee");
    expect(moved?.pages[0].items[0]).toMatchObject({ kind: "image", assetId: "asset_1", sha256: "a".repeat(64) });
  });

  it("formats safe export names", () => {
    expect(safeWhiteboardExportName("高一期中:测试.chalklee", "12", "png")).toBe("高一期中-测试-第12题板书.png");
    expect(safeWhiteboardExportName("  ", undefined, "pdf")).toBe("未命名文档-板书.pdf");
  });

  it("stores pasted blobs deduplicated by sha256 and persists dashed strokes, arrows and blob references", async () => {
    const root = await makeWorkspace();
    const docPath = path.join(root, "几何.chalklee");
    await writeFile(docPath, "doc");

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const savedA = await saveWhiteboardBlob(root, pngBytes, "image/png");
    const savedB = await saveWhiteboardBlob(root, pngBytes, "image/png");
    expect(savedA.blobId).toBe(savedB.blobId);
    expect(savedA.blobId).toMatch(/^[a-f0-9]{64}\.png$/);

    const loaded = await readWhiteboardBlob(root, savedA.blobId);
    expect(loaded?.mimeType).toBe("image/png");
    expect(Array.from(loaded!.bytes)).toEqual(Array.from(pngBytes));
    expect(await readWhiteboardBlob(root, "../evil.png")).toBeNull();

    const board = createEmptyWhiteboardData("几何.chalklee", "doc_geo", "q_1");
    board.pages[0].items.push(
      { id: "s_dash", kind: "stroke", tool: "pen", color: "#fff", width: 3, dashed: true, points: [[0, 0], [30, 10]] },
      { id: "arr_1", kind: "shape", shapeType: "arrow", color: "#fff", width: 3, dashed: true, points: [[0, 0], [100, 0]] },
      { id: "img_blob", kind: "image", x: 20, y: 30, width: 200, height: 150, assetId: `blob:${savedA.blobId}`, blobId: savedA.blobId, sha256: savedA.sha256 }
    );
    await writeQuestionWhiteboard(root, docPath, board);
    const reloaded = await readQuestionWhiteboard(root, docPath, "doc_geo", "q_1");
    expect(reloaded?.pages[0].items).toHaveLength(3);
    expect(reloaded?.pages[0].items[0]).toMatchObject({ kind: "stroke", dashed: true });
    expect(reloaded?.pages[0].items[1]).toMatchObject({ kind: "shape", shapeType: "arrow", dashed: true });
    expect(reloaded?.pages[0].items[2]).toMatchObject({ kind: "image", blobId: savedA.blobId, sha256: savedA.sha256 });
  });

  describe("coordinate systems, solids and newer shapes", () => {
    const line: WhiteboardItem = { id: "l", kind: "shape", shapeType: "line", color: "#111", width: 3, points: [[0, 0], [9, 9]] };
    const triangle: WhiteboardItem = { id: "t", kind: "shape", shapeType: "triangle", color: "#111", width: 3, points: [[0, 0], [9, 9], [0, 9]], names: "ABC", lettersAt: [null, [12, -8]] };
    const right: WhiteboardItem = { id: "p", kind: "shape", shapeType: "polygon", form: "right", color: "#111", width: 3, points: [[0, 0], [9, 9], [0, 9]] };
    const cube: WhiteboardItem = { id: "c", kind: "solid", solid: "box", color: "#111", width: 3, points: [[0, 9], [9, 9], [3, 6], [0, 0]], names: "ABCD-A₁B₁C₁D₁", lettersAt: [[-15.5, 4]] };
    const axes: WhiteboardItem = {
      id: "a", kind: "axes", x: 0, y: 0, width: 400, height: 400, xMin: -5, xMax: 5, yMin: -5, yMax: 5, color: "#111", grid: true, numbers: true, labels: true,
      rows: [{ id: "r", latex: "y=ax^2", hue: "red", marks: ["vertex"], spots: [[1, 2]] }], params: { a: 2 }
    };
    const all = [axes, line, cube, triangle, right], setUp = async () => {
      const root = await makeWorkspace(), file = path.join(root, "函数.chalklee"), board = createEmptyWhiteboardData("函数.chalklee", "doc", "q"), directory = path.join(root, ".chalklee", "whiteboard");
      await writeFile(file, "a");
      board.pages[0].items.push(...all);
      board.pages.push({ id: "page_2", items: [axes] });
      await writeQuestionWhiteboard(root, file, board);
      const main = (relative: string) => path.join(directory, `${whiteboardStorageKey(relative, "doc", "q")}.json`), read = (at = file) => readQuestionWhiteboard(root, at, "doc", "q");
      return { root, file, board, directory, main, read };
    };

    it("come back in their places, and the main file holds only what 0.7.0 can read", async () => {
      const { read, main } = await setUp(), known = JSON.parse(await readFile(main("函数.chalklee"), "utf8")) as WhiteboardData;
      expect((await read())?.pages[0].items).toEqual(all);
      expect(known.pages[0].items.map(item => item.id)).toEqual(["l", "t"]);
      expect(JSON.stringify(known)).not.toMatch(/names|lettersAt|axes|solid|polygon/);
    });

    it("outlive a save by 0.7.0, a page it deleted as blank and a move it made", async () => {
      const { root, read, main } = await setUp(), old = JSON.parse(await readFile(main("函数.chalklee"), "utf8")) as WhiteboardData;
      old.pages = [{ ...old.pages[0], items: [...old.pages[0].items.filter(({ id }) => id !== "l"), { ...line, id: "new" }] }];
      await writeFile(main("函数.chalklee"), JSON.stringify(old));
      const after = await read();
      expect(after?.pages[0].items.map(({ id }) => id).sort()).toEqual(["a", "c", "new", "p", "t"]);
      expect(after?.pages[0].items.find(({ id }) => id === "t")).toEqual(triangle);
      expect(after?.pages[1].items).toEqual([axes]);
      await rename(path.join(root, "函数.chalklee"), path.join(root, "新.chalklee"));
      await writeFile(main("新.chalklee"), JSON.stringify({ ...old, relativePath: "新.chalklee" }));
      await rm(main("函数.chalklee"));
      expect((await read(path.join(root, "新.chalklee")))?.pages[0].items).toHaveLength(5);
    });

    it("are still there when only their own file is left", async () => {
      const { read, main } = await setUp();
      await rm(main("函数.chalklee"));
      const after = await read();
      expect(after?.pages.map(page => page.items.map(({ id }) => id))).toEqual([["a", "c", "p"], ["a"]]);
    });

    it("move with the document and go when deleted", async () => {
      const { root, file, board, read, directory } = await setUp(), next = path.join(root, "归档", "函数.chalklee");
      await relocateQuestionWhiteboards(root, file, next);
      expect((await read(next))?.pages[0].items).toEqual(all);
      expect(await readdir(directory)).toHaveLength(2);
      await writeQuestionWhiteboard(root, next, { ...board, pages: [{ id: "page_1", items: [line] }] });
      expect(await readdir(directory)).toHaveLength(1);
      expect((await read(next))?.pages).toEqual([{ id: "page_1", items: [line] }]);
    });

    it("keep what a later version drew", async () => {
      const { file, root, board, directory, read } = await setUp(), figures = path.join(directory, (await readdir(directory)).find(name => name.includes("figures"))!), saved = JSON.parse(await readFile(figures, "utf8"));
      saved.pages[0].items.push({ at: 1, item: { id: "later", kind: "compass", turn: 30 } });
      await writeFile(figures, JSON.stringify(saved));
      expect((await read())?.pages[0].items).toHaveLength(5);
      await writeQuestionWhiteboard(root, file, board);
      expect(await readFile(figures, "utf8")).toContain("compass");
    });

    it("leave out what cannot be drawn", async () => {
      const { root, file, board, read } = await setUp();
      board.pages[0].items = [{ ...axes, xMax: -5 }, { ...axes, id: "b", rows: [{ id: "r", latex: "x", hue: "pink" as "red", marks: ["nose" as "vertex"] }], params: { a: Number.NaN } }, { ...cube, points: [[0, 0]] }, { ...triangle, lettersAt: [["1", 2] as unknown as [number, number], [900, 0]] }];
      await writeQuestionWhiteboard(root, file, board);
      expect((await read())?.pages[0].items).toEqual([{ ...axes, id: "b", rows: [{ id: "r", latex: "x", hue: "blue" }], params: {} }, { id: "t", kind: "shape", shapeType: "triangle", color: "#111", width: 3, points: [[0, 0], [9, 9], [0, 9]], names: "ABC" }]);
    });
  });
});
