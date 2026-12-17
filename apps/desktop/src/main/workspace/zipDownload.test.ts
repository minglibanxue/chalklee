import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buffer } from "node:stream/consumers";
import JSZip from "jszip";
import { afterEach, describe, expect, it } from "vitest";
import { zipEntries, zipSize, zipStream } from "./zipDownload";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

async function folder() {
  directory = await mkdtemp(path.join(tmpdir(), "chalklee-zip-"));
  const root = path.join(directory, "八年级 数学");
  await mkdir(path.join(root, "图片"), { recursive: true });
  await mkdir(path.join(root, ".chalklee", "history"), { recursive: true });
  await mkdir(path.join(root, "空文件夹"));
  await writeFile(path.join(root, "期中试卷.chalklee"), Buffer.from("PK chalklee"));
  await writeFile(path.join(root, "期中试卷.pdf"), Buffer.alloc(200_000, 7));
  await writeFile(path.join(root, "图片", "一.png"), Buffer.from([1, 2, 3]));
  await writeFile(path.join(root, ".chalklee", "history", "v1"), "internal");
  await writeFile(path.join(root, ".DS_Store"), "x");
  await writeFile(path.join(root, "~$期中试卷.docx"), "lock");
  await symlink("/etc/hosts", path.join(root, "外面.txt"));
  return root;
}

describe("folder downloads", () => {
  it("packs the folder as the tree shows it, its size known before sending", async () => {
    const root = await folder();
    const entries = await zipEntries([root]);
    expect(entries.map(entry => entry.name)).toEqual([
      "八年级 数学/", "八年级 数学/图片/", "八年级 数学/图片/一.png", "八年级 数学/期中试卷.chalklee", "八年级 数学/期中试卷.pdf", "八年级 数学/空文件夹/"
    ]);
    const archive = await buffer(zipStream(entries));
    expect(archive.length).toBe(zipSize(entries));
    const zip = await JSZip.loadAsync(archive);
    expect(await zip.file("八年级 数学/期中试卷.pdf")!.async("nodebuffer")).toEqual(await readFile(path.join(root, "期中试卷.pdf")));
    expect(await zip.file("八年级 数学/图片/一.png")!.async("nodebuffer")).toEqual(Buffer.from([1, 2, 3]));
    expect(zip.files["八年级 数学/空文件夹/"].dir).toBe(true);
  });

  it("opens with the system unzip, names in UTF-8", async () => {
    const root = await folder();
    const archive = path.join(directory, "下载.zip");
    await writeFile(archive, await buffer(zipStream(await zipEntries([root]))));
    const out = path.join(directory, "out");
    await mkdir(out);
    execFileSync("unzip", ["-q", archive, "-d", out]);
    expect(await readFile(path.join(out, "八年级 数学", "期中试卷.chalklee"), "utf8")).toBe("PK chalklee");
  });

  it("keeps two picked entries of the same name apart", async () => {
    const root = await folder();
    await mkdir(path.join(directory, "另一处"));
    await writeFile(path.join(directory, "另一处", "期中试卷.pdf"), "other");
    const names = (await zipEntries([path.join(root, "期中试卷.pdf"), path.join(directory, "另一处", "期中试卷.pdf")])).map(entry => entry.name);
    expect(names).toEqual(["期中试卷.pdf", "期中试卷 (2).pdf"]);
  });

  it("ends the download when a file changes while it is sent", async () => {
    const root = await folder();
    const entries = await zipEntries([path.join(root, "期中试卷.pdf")]);
    await writeFile(path.join(root, "期中试卷.pdf"), "shorter now");
    await expect(buffer(zipStream(entries))).rejects.toThrow("在下载时有改动");
  });
});
