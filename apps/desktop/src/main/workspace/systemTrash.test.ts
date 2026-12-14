import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { explainTrashFailure, systemTrash } from "./systemTrash";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function setup() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-trash-")));
  roots.push(root);
  const bin = path.join(root, "bin"), folder = path.join(root, "第一单元");
  await mkdir(bin); await mkdir(path.join(folder, "讲义"), { recursive: true });
  await writeFile(path.join(folder, "讲义", "教案.docx"), "lesson");
  const trashItem = vi.fn(async (entry: string) => { await rename(entry, path.join(bin, path.basename(entry))); });
  return { bin, folder, trashItem };
}

describe("system trash on Windows", () => {
  it("tries a brief refusal again, and leaves the entry in place with the reason when the bin keeps refusing", async () => {
    const { bin, folder, trashItem } = await setup();
    const delay = vi.fn(async () => {});
    trashItem.mockRejectedValueOnce(new Error("Failed to perform delete operation"));
    await systemTrash(trashItem, { platform: "win32", delay })(folder);
    expect(delay).toHaveBeenCalledOnce();
    expect(await readFile(path.join(bin, "第一单元", "讲义", "教案.docx"), "utf8")).toBe("lesson");

    const { folder: kept, trashItem: refusing } = await setup();
    refusing.mockRejectedValue(new Error("Failed to perform delete operation"));
    const explain = vi.fn(async (entry: string) => explainTrashFailure(entry, async file => file.endsWith("教案.docx")));
    await expect(systemTrash(refusing, { platform: "win32", delay, explain })(kept)).rejects.toThrow("其中的《教案.docx》正在其他程序中打开，关闭后再试。");
    expect(refusing).toHaveBeenCalledTimes(4);
    expect(await readFile(path.join(kept, "讲义", "教案.docx"), "utf8")).toBe("lesson");
  });

  it("names a path too long for the bin, or else the remaining causes", async () => {
    const { folder } = await setup();
    const deep = path.join(folder, "讲义", "long-folder-name-".repeat(12));
    await mkdir(deep); await writeFile(path.join(deep, "练习.pdf"), "");
    expect(await explainTrashFailure(folder, async () => false)).toBe(`其中的《${path.basename(deep)}》路径过长，改短文件夹或文件名称后再试。`);
    await rm(deep, { recursive: true });
    expect(await explainTrashFailure(path.join(folder, "讲义", "教案.docx"), async () => false)).toBe("可能正被其他程序使用，或所在位置（如 U 盘、网络文件夹）不支持回收站。");
  });
});
