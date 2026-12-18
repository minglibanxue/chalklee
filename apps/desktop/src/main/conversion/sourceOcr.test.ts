import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OcrReference } from "./ocrReference";

vi.mock("electron", () => ({ nativeImage: {}, safeStorage: {}, app: {} }));
vi.mock("../settings/ocr", () => ({ externalOcr: async () => undefined }));

const { recognizeSourcePages } = await import("./sourceOcr");
const { OcrError } = await import("./ocrReference");

const ocr = { provider: "doc2x" as const, apiKey: "secret-key", baseUrl: "https://v2.doc2x.noedgeai.com" };
const pdf = new TextEncoder().encode("%PDF-1.7 two pages");
const reading = (page: number): OcrReference => ({
  unitId: `page_${page}`, provider: "doc2x", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", tables: [], imageCandidates: [],
  layouts: [
    { id: "a", type: "text", box: [80, 100, 840, 40], text: `${page}. 如图，求 $x^2+1$ 的值。` },
    { id: "b", type: "image", box: [120, 160, 300, 240] }
  ]
});

let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(tmpdir(), "chalklee-source-ocr-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function service(count = 2) {
  const render = vi.fn(async (_pdf: Uint8Array, pages: number[]) => ({ count, images: pages.filter(page => page <= count).map(page => ({ page, dataUrl: `data:image/png;base64,UEFHRS${page}` })) }));
  const recognize = vi.fn(async (png: string) => reading(Number(png.at(-1))));
  return { render, recognize, read: (pages?: number[]) => recognizeSourcePages({ pdf, pages, root, ocr, render, recognizer: { recognize } }) };
}

describe("reading an original's pages with the teacher's OCR", () => {
  it("says how to set one up when there is none", async () => {
    const { render } = service();
    await expect(recognizeSourcePages({ pdf, pages: [1], root, ocr: undefined, render })).rejects.toThrow("外部 AI 连接");
    expect(render).not.toHaveBeenCalled();
  });

  it("returns the words with figure places and asks the service only once for a page", async () => {
    const first = service();
    const result = await first.read([2, 1]);
    expect(result).toMatchObject({ service: "Doc2X", pageCount: 2 });
    expect(result.pages.map(page => page.page)).toEqual([1, 2]);
    expect(result.pages[0]).toMatchObject({ markdown: expect.stringContaining("$x^2+1$"), figures: [{ crop: [120, 160, 300, 240] }] });
    expect(result.pages[0]).toMatchObject({ markdown: expect.stringContaining(`[[${(result.pages[0] as { figures: { id: string }[] }).figures[0].id}]]`) });
    expect(first.recognize).toHaveBeenCalledTimes(2);

    // Read again, even with another key: the pages are kept, and only the new one goes to the service.
    const again = service();
    const second = await recognizeSourcePages({ pdf, pages: [1, 2], root, ocr: { ...ocr, apiKey: "another" }, render: again.render, recognizer: { recognize: again.recognize } });
    expect(second.pages).toEqual(result.pages);
    expect(again.render).not.toHaveBeenCalled();
    expect(again.recognize).not.toHaveBeenCalled();
  });

  it("reads a two-page spread in its halves and gives the figures' places on the whole page", async () => {
    const render = vi.fn(async () => ({ count: 1, images: [
      { page: 1, dataUrl: "data:image/png;base64,TEVGVA1", region: [0, 0, .5, 1] as [number, number, number, number] },
      { page: 1, dataUrl: "data:image/png;base64,UklHSFQ1", region: [.5, 0, .5, 1] as [number, number, number, number] }
    ] }));
    const recognize = vi.fn(async () => reading(1));
    const result = await recognizeSourcePages({ pdf, pages: [1], root, ocr, render, recognizer: { recognize } });
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(result.pages).toHaveLength(1);
    expect((result.pages[0] as { figures: { crop: number[] }[] }).figures.map(figure => figure.crop)).toEqual([[60, 160, 150, 240], [560, 160, 150, 240]]);
  });

  it("keeps AI Studio readings separate by model and reports which one read the page", async () => {
    const { render, recognize } = service(1);
    const read = (model: "PaddleOCR-VL-1.8" | "PP-StructureV4") => recognizeSourcePages({
      pdf, root, pages: [1], ocr: { provider: "aistudio-paddleocr-vl", model, apiKey: "key" }, render, recognizer: { recognize }
    });
    expect((await read("PaddleOCR-VL-1.8")).service).toBe("百度飞桨 PaddleOCR-VL-1.8");
    expect((await read("PP-StructureV4")).readBy.get(1)).toBe("百度飞桨 PP-StructureV4");
    await read("PaddleOCR-VL-1.8");
    expect(recognize).toHaveBeenCalledTimes(2);
  });

  it("reads a page again for another service", async () => {
    await service().read([1]);
    const other = service();
    await recognizeSourcePages({ pdf, pages: [1], root, ocr: { provider: "somark", apiKey: "k", baseUrl: "https://somark.example" }, render: other.render, recognizer: { recognize: other.recognize } });
    expect(other.recognize).toHaveBeenCalledTimes(1);
  });

  it("reads the first pages there are without pages, and refuses a page the PDF does not have", async () => {
    const { read, recognize } = service(2);
    expect((await read()).pages.map(page => page.page)).toEqual([1, 2]);
    expect(recognize).toHaveBeenCalledTimes(2);
    await expect(read([3])).rejects.toThrow("原稿共 2 页");
  });

  it("keeps the pages read when one fails, and stops at a problem with the account", async () => {
    const { render } = service();
    const flaky = vi.fn(async (png: string) => { if (png.endsWith("2")) throw new OcrError("解析超时"); return reading(1); });
    const result = await recognizeSourcePages({ pdf, pages: [1, 2], root, ocr, render, recognizer: { recognize: flaky } });
    expect(result.pages).toMatchObject([{ page: 1, markdown: expect.any(String) }, { page: 2, error: "解析超时" }]);

    const broke = vi.fn(async () => { throw new OcrError("Doc2X 剩余解析额度不足，请充值后重试。", true); });
    await expect(recognizeSourcePages({ pdf, pages: [2], root, ocr, render, recognizer: { recognize: broke } })).rejects.toThrow("Doc2X 剩余解析额度不足");
  });

  it("goes on with another OCR the teacher added once the balance runs out, keeping the pages read", async () => {
    const { render } = service(3);
    const spent = vi.fn(async (png: string) => { if (!png.endsWith("1")) throw new OcrError("Doc2X 剩余解析额度不足，请充值后重试。", true); return reading(1); });
    const other = vi.fn(async (png: string) => reading(Number(png.at(-1))));
    const somark = { provider: "somark" as const, apiKey: "k", baseUrl: "https://somark.example" };
    const fallback = vi.fn(async () => ({ name: "SoMark", ocr: somark, recognizer: { recognize: other } }));
    const result = await recognizeSourcePages({ pdf, pages: [1, 2, 3], root, ocr, name: "学校 Doc2X", render, recognizer: { recognize: spent }, fallback });
    expect(result.pages.map(page => "markdown" in page)).toEqual([true, true, true]);
    expect(other.mock.calls.map(([png]) => png.at(-1)).sort()).toEqual(["2", "3"]);
    expect(Object.fromEntries(result.readBy)).toEqual({ 1: "Doc2X", 2: "SoMark", 3: "SoMark" });
    expect(result.note).toBe("学校 Doc2X 余额不足，已改用 SoMark 识别");
    expect(fallback).toHaveBeenCalledTimes(1);

    // With none to go on with it stops as before; a wrong key is not gone on from.
    const none = vi.fn(async () => undefined);
    await expect(recognizeSourcePages({ pdf, pages: [2], root: await mkdtemp(path.join(root, "a-")), ocr, render, recognizer: { recognize: spent }, fallback: none })).rejects.toThrow("额度不足");
    expect(none).toHaveBeenCalledTimes(1);
    const refused = vi.fn(async () => { throw new OcrError("Doc2X API Key 无效或服务未开通，请检查设置。", true); });
    await expect(recognizeSourcePages({ pdf, pages: [2], root: await mkdtemp(path.join(root, "b-")), ocr, render, recognizer: { recognize: refused }, fallback })).rejects.toThrow("Key 无效");
    expect(fallback).toHaveBeenCalledTimes(1);
  });
});
