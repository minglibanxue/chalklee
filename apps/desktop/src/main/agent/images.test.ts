import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentWorkspaceService } from "./workspace";
import { CHALKLEE_TOOLS, toolArguments } from "./tools/catalog";
import type { ToolHost } from "./tools/toolKit";
import { measurePage } from "../../shared/document/pageMeasure";

const decoded: string[] = [];
const picture = { getSize: () => ({ width: 400, height: 200 }), crop: () => ({ toPNG: () => Buffer.from("png") }), isEmpty: () => false, resize: () => picture, toBitmap: () => Buffer.alloc(400 * 200 * 4) };
vi.mock("electron", () => ({ nativeImage: {
  createFromDataURL: (url: string) => {
    decoded.push(url.slice(0, url.indexOf(";")));
    return picture;
  },
  createFromBitmap: () => ({ toJPEG: () => Buffer.from("jpg") })
} }));

let base: string, root: string, outside: string;
const tool = (name: string) => CHALKLEE_TOOLS.find(item => item.name === name)!;
const host = (surface: "assistant" | "mcp") => ({ surface, root, documents: new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn() }) }) as ToolHost;
const insert = (surface: "assistant" | "mcp", picture: string) => tool("content_insert").execute(
  toolArguments(tool("content_insert"), { path: "讲义.chalklee", blocks: [{ type: "image", path: picture, alt: "示意图" }] }), host(surface));

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-pictures-")));
  root = path.join(base, "工作区"); outside = path.join(base, "下载");
  await mkdir(path.join(root, "素材"), { recursive: true }); await mkdir(outside);
  await writeFile(path.join(root, "素材", "图1.png"), "png"); await writeFile(path.join(outside, "图2.jpg"), "jpg");
  await tool("document_create").execute(toolArguments(tool("document_create"), { name: "讲义", blocks: [{ type: "paragraph", text: "正文" }] }), host("assistant"));
  decoded.length = 0;
});
afterEach(async () => { await rm(base, { recursive: true, force: true }); });

describe("pictures from image files", () => {
  it("takes a workspace image on both surfaces, and a file elsewhere only for external agents", async () => {
    expect((await insert("assistant", "素材/图1.png")).value).toMatchObject({ insertedIds: [expect.any(String)] });
    await expect(insert("assistant", path.join(outside, "图2.jpg"))).rejects.toThrow("图片文件须在工作区中");
    await expect(insert("assistant", "../下载/图2.jpg")).rejects.toThrow("图片文件须在工作区中");
    await expect(insert("mcp", "../下载/图2.jpg")).rejects.toThrow("绝对路径");
    expect((await insert("mcp", path.join(outside, "图2.jpg"))).value).toMatchObject({ insertedIds: [expect.any(String)] });
    expect(decoded).toEqual(["data:image/png", "data:image/jpeg"]);
    const outline = await tool("document_outline").execute(toolArguments(tool("document_outline"), { path: "讲义.chalklee" }), host("assistant"));
    expect(JSON.stringify(outline.value).match(/"type":"image"/g)).toHaveLength(2);
  });

  it("go into a new document with its first content", async () => {
    const blocks = [{ type: "question", stem: ["如图，求面积。", { type: "image", path: "素材/图1.png" }] }];
    const created = await tool("document_create").execute(toolArguments(tool("document_create"), { name: "测验", blocks }), host("assistant"));
    expect(created.value).toMatchObject({ created: "测验.chalklee" });
    const outline = await tool("document_questions").execute(toolArguments(tool("document_questions"), { path: "测验.chalklee", includeContent: true }), host("mcp"));
    expect(JSON.stringify(outline.value)).toContain('"type":"image"');
    await expect(tool("document_create").execute(toolArguments(tool("document_create"), { name: "缺图", blocks: [{ type: "image", path: "素材/没有.png" }] }), host("assistant"))).rejects.toThrow("找不到图片文件");
  });

  it("does not read the app's own files", async () => {
    await mkdir(path.join(root, ".chalklee"));
    await writeFile(path.join(root, ".chalklee", "图.png"), "png");
    await expect(insert("assistant", ".chalklee/图.png")).rejects.toThrow("不能读取应用内部文件");
    await expect(insert("mcp", path.join(root, ".chalklee", "图.png"))).rejects.toThrow("不能读取应用内部文件");
    await expect(insert("assistant", "素材/没有.png")).rejects.toThrow("找不到图片文件");
  });
});

describe("sizes read from pages", () => {
  const line = (text: string, y: number, size = 10.5) => ({ text, x: 72, right: 200, y, size, font: "SimSun", bold: false, upright: true, color: "#000000" });
  const measure = (...runs: ReturnType<typeof line>[]) => measurePage({ width: 595, height: 842, runs, shapes: [] });
  const book = measure(line("向量的概念", 80, 20), line("有大小又有方向的量", 120), line("长度为零的向量", 140), line("长度相等且方向相同", 160));
  const measuring = () => {
    const png = "data:image/png;base64,AA==", renderSource = vi.fn(async (_pdf: Uint8Array, _pages: number[], _signal?: AbortSignal, measured?: boolean) => ({ count: 1, images: [{ page: 1, dataUrl: png, text: "向量", ...(measured ? { measure: book } : {}) }] }));
    const renderPreview = vi.fn(async () => ({ pageCount: 1, images: [{ page: 1, dataUrl: png, measure: measure(line("向量的概念", 80, 18), line("有大小又有方向的量", 126), line("长度为零的向量", 146)) }] }));
    const documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn(), renderSource, renderPreview });
    const preview = async (args: object) => (await tool("document_preview").execute(toolArguments(tool("document_preview"), args), { ...host("assistant"), documents } as ToolHost)).value as any;
    return { renderSource, renderPreview, preview };
  };
  beforeEach(() => writeFile(path.join(root, "讲义原稿.pdf"), "%PDF-test"));

  it("come with an original's page when asked for", async () => {
    const { preview, renderSource } = measuring();
    expect((await preview({ path: "讲义原稿.pdf", pages: [1], measure: true })).pages[0].measured).toMatchObject({ size: "595×842", styles: [expect.stringContaining("20 磅 宋体"), expect.stringContaining("行距 20")] });
    expect(renderSource).toHaveBeenCalledWith(expect.anything(), [1], undefined, true);
    expect((await preview({ path: "讲义原稿.pdf", pages: [1] })).pages[0].measured).toBeUndefined();
  });

  it("tell what differs from a PDF page beside it, and nothing of a picture", async () => {
    const { preview } = measuring();
    const { measured } = await preview({ path: "讲义.chalklee", pages: [1], compareWith: [{ path: "讲义原稿.pdf", page: 1 }] });
    expect(measured).toEqual([{ page: 1, sameText: "3/4", differences: ["字号 18，参考 20：“向量的概念”", "与上一行的距离比参考大 6：“向量的概念”→“有大小又有方向的量”", "参考里这几处文字在这一页没对上：“长度相等且方向相同”"] }]);
    expect((await preview({ path: "讲义.chalklee", pages: [1], compareWith: [{ path: "素材/图1.png" }] })).measured).toEqual([{ page: 1, note: expect.stringContaining("量不出尺寸") }]);
  });
});
