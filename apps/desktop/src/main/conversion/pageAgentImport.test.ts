import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ImportUnit, PreparedImport } from "../../shared/conversion/types";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";

const picture: any = { getSize: () => ({ width: 840, height: 1190 }), resize: () => picture, crop: () => picture, toDataURL: () => "data:image/png;base64,iVBORw0KGgo=", toBitmap: () => Buffer.alloc(840 * 1190 * 4, 255) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: () => picture } }));
vi.mock("./previewHost", () => ({ ImportPreviewHost: class { close() {} } }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
vi.mock("./pageAgent", async original => ({ ...await original<typeof import("./pageAgent")>(), runPageAgent: vi.fn() }));
const { runImportAgent } = await import("./model");
const { runPageAgent } = await import("./pageAgent");
const { illustratedScan, importIllustratedPages } = await import("./pageAgentImport");

const page = (index: number, text = ""): ImportUnit => ({ id: `page_${index}`, label: `第 ${index} 页`, page: index, text, blocks: [],
  images: [{ id: `page_${index}`, dataUrl: "data:image/png;base64,page", widthPt: 420, heightPt: 595 }] });
const paper = (units: ImportUnit[]): PreparedImport => ({ sourcePath: "workbook.pdf", sourceHash: "abc", page: createEmptyChalkLeeDocument("test").appearance.page, units, warnings: [] });
const credentials = { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" };

describe("which originals are laid out page by page", () => {
  let cache = "";
  beforeEach(async () => { cache = await mkdtemp(path.join(tmpdir(), "page-route-")); vi.mocked(runImportAgent).mockReset(); });
  afterEach(() => rm(cache, { recursive: true, force: true }));

  it("never asks about pages with a text layer", async () => {
    const units = [1, 2, 3].map(index => page(index, "1. 计算下面各题，并写出简便运算的过程和结果。\n".repeat(5)));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(false);
    expect(runImportAgent).not.toHaveBeenCalled();
  });

  it("asks about a scan that carries only a tracking code in its text layer", async () => {
    vi.mocked(runImportAgent).mockResolvedValue('{"layout":"exam","reason":"文字公式为主"}');
    const units = [1, 2].map(index => page(index, "{#{QQABZw4kggQoQBAAAgRCAQWQCkAQkAEACKgGgEAAMAAAyQNABAA=}#}"));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(false);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });

  it("asks about a scan whose text layer is the hidden one a scanner adds", async () => {
    vi.mocked(runImportAgent).mockResolvedValue('{"layout":"illustrated","reason":"插图和方框作答很多"}');
    const units = [1, 2].map(index => ({ ...page(index, "1. 计算下面各题，并写出简便运算的过程和结果。\n".repeat(5)), scanned: true }));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
  });

  it("asks once about a scan, from at most three sample pages, and keeps the answer", async () => {
    vi.mocked(runImportAgent).mockResolvedValue('{"layout":"illustrated","reason":"插图和方框作答很多"}');
    const units = Array.from({ length: 8 }, (_, index) => page(index + 1));
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
    expect(vi.mocked(runImportAgent).mock.calls[0][2]).toHaveLength(3);
    expect(await illustratedScan(paper(units), credentials, cache, new AbortController().signal, [])).toBe(true);
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });

  it("keeps the usual conversion for a paper of text and formulas, or when the model cannot say", async () => {
    vi.mocked(runImportAgent).mockResolvedValueOnce('{"layout":"exam","reason":"文字公式为主"}');
    expect(await illustratedScan(paper([page(1), page(2)]), credentials, cache, new AbortController().signal, [])).toBe(false);
    const other = await mkdtemp(path.join(tmpdir(), "page-route-"));
    vi.mocked(runImportAgent).mockRejectedValueOnce(new Error("timeout"));
    expect(await illustratedScan(paper([page(1)]), credentials, other, new AbortController().signal, [])).toBe(false);
    await rm(other, { recursive: true, force: true });
  });
});

describe("an illustrated scan converted page by page", () => {
  let cache = "";
  beforeEach(async () => { cache = await mkdtemp(path.join(tmpdir(), "page-agent-")); vi.mocked(runPageAgent).mockReset(); });
  afterEach(() => rm(cache, { recursive: true, force: true }));
  const run = (units: ImportUnit[], save = vi.fn(async () => ({ saved: true }) as any)) => importIllustratedPages({
    session: {} as any, input: paper(units), template: { ...createEmptyChalkLeeDocument("小学报"), provenance: { method: "import", sources: [{ id: "original", type: "pdf", fileName: "workbook.pdf" }], anchors: [] } },
    credentials, cacheDirectory: cache, signal: new AbortController().signal, progress: () => {}, calls: [], save }).then(result => ({ result, save }));

  it("keeps a page the model could not finish as its image, joins a question across pages and offers the page again", async () => {
    vi.mocked(runPageAgent).mockImplementation(async ({ unit }) => {
      if (unit.id === "page_1") return { finished: true, turns: 3, figures: [], blocks: [{ heading: "一、算一算。", level: 2 }, { group: { number: "1", material: ["看图填一填。"], questions: [{ number: "(1)", stem: ["[□]+[□]=[□]"] }] } }] };
      if (unit.id === "page_2") return { finished: true, turns: 2, figures: [], blocks: [{ continued: { questions: [{ number: "(2)", stem: ["[□]−[□]=[□]"] }] } }, { question: { number: "2", stem: ["7+2 [○] 9−1"] } }] };
      if (unit.id === "page_3") throw new Error("连不上模型服务");
      return { finished: true, turns: 2, figures: [], blocks: [{ question: { number: "3", stem: ["数一数。"] } }] };
    });
    const { save } = await run([1, 2, 3, 4].map(index => page(index)));
    const [, document, , notices, record] = save.mock.calls[0] as any[];
    const content = document.content.content;
    expect(content.map((block: any) => block.type)).toEqual(["heading", "questionGroup", "question", "heading", "paragraph", "image", "question"]);
    expect(content[1].content[1].content.map((sub: any) => sub.attrs.number.label)).toEqual(["(1)", "(2)"]);
    expect(record.followUp.pages).toEqual([3]);
    expect(record.units.map((unit: any) => unit.status)).toEqual(["converted", "converted", "source-preserved", "converted"]);
    expect(notices.map((notice: any) => notice.message)).toContainEqual(expect.stringContaining("第 3 页没有整理完"));
    // Continuing the conversion does only the page left as its image.
    vi.mocked(runPageAgent).mockClear();
    vi.mocked(runPageAgent).mockResolvedValue({ finished: true, turns: 1, figures: [], blocks: [{ question: { number: "2.5", stem: ["补上的一页"] } }] });
    await run([1, 2, 3, 4].map(index => page(index)));
    expect(vi.mocked(runPageAgent).mock.calls.map(([options]) => options.unit.id)).toEqual(["page_3"]);
  });

  it("leaves the original to the usual conversion when the model cannot lay out its first page", async () => {
    vi.mocked(runPageAgent).mockResolvedValue({ finished: false, turns: 12, figures: [], blocks: [] });
    const { result, save } = await run([1, 2, 3].map(index => page(index)));
    expect(result).toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    expect(runPageAgent).toHaveBeenCalledTimes(1);
  });
});
