import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readMarkdownImage, readMarkdownImages } from "./markdownImages";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const temporary = async () => { const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-md-images-"))); roots.push(root); return root; };
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3]);

/** A note in 讲义/ with its pictures in 讲义/图片/, a picture outside the workspace and one in ChalkLee's own data. */
async function workspace() {
  const outside = await temporary(), root = await temporary();
  await mkdir(path.join(root, "讲义", "图片"), { recursive: true });
  await mkdir(path.join(root, ".chalklee"));
  await writeFile(path.join(root, "讲义", "图片", "a b.png"), png);
  await writeFile(path.join(root, "讲义", "图片", "notes.txt"), "不是图片");
  await writeFile(path.join(root, "封面.png"), png);
  await writeFile(path.join(outside, "secret.png"), png);
  await writeFile(path.join(root, ".chalklee", "x.png"), png);
  await symlink(path.join(outside, "secret.png"), path.join(root, "讲义", "图片", "link.png"));
  const note = path.join(root, "讲义", "Unit 1.md");
  await writeFile(note, "# Unit 1");
  return { root, outside, note };
}

describe("pictures a Markdown note shows from the workspace", () => {
  it("reads a picture by its address relative to the note, written any common way", async () => {
    const { root, note } = await workspace();
    for (const address of ["图片/a b.png", "<./图片/a b.png>", "%E5%9B%BE%E7%89%87/a%20b.png", "../封面.png"]) {
      const image = await readMarkdownImage(root, note, address);
      expect(image?.mediaType).toBe("image/png");
      expect(new Uint8Array(image!.data)).toEqual(png);
    }
  });

  it("reads nothing outside the workspace, in its hidden folders, or that is not a picture", async () => {
    const { root, outside, note } = await workspace();
    for (const address of [`../../${path.basename(outside)}/secret.png`, path.join(outside, "secret.png"), "图片/link.png", "../.chalklee/x.png", "图片/notes.txt", "图片/missing.png", "https://example.com/a.png"])
      expect(await readMarkdownImage(root, note, address)).toBeNull();
    await expect(readMarkdownImage(root, path.join(root, "封面.png"), "封面.png")).rejects.toThrow("Markdown");
    await expect(readMarkdownImage(root, path.join(outside, "a.md"), "secret.png")).rejects.toThrow();
  });

  it("gives a conversion the note's pictures keyed by their addresses as it reads them", async () => {
    const { root, outside, note } = await workspace();
    const text = `![甲](图片/a%20b.png)\n\n![乙](<图片/a b.png>)\n\n![外](../../${path.basename(outside)}/secret.png)\n\n![网](https://example.com/a.png)\n\n![缺](图片/missing.png)`;
    const images = await readMarkdownImages(root, note, new TextEncoder().encode(text));
    expect(Object.keys(images).sort()).toEqual(["%E5%9B%BE%E7%89%87/a%20b.png"]);
    expect(images["%E5%9B%BE%E7%89%87/a%20b.png"]).toEqual(png);
  });
});
