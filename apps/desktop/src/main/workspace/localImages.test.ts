import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_IMAGE_MAX_BYTES, localImageFile, readLocalImage } from "./localImages";

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
let root = "", doc = "";

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "chalklee-local-image-"));
  await mkdir(path.join(root, "图片"), { recursive: true });
  await mkdir(path.join(root, "讲义"), { recursive: true });
  await writeFile(path.join(root, "图片", "第3题.png"), png);
  await writeFile(path.join(root, "图片", "带 空格.svg"), "<svg/>");
  doc = path.join(root, "讲义", "第三讲.md");
});

afterAll(async () => { await rm(root, { recursive: true, force: true }); });

describe("pictures a Markdown keeps beside itself", () => {
  it("reads a path beside the Markdown, however it is written", () => {
    // A plain path is relative to the Markdown's own folder, which is the one a teacher means.
    expect(localImageFile(doc, "第3题.png", root)).toBe(path.join(root, "讲义", "第3题.png"));
    expect(localImageFile(doc, "图片/第3题.png", root)).toBe(path.join(root, "讲义", "图片", "第3题.png"));
    // A sibling folder, an escaped space, angle brackets and Windows separators all name the same file.
    expect(localImageFile(doc, "../图片/第3题.png", root)).toBe(path.join(root, "图片", "第3题.png"));
    expect(localImageFile(doc, "../图片/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC.svg", root)).toBe(path.join(root, "图片", "带 空格.svg"));
    expect(localImageFile(doc, "<../图片/第3题.png>", root)).toBe(path.join(root, "图片", "第3题.png"));
    expect(localImageFile(doc, "..\\图片\\第3题.png", root)).toBe(path.join(root, "图片", "第3题.png"));
    // A query string or fragment is not part of a file name.
    expect(localImageFile(doc, "../图片/第3题.png?v=2", root)).toBe(path.join(root, "图片", "第3题.png"));
    // An absolute path inside the workspace is read too.
    expect(localImageFile(doc, path.join(root, "图片", "第3题.png"), root)).toBe(path.join(root, "图片", "第3题.png"));
  });

  it("refuses what it cannot read, and says why", () => {
    expect(() => localImageFile(doc, "", root)).toThrow("图片路径为空。");
    expect(() => localImageFile(doc, "../图片/讲义.pdf", root)).toThrow("不支持的图片格式");
    // A document must not reach past the workspace by naming a path.
    expect(() => localImageFile(doc, "../../../../etc/passwd", root)).toThrow("图片不在当前工作区内");
    expect(() => localImageFile(doc, "C:\\Windows\\win.ini", root)).toThrow("图片不在当前工作区内");
  });

  it("reads the bytes and the media type of a picture that is there", async () => {
    const read = await readLocalImage(doc, "../图片/第3题.png", root);
    expect(read.mediaType).toBe("image/png");
    expect(Array.from(read.data)).toEqual(Array.from(png));
    expect((await readLocalImage(doc, "../图片/带 空格.svg", root)).mediaType).toBe("image/svg+xml");
  });

  it("tells a missing picture from an empty one", async () => {
    await expect(readLocalImage(doc, "../图片/没有这张.png", root)).rejects.toThrow("找不到图片：没有这张.png");
    await writeFile(path.join(root, "图片", "空.png"), new Uint8Array(0));
    await expect(readLocalImage(doc, "../图片/空.png", root)).rejects.toThrow("图片是空文件：空.png");
  });

  it("keeps a ceiling of 25 MB on one picture", () => {
    expect(LOCAL_IMAGE_MAX_BYTES).toBe(25 * 1024 * 1024);
  });
});
