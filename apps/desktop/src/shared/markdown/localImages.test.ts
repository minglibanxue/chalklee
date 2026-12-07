import { describe, expect, it } from "vitest";
import { parseMarkdownDocument } from "./document";
import {
  isLocalPicturePath, localImageWarnings, pendingLocalImages, resolveLocalImages, type ReadLocalImage
} from "./localImages";

const bytes = (text: string) => new TextEncoder().encode(text).buffer;
const signal = () => new AbortController().signal;
const markdown = (text: string) => parseMarkdownDocument(bytes(text), signal(), { keepLocalImages: true });
const picture = (values = [1, 2, 3]) => ({ mediaType: "image/png", bytes: Uint8Array.from(values) });
const imageNodes = (model: ReturnType<typeof markdown>) => (JSON.stringify(model.sections).match(/"kind":"image"/g) ?? []).length;

describe("pictures a Markdown keeps beside itself", () => {
  it("tells a path from an address, an inline picture and a browser URL", () => {
    for (const path of ["图片/第3题.png", "./figure-1.svg", "../shared/a.jpg", "C:\\讲义\\图1.png", "图 1.png"]) {
      expect(isLocalPicturePath(path)).toBe(true);
    }
    for (const other of ["", "   ", "https://a.test/x.png", "http://a.test/x.png", "data:image/png;base64,AAAA", "file:///C:/a.png", "blob:http://a.test/1"]) {
      expect(isLocalPicturePath(other)).toBe(false);
    }
  });

  it("keeps a path as a picture with its bytes still to be read, once per path", () => {
    const model = markdown("![图一](图片/1.png)\n\n再来 ![图一](图片/1.png)\n\n![图二](./2.svg)");
    expect(model.assets.map(asset => asset.local)).toEqual(["图片/1.png", "./2.svg"]);
    expect(model.assets.every(asset => asset.mime === "" && asset.bytes.length === 0)).toBe(true);
    expect(imageNodes(model)).toBe(3);
    // Nothing is reported yet: the reader decides whether the path could be read.
    expect(model.warnings).toEqual([]);
  });

  it("leaves the text form for a reader that cannot reach the file system", () => {
    const model = parseMarkdownDocument(bytes("![图一](图片/1.png)"), signal(), {});
    expect(model.assets).toHaveLength(0);
    expect(JSON.stringify(model.sections)).toContain("[图片：图一] (图片/1.png)");
  });

  it("fills every path with the bytes read from disk, asking once per path", async () => {
    const model = markdown("![甲](图片/1.png)\n\n![甲](图片/1.png)\n\n![乙](图片/2.png)");
    const asked: string[] = [];
    const readImage: ReadLocalImage = async path => { asked.push(path); return picture(); };
    const result = await resolveLocalImages(model, readImage, signal());
    expect(asked).toEqual(["图片/1.png", "图片/2.png"]);
    expect(result).toEqual({ read: 2, failures: [] });
    expect(model.assets).toHaveLength(2);
    expect(model.assets.every(asset => asset.mime === "image/png" && asset.bytes.length === 3 && asset.local)).toBe(true);
    expect(pendingLocalImages(model)).toEqual([]);
  });

  it("keeps a path that could not be read for the importer to print, and says which one", async () => {
    const model = markdown("![甲](图片/缺失.png)");
    const readImage: ReadLocalImage = async () => ({ error: "找不到图片：缺失.png" });
    const result = await resolveLocalImages(model, readImage, signal());
    expect(result).toEqual({ read: 0, failures: [{ path: "图片/缺失.png", reason: "找不到图片：缺失.png" }] });
    expect(model.assets[0].bytes).toHaveLength(0);
    expect(localImageWarnings(result.failures)).toEqual([
      "有 1 张本地图片未能读入，已按原路径保留为图片说明，请对照原稿补充。（图片/缺失.png：找不到图片：缺失.png）"
    ]);
  });

  it("treats an empty file as a picture that could not be read", async () => {
    const model = markdown("![甲](图片/空.png)");
    const result = await resolveLocalImages(model, async () => ({ mediaType: "image/png", bytes: new Uint8Array(0) }), signal());
    expect(result.failures).toEqual([{ path: "图片/空.png", reason: "本地图片没有内容" }]);
  });

  it("reads no more than the limit and names the rest", async () => {
    const model = markdown(Array.from({ length: 3 }, (_, index) => `![图${index}](图片/${index}.png)`).join("\n\n"));
    const result = await resolveLocalImages(model, async () => picture(), signal(), { limit: 2 });
    expect(result.read).toBe(2);
    expect(result.failures).toEqual([{ path: "图片/2.png", reason: "单篇最多读取 2 张本地图片" }]);
  });

  it("stops when the conversion is cancelled", async () => {
    const model = markdown("![甲](图片/1.png)");
    const controller = new AbortController();
    controller.abort(new Error("已停止转换。"));
    await expect(resolveLocalImages(model, async () => picture(), controller.signal)).rejects.toThrow("已停止转换。");
  });
});
