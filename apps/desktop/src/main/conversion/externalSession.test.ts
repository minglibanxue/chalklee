import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { importAppearance, importText } from "../../shared/conversion/importDocument";
import { createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import type { DocumentOutputOptions } from "../../shared/document/output";
import type { ImportResult, PreparedImport } from "../../shared/conversion/types";
import { readImportHistory, saveImportDocument } from "./documentImport";
import { makeDocument } from "./replyBlocks";
import * as organization from "./organizedDocument";
import { conversionStorageDirectory } from "./cacheStorage";
import { preserveImportPage } from "./draft";
import { builtInProgress } from "../../shared/conversion/tasks";
import { scanWorkspace } from "../workspace/files";
import { writeWorkspaceTagTree } from "../questionBank/questionIndex";

const image = { getSize: () => ({ width: 1000, height: 1000 }), toBitmap: () => new Uint8Array(4000000).fill(255), crop: () => image, toDataURL: () => "data:image/png;base64,aW1hZ2U=", toPNG: () => Buffer.from("image") };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => image, createFromBuffer: () => image, createFromBitmap: () => image } }));
vi.mock("../settings/ai", () => ({ getAiCredentials: vi.fn(() => { throw new Error("External conversion must not load internal AI credentials"); }), conversionRequirements: vi.fn(async () => "") }));
vi.mock("./model", () => ({ IMPORT_PROMPT_VERSION: "test", runImportAgent: vi.fn(() => { throw new Error("External conversion must not run internal AI"); }) }));
// `long`: a paper of 40 pages, too much to print whole. An image tells which page of which print it is.
const drawn = vi.hoisted(() => ({ count: 0, prints: [] as number[][], long: false, issues: [] as string[] }));
vi.mock("./previewHost", () => ({ ImportPreviewHost: class {
  async check(_bytes: Uint8Array, _signal: AbortSignal, view: DocumentOutputOptions = {}) {
    drawn.count++;
    const student = view.answers === false && view.analysis === false && view.notes === false && view.answerSpace;
    return { pageCount: student ? 32 : drawn.long ? 40 : 2, audit: { issues: [...drawn.issues] } }; }
  async print(_bytes: Uint8Array, _signal: AbortSignal, pages: number[], view: DocumentOutputOptions = {}) {
    drawn.prints.push(pages);
    return drawn.long ? { pdf: Buffer.from(`${view.version ? view.version + " " : ""}print of ${pages}`), count: pages.length, pages } : { pdf: Buffer.from("%PDF-test"), count: 2 };
  }
  async pages(pdf: Buffer, pages: number[]) { return { count: 2, images: pages.map(page => ({ page, dataUrl: drawn.long ? `${pdf}: ${page}` : "data:image/png;base64,aW1hZ2U=" })) }; }
  close() {}
} }));
import { ExternalImportService, renderChalkLeePreview } from "./externalSession";
import { loadExternalSession, storeExternalSession } from "./externalSessionStore";
import type { ExternalConversionEvent } from "./taskQueue";
import { getAiCredentials } from "../settings/ai";
import { runImportAgent } from "./model";

let root: string, starts: string, service: ExternalImportService, input: PreparedImport;
// No OCR unless a test gives one: a scan's starting document never reaches a real service.
const options = (scanReading: any = { ocr: async () => undefined }) => ({ workspace: async () => root, worker: { prepare: vi.fn(async () => input) }, editorUrl: (file?: string) => `http://localhost/?file=${file ?? ""}`, changed: vi.fn(), startRoot: starts, scanReading });
beforeEach(async () => {
  vi.clearAllMocks(); Object.assign(drawn, { prints: [], long: false, issues: [] }); root = await mkdtemp(path.join(tmpdir(), "chalklee-external-")); starts = await mkdtemp(path.join(tmpdir(), "chalklee-starts-"));
  const bytes = Buffer.from("%PDF-test"), sourcePath = path.join(root, "paper.pdf"); await writeFile(sourcePath, bytes);
  input = { sourcePath, sourceHash: createHash("sha256").update(bytes).digest("hex"), page: importAppearance().page, warnings: [], units: [{ id: "page_1", label: "第1页", page: 1, blocks: [], text: "原文", images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 600, heightPt: 800 }] }] };
  service = new ExternalImportService(options());
});
afterEach(async () => { await service.close(); await rm(root, { recursive: true, force: true }); await rm(starts, { recursive: true, force: true }); });

async function writeOwnArchive(directory: string, name: string, stems: string[]) {
  const own = makeDocument("自己整理", input, "paper.pdf");
  own.content.content = stems.map((stem, index) => ({ type: "question", attrs: { id: `q${index + 1}`, kind: "choice", number: { mode: "fixed", label: String(index + 1) } },
    content: [{ type: "questionStem", attrs: { id: `q${index + 1}_stem` }, content: [{ type: "paragraph", attrs: { id: `q${index + 1}_p` }, content: [{ type: "text", text: stem }] }] }] })) as any;
  const file = path.join(directory, name);
  await writeFile(file, await createChalkLeeArchive(own, []));
  return file;
}

describe("external-agent conversion sessions", () => {
  it("transfers a remote original and returns a locally edited archive to the host's conversion session", async () => {
    const { remoteTool, forwardTool } = await import("../agent/remoteTools");
    const app = { ui: vi.fn() } as unknown as import("../agent/tools/toolKit").AppToolHost;
    const folders: string[] = [];
    const call = (name: string, args: Record<string, unknown>) => forwardTool(
      request => remoteTool(service, root, app, request), name, args, "Codex", folder => folders.push(folder));
    try {
      const { value } = await call("conversion_open", { path: "paper.pdf" });
      const opened = value as { source: string; sessionId: string; start?: { document: string } };
      expect(opened.source).not.toBe(input.sourcePath);
      expect(await readFile(opened.source, "utf8")).toBe("%PDF-test");
      if (opened.start) expect(await readFile(opened.start.document, "utf8")).toContain("content");
      const document = await writeOwnArchive(folders[0], "paper.chalklee", ["原文"]);
      const args = { sessionId: opened.sessionId, document };
      expect((await call("conversion_deliver", { ...args, preview: true })).value).toMatchObject({ pageCount: 2 });
      const result = (await call("conversion_deliver", { ...args, tags: { questions: {} } })).value as ImportResult;
      expect(path.dirname(result.file.path)).toBe(await realpath(root));
      expect(await readFile(input.sourcePath, "utf8")).toBe("%PDF-test");
      expect(JSON.stringify((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).toContain("原文");
      expect(getAiCredentials).not.toHaveBeenCalled();
    } finally { for (const folder of folders) await rm(folder, { recursive: true, force: true }); }
  });
  it("draws a document once to look at its pages a few at a time, and draws it again once it changes", async () => {
    const shutdown = new AbortController().signal, before = drawn.count;
    const document = Buffer.from(`document ${Math.random()}`), changed = Buffer.from(`changed ${Math.random()}`);
    expect((await renderChalkLeePreview(document, [1], shutdown)).images.map(image => image.page)).toEqual([1]);
    expect((await renderChalkLeePreview(document, [2], shutdown)).images.map(image => image.page)).toEqual([2]);
    expect(drawn.count - before).toBe(1);
    expect(drawn.prints).toHaveLength(1);
    await renderChalkLeePreview(changed, [1], shutdown);
    expect(drawn.count - before).toBe(2);
  });
  it("keeps layout counts and partial prints separate for both versions of the same archive", async () => {
    drawn.long = true;
    const signal = new AbortController().signal, bytes = Buffer.from("one paper, two versions");
    const look = async (version: "student" | "teacher", page: number) => {
      const { pageCount, images } = await renderChalkLeePreview(bytes, [page], signal, undefined, false, version);
      return [pageCount, images[0].dataUrl];
    };
    expect(await look("teacher", 1)).toEqual([40, "teacher print of 1: 1"]);
    expect(await look("student", 1)).toEqual([32, "student print of 1: 1"]);
    expect(await look("student", 31)).toEqual([32, "student print of 31: 1"]);
    await expect(look("student", 33)).rejects.toThrow("文档共 32 页");
    expect(await look("teacher", 1)).toEqual([40, "teacher print of 1: 1"]);
    expect(drawn.prints).toEqual([[1], [1], [31]]);
  });
  it("prints only the pages looked at of a long document, under their own numbers", async () => {
    drawn.long = true;
    const shutdown = new AbortController().signal, document = Buffer.from(`long ${Math.random()}`);
    const look = async (pages?: number[]) => { const { pageCount, images } = await renderChalkLeePreview(document, pages, shutdown); return { pageCount, images: images.map(image => [image.page, image.dataUrl]) }; };
    expect(await look()).toEqual({ pageCount: 40, images: [[1, "print of 1,2,3: 1"], [2, "print of 1,2,3: 2"], [3, "print of 1,2,3: 3"]] });
    expect(await look([21, 20])).toEqual({ pageCount: 40, images: [[21, "print of 21,20: 1"], [20, "print of 21,20: 2"]] });
    expect((await look([3])).images).toEqual([[3, "print of 1,2,3: 3"]]);
    expect(drawn.prints).toEqual([[1, 2, 3], [21, 20]]);
    await expect(look([41])).rejects.toThrow("文档共 40 页");
  });
  it("delivers a long document by what shows of it, without printing it", async () => {
    drawn.long = true;
    const { sessionId } = await service.openDocument(input.sourcePath), outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      const file = await writeOwnArchive(outside, "paper.chalklee", ["原文"]);
      drawn.issues = ["缺少公式：x"];
      await expect(service.finishOwn(sessionId, "Codex", { document: file }, false, { questions: {} })).rejects.toThrow("排版检查未通过：\n缺少公式：x");
      drawn.issues = [];
      const changed = await writeOwnArchive(outside, "changed.chalklee", ["原文。"]);
      const result: any = await service.finishOwn(sessionId, "Codex", { document: changed }, false, { questions: {} });
      expect(result.record.conversion.agent.previewPages).toBe(40);
      expect(drawn.prints).toEqual([]);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("delivers a whole document the agent made with its own tools as the conversion of the original", async () => {
    const opened = await service.openDocument(input.sourcePath);
    expect(opened).toMatchObject({ source: input.sourcePath, sourceKind: "pdf", pageCount: 1 });
    const { sessionId } = opened;
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      const own = makeDocument("自己整理", input, "别处/paper.pdf");
      own.provenance!.sources[0].sha256 = "0".repeat(64);
      own.provenance!.anchors = [{ nodeId: "q1_p", sourceId: "original", locator: { kind: "pdf", page: 1, box: [80, 120, 600, 40] } }];
      own.content.content = [
        { type: "question", attrs: { id: "q1", kind: "solution", number: { mode: "fixed", label: "1" }, tags: ["底稿里未选的标签"] }, content: [{ type: "questionStem", attrs: { id: "q1_stem" }, content: [
          { type: "paragraph", attrs: { id: "q1_p" }, content: [{ type: "text", text: "火柴摆成的算式 " }, { type: "mathInline", attrs: { latex: "5+7=12" } }] },
          { type: "graphic", attrs: { id: "q1_g", svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 20"><line x1="0" y1="10" x2="40" y2="10" stroke="black"/></svg>', widthPercent: 40 } }
        ] }] }
      ] as any;
      const file = path.join(outside, "paper.chalklee");
      await writeFile(file, await createChalkLeeArchive(own, []));
      await writeFile(path.join(outside, "broken.chalklee"), "not a zip");
      await expect(service.finishOwn(sessionId, "Codex", { document: path.join(outside, "broken.chalklee") })).rejects.toThrow("读取文档失败");
      await expect(service.finishOwn(sessionId, "Codex", { document: file, checks: [{ nodeId: "q9", reason: "看不清" }] })).rejects.toThrow("q9");
      // Before delivering, the agent sees its document as ChalkLee renders and prints it.
      await expect(service.previewOwn(sessionId, path.join(outside, "broken.chalklee"))).rejects.toThrow("读取文档失败");
      expect(await service.previewOwn(sessionId, file, [2])).toMatchObject({ pageCount: 2, pages: [2], audit: { issues: [] }, images: [{ page: 2 }] });
      const checks = [{ nodeId: "q1_g", question: "1", reason: "原稿火柴有一根看不清，按 12 根画的" }];
      // Tags come from the teacher's tree, chosen by the document's own question IDs before it is saved.
      await writeWorkspaceTagTree(root, { groups: [{ id: "topic", name: "专题", children: ["火柴棒算式"] }], tags: [] });
      const asked: any = await service.finishOwn(sessionId, "Codex", { document: file, checks });
      expect(asked.tagging.tagTree).toEqual([{ 专题: ["火柴棒算式"] }]);
      expect(asked).toMatchObject({ delivered: false });
      expect(asked.tagging.questions.map((question: { id: string }) => question.id)).toEqual(["q1"]);
      const result: any = await service.finishOwn(sessionId, "Codex", { document: file, checks }, false, { tags: { q1: ["火柴棒算式"] } });
      expect(result).toMatchObject({ next: expect.stringContaining("转换完成") });
      const archive = await readChalkLeeArchive(await readFile(result.file.path));
      expect(path.dirname(result.file.path)).toBe(await realpath(root));
      expect(archive.document.provenance?.sources[0]).toMatchObject({ id: "original", type: "pdf", sha256: input.sourceHash });
      expect(archive.document.provenance?.anchors).toEqual([expect.objectContaining({ nodeId: "q1_p", locator: expect.objectContaining({ page: 1, box: [80, 120, 600, 40] }) })]);
      expect(JSON.stringify(archive.document.content)).toContain('"type":"graphic"');
      expect((archive.document.content.content[0] as any).attrs.tags).toEqual(["火柴棒算式"]);
      expect(result.record).toMatchObject({ model: "external:Codex", conversion: { status: "converted", followUp: { questions: ["1"], items: [{ nodeId: "q1_g", question: "1", reason: checks[0].reason }] } } });
      // Whoever edits the document next reads the place on its question (toCheck).
      expect(result.record.warnings).toEqual([expect.objectContaining({ message: checks[0].reason, nodeId: "q1_g", questionIds: ["q1"] })]);
      // The same document again is the same delivery.
      expect((await service.finishOwn(sessionId, "Codex", { document: file }) as any).file.path).toBe(result.file.path);
      // A changed document delivered later updates the same document in place.
      (own.content.content[0] as any).content[0].content[0].content[0].text = "火柴棒摆成的算式 ";
      await writeFile(file, await createChalkLeeArchive(own, []));
      const updated: any = await service.finishOwn(sessionId, "Codex", { document: file });
      expect(updated.file.path).toBe(result.file.path); expect(updated.proofread).toBeDefined();
      expect(importText((await readChalkLeeArchive(await readFile(result.file.path))).document.content)).toContain("火柴棒摆成");
      expect(getAiCredentials).not.toHaveBeenCalled(); expect(runImportAgent).not.toHaveBeenCalled();
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("uses the standard solution headings once and keeps the working and its formatting", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    const file = path.join(starts, "solutions.chalklee");
    const own = makeDocument("练习", input, "paper.pdf");
    own.appearance.answerStyles[own.appearance.defaults.answerStyleRef].label = "【答案】";
    own.appearance.analysisStyles.detail = { label: "【解答】", text: { color: "#374151" } };
    own.content.content = [{ type: "question", attrs: { id: "q1", kind: "free-response", number: { mode: "fixed", label: "1" } }, content: [
      { type: "questionStem", attrs: { id: "s" }, content: [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "原文" }] }] },
      { type: "questionAnswer", attrs: { id: "a" }, content: [{ type: "paragraph", attrs: { id: "ap" }, content: [{ type: "text", text: "【参考答案】7" }] }] },
      { type: "questionAnalysis", attrs: { id: "d", styleRef: "detail" }, content: [{ type: "paragraph", attrs: { id: "dp" }, content: [
        { type: "text", text: "【解", marks: [{ type: "bold" }] }, { type: "text", text: "答】解：见【答案】。", marks: [{ type: "italic" }] }
      ] }] }
    ] }];
    await writeFile(file, await createChalkLeeArchive(own));
    const result = await service.finishOwn(sessionId, "Codex", { document: file }, false, { questions: {} }) as ImportResult;
    const { document } = await readChalkLeeArchive(await readFile(result.file.path));
    expect(document.appearance.answerStyles[document.appearance.defaults.answerStyleRef].label).toBe("答案");
    expect(document.appearance.analysisStyles.detail).toEqual({ label: "解析", text: { color: "#374151" } });
    expect(document.content.content[0]).toMatchObject({ content: [
      { type: "questionStem" }, { type: "questionAnswer", content: [{ content: [{ text: "7" }] }] },
      { type: "questionAnalysis", attrs: { styleRef: "detail" }, content: [{ content: [{ text: "解：见【答案】。", marks: [{ type: "italic" }] }] }] }
    ] });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.analysisStyles.detail.label).toBe("【解答】");
  });

  it("rejects an unresolved picture in the submission but keeps the original if only the repair breaks it", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    const file = path.join(starts, "paper.chalklee");
    const own = makeDocument("试卷", input, "paper.pdf");
    own.content.content = [{ type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "原文" }] },
      { type: "image", attrs: { id: "i", assetId: "fig", widthPt: 100, heightPt: 80 } }];
    await writeFile(file, await createChalkLeeArchive(own));
    await expect(service.previewOwn(sessionId, file)).rejects.toThrow("未在 manifest 中找到素材 fig");

    const data = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10, 1);
    await writeFile(file, await createChalkLeeArchive(own, [{ id: "fig", path: "assets/fig.png", mediaType: "image/png", data }]));
    const repair = vi.spyOn(organization, "settleDeliveredDocument").mockImplementationOnce(copy => {
      copy.content.content.splice(0, 1);
      const image = copy.content.content[0];
      if (image.type === "image") image.attrs.assetId = "missing";
      return { notices: [], copies: [] };
    });
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result: any = await service.finishOwn(sessionId, "Codex", { document: file }, false, { tags: {} });
      const saved = await readChalkLeeArchive(await readFile(result.file.path));
      expect(importText(saved.document.content)).toContain("原文");
      expect(saved.document.content.content[1]).toMatchObject({ type: "image", attrs: { assetId: "fig" } });
      expect(saved.assets.fig).toEqual(data);
      expect(warning).toHaveBeenCalledWith("[conversion:external-settle]", expect.stringContaining("missing"));
    } finally {
      repair.mockRestore();
      warning.mockRestore();
    }
  });

  it("rechecks revised pictures, missing assets and edited text after previewing the same folder", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    const folder = path.join(starts, "paper"), file = path.join(folder, "document.json");
    const picture = path.join(folder, "assets", "cut", "fig.png");
    await mkdir(path.dirname(picture), { recursive: true });
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]);
    await writeFile(picture, png);
    const write = (text: string) => writeFile(file, JSON.stringify({ content: [
      { type: "paragraph", content: [{ type: "text", text }] },
      { type: "image", attrs: { assetId: "fig", widthPt: 100, heightPt: 80 } }
    ] }));
    await write("原文");
    const preview = () => service.previewOwn(sessionId, folder);
    await preview();
    const first = drawn.count;
    await preview();
    expect(drawn.count).toBe(first);
    png[png.length - 1] = 2;
    await writeFile(picture, png);
    await preview();
    expect(drawn.count).toBe(first + 1);
    await rm(picture);
    await expect(preview()).rejects.toThrow("图片不在 assets");
    await writeFile(picture, png);
    await write("改文");
    await preview();
    expect(drawn.count).toBe(first + 2);
    const delivered: any = await service.finishOwn(sessionId, "Codex", { document: folder }, false, { tags: {} });
    const saved = await readChalkLeeArchive(await readFile(delivered.file.path));
    expect(importText(saved.document.content)).toContain("改文");
    expect(Buffer.from(saved.assets.fig)).toEqual(png);
  });

  it("keeps the scans in a delivered document as JPEG, whatever their files are called, and in its proofread", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    const own = (text: string) => {
      const document = makeDocument("自己整理", input, "paper.pdf");
      document.content.content = [{ type: "question", attrs: { id: "q1", kind: "choice", number: { mode: "fixed", label: "1" } }, content: [{ type: "questionStem", attrs: { id: "q1_stem" }, content: [
        { type: "paragraph", attrs: { id: "q1_p" }, content: [{ type: "text", text }] }, { type: "image", attrs: { id: "q1_img", assetId: "fig_1", widthPt: 100, heightPt: 80 } }] }] }] as any;
      return document;
    };
    const png = new Uint8Array(1000);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const deliver = async (text: string, tags?: { tags: {} }): Promise<any> => {
      const file = path.join(starts, "自己整理.chalklee");
      await writeFile(file, await createChalkLeeArchive(own(text), [{ id: "fig_1", path: "assets/fig_1.jpg", mediaType: "image/jpeg", data: png }]));
      return service.finishOwn(sessionId, "Codex", { document: file }, false, tags);
    };
    const scan = Uint8Array.from({ length: 4000 }, (_, index) => index % 4 === 3 ? 255 : (index >> 2) % 200), blank = image.toBitmap;
    Object.assign(image, { isEmpty: () => false, toBitmap: () => scan, toJPEG: () => Buffer.alloc(200, 7) });
    try {
      const kept = [expect.objectContaining({ id: "fig_1", path: "assets/fig_1.jpg", mediaType: "image/jpeg", byteLength: 200 })];
      const saved = async (delivered: any) => await readChalkLeeArchive(await readFile(delivered.file.path));
      expect((await saved(await deliver("原文", { tags: {} }))).manifest.assets).toEqual(kept);
      const proofread = await saved(await deliver("原文，改过"));
      expect(JSON.stringify(proofread.document.content)).toContain("原文，改过");
      expect(proofread.manifest.assets).toEqual(kept);
    } finally { Object.assign(image, { isEmpty: undefined, toBitmap: blank, toJPEG: undefined }); }
  });

  it("sends a document the agent made back once with what of the original's text it lacks, goes on with its draft, and converts into the original's document", async () => {
    const sentences = ["1．小明从家出发沿一条笔直的公路向东走了三千米到达学校", "2．把一张长方形纸片沿虚线折叠，使两条边互相重合"];
    input.units[0].pdfText = { candidate: true, reason: "", blocks: [], omittedMargins: [], lines: sentences.map((text, index) => ({ ref: `l${index}`, text, box: [80, 200 + index * 100, 800, 30] as [number, number, number, number] })) };
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      const { sessionId } = await service.openDocument(input.sourcePath);
      const half = await writeOwnArchive(outside, "half.chalklee", ["小明从家出发沿一条笔直的公路向东走了三千米到达学校"]);
      // Shown while making it, asked about when delivering it.
      const preview: any = await service.previewOwn(sessionId, half);
      expect(preview.problems).toEqual([expect.objectContaining({ id: expect.stringMatching(/^chk_[0-9a-f]{8}$/), page: 1, issue: expect.stringContaining("把一张长方形纸片") })]);
      // Unfinished, it is saved as a draft beside the original; delivered whole later, it goes into that same document.
      const draft: any = await service.finishOwn(sessionId, "Codex", { document: half }, true);
      expect(draft.record.conversion.status).toBe("draft");
      expect(draft.delivered).not.toBe(true);
      // The draft's own file delivered whole is a delivery like any other: sent back once with what it lacks.
      expect(await service.finishOwn(sessionId, "Codex", { document: half }, false, { tags: {} })).toMatchObject({ delivered: false, problems: [{ id: preview.problems[0].id }] });
      const whole: any = await service.finishOwn(sessionId, "Codex", { document: await writeOwnArchive(outside, "whole.chalklee", ["小明从家出发沿一条笔直的公路向东走了三千米到达学校", "把一张长方形纸片沿虚线折叠，使两条边互相重合"]) }, false, { tags: {} });
      expect(whole.file.path).toBe(draft.file.path);
      expect(whole.record.conversion.status).toBe("converted");
      expect(whole.delivered).toBe(true);
      expect(importText((await readChalkLeeArchive(await readFile(whole.file.path))).document.content)).toContain("长方形纸片");
      // Converting the original again, in a new session, goes into the document it already has. A line it keeps out is
      // kept with the agent's reason, and the teacher is pointed to it.
      const again = await service.openDocument(input.sourcePath);
      expect(again).toMatchObject({ convertsInto: path.basename(whole.file.path) });
      expect(await service.finishOwn(again.sessionId, "Claude Code", { document: half }, false, { tags: {} })).toMatchObject({ delivered: false, next: expect.stringContaining("只退回这一次") });
      const kept: any = await service.finishOwn(again.sessionId, "Claude Code", { document: half }, false, { tags: {} }, [{ id: preview.problems[0].id, reason: "核对原稿，这一行印在图里，不是题目文字" }]);
      expect(kept.file.path).toBe(whole.file.path);
      expect(kept.record.conversion.followUp.items).toEqual([expect.objectContaining({ page: 1, reason: expect.stringContaining("Claude Code 的说明：核对原稿，这一行印在图里") })]);
      // Sent back once, what the agent leaves as it was is delivered and pointed out to the teacher.
      const left = await service.openDocument(input.sourcePath);
      expect(await service.finishOwn(left.sessionId, "Claude Code", { document: half }, false, { tags: {} })).toMatchObject({ delivered: false });
      const delivered: any = await service.finishOwn(left.sessionId, "Claude Code", { document: half }, false, { tags: {} });
      expect(delivered.record.conversion.followUp.items).toEqual([expect.objectContaining({ page: 1, reason: expect.stringContaining("有 1 行文字没有收进文档：“2．把一张长方形纸片") })]);
      expect((await readdir(root, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith(".chalklee")).map(entry => entry.name)).toEqual([path.basename(whole.file.path)]);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("puts a delivered document right as ChalkLee's own conversion is put right: a solved copy joins the paper and a number printed in a stem is the question's", async () => {
    const sentences = ["1．小明从家出发沿一条笔直的公路向东走了三千米到达学校", "2．把一张长方形纸片沿虚线折叠，使两条边互相重合"];
    input.units[0].pdfText = { candidate: true, reason: "", blocks: [], omittedMargins: [], lines: sentences.map((text, index) => ({ ref: `l${index}`, text, box: [80, 200 + index * 100, 800, 30] as [number, number, number, number] })) };
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
      const question = (id: string, number: object, stem: string, answer?: string) => ({ type: "question", attrs: { id, kind: "choice", number }, content: [
        { type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] },
        ...answer ? [{ type: "questionAnswer", attrs: { id: `${id}_answer` }, content: [paragraph(`${id}_ap`, answer)] }] : []] });
      const title = (id: string) => ({ type: "heading", attrs: { id, level: 1 }, content: [{ type: "text", text: "期中测试" }] });
      const own = makeDocument("自己整理", input, "paper.pdf");
      // The paper, its first number written again in its stem and its second only there, then its solved copy under its title again.
      own.content.content = [title("h1"), question("q1", { mode: "fixed", label: "1" }, sentences[0]), question("q2", { mode: "auto" }, sentences[1]),
        title("h2"), question("c1", { mode: "fixed", label: "1" }, sentences[0].slice(2), "三千米"), question("c2", { mode: "fixed", label: "2" }, sentences[1].slice(2), "两条边重合")] as any;
      const file = path.join(outside, "own.chalklee");
      await writeFile(file, await createChalkLeeArchive(own, []));
      const { sessionId } = await service.openDocument(input.sourcePath);
      const preview: any = await service.previewOwn(sessionId, file);
      expect(preview.problems).toBeUndefined();
      expect(preview.settledNote).toContain("程序修补");
      // The same document is laid out once, though looked at again.
      const laidOut = drawn.count;
      await service.previewOwn(sessionId, file);
      expect(drawn.count).toBe(laidOut);
      const delivered: any = await service.finishOwn(sessionId, "Codex", { document: file }, false, { tags: {} });
      const blocks = (await readChalkLeeArchive(await readFile(delivered.file.path))).document.content.content as any[];
      expect(blocks.map(block => block.type)).toEqual(["heading", "question", "question"]);
      expect(blocks.slice(1).map(block => [block.attrs.number, importText(block.content[0]), importText(block.content.find((region: any) => region.type === "questionAnswer"))]))
        .toEqual([[{ mode: "fixed", label: "1" }, sentences[0].slice(2), "三千米"], [{ mode: "fixed", label: "2" }, sentences[1].slice(2), "两条边重合"]]);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("gives the document converting by rules makes as a folder to go on from, and takes that folder back as the delivery", async () => {
    const sourcePath = path.join(root, "期中.docx");
    await writeFile(sourcePath, "word bytes");
    const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] }) as any;
    input = { ...input, sourcePath, sourceHash: createHash("sha256").update("word bytes").digest("hex"), units: [{ id: "part_1", label: "第 1 部分", nativeReferences: true, images: [], blocks: [
      paragraph("s1", "一、选择题"), paragraph("s2", "1．下列各数中，最小的数是（　　）"), paragraph("s3", "A．-2　　B．0　　C．1　　D．3"),
      paragraph("s4", "2．一个三角形的两个内角分别是 40° 和 60°，第三个内角是多少度？")] }] };
    const opened: any = await service.openDocument("期中.docx");
    expect(opened.start).toMatchObject({ folder: expect.stringContaining(starts), questions: 2 });
    expect(opened.start.document).toBe(path.join(opened.start.folder, "document.json"));
    const written = await readFile(opened.start.document, "utf8");
    expect(written).toContain('"type": "question"');
    expect(written.split("\n").some((line: string) => line.includes("最小的数是"))).toBe(true);
    // Taking a node out leaves no anchor pointing at it.
    const edited = JSON.parse(written);
    edited.provenance = { ...edited.provenance, anchors: [{ nodeId: "p404", sourceId: "original", locator: { kind: "docx" } }, ...edited.provenance?.anchors ?? []] };
    await writeFile(opened.start.document, JSON.stringify(edited));
    // Delivered as it is, it passes every check of a delivery: nothing of the original is missing from it.
    expect((await service.previewOwn(opened.sessionId, opened.start.folder) as any).missing).toBeUndefined();
    expect(await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder })).toMatchObject({ delivered: false, tagging: expect.anything() });
    const delivered: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder }, false, { tags: {} });
    const archive = await readChalkLeeArchive(await readFile(delivered.file.path));
    expect(archive.document.content.content.filter(node => node.type === "question")).toHaveLength(2);
    expect(archive.document.provenance?.sources[0]).toMatchObject({ type: "docx", sha256: input.sourceHash });
    // A scan has no words to read, so there is no such document: the agent is told why and what to do.
    input = { ...input, sourcePath: path.join(root, "paper.pdf"), sourceHash: createHash("sha256").update("%PDF-test").digest("hex"),
      units: [{ id: "page_1", label: "第1页", page: 1, blocks: [], text: "", images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 600, heightPt: 800 }] }] };
    const scan: any = await service.openDocument("paper.pdf");
    expect(scan.start).toBeUndefined();
    expect(scan.startNote).toContain("扫描件");
  });

  it("takes a plan written over the rules' reading, as ChalkLee AI's model writes one, and organizes it with the same checks", async () => {
    const sourcePath = path.join(root, "期中.docx");
    await writeFile(sourcePath, "word bytes");
    const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] }) as any;
    input = { ...input, sourcePath, sourceHash: createHash("sha256").update("word bytes").digest("hex"), units: [{ id: "part_1", label: "第 1 部分", nativeReferences: true, images: [], blocks: [
      paragraph("s1", "一、选择题"), paragraph("s2", "1．下列各数中，最小的数是（　　）"), paragraph("s3", "A．-2　　B．0　　C．1　　D．3"),
      paragraph("s4", "2．一个三角形的两个内角分别是 4O° 和 60°，第三个内角是多少度？")] }] };
    const opened: any = await service.openDocument("期中.docx");
    expect(opened.start).toMatchObject({ plan: path.join(opened.start.folder, "plan.json"), source: path.join(opened.start.folder, "source.txt") });
    // The listing is the one ChalkLee AI's model reads, the rules' items named in it; the plan cites them.
    const source = await readFile(opened.start.source, "utf8");
    expect(source).toContain("[s2 第1题 R2题干] 1．下列各数中");
    const plan = JSON.parse(await readFile(opened.start.plan, "utf8"));
    expect(plan.corrections).toEqual([]);
    expect(plan.fragments.map((fragment: any) => fragment.blocks)).toContainEqual([{ rules: "R2" }]);
    // Delivered as it is, it is the rules' document.
    expect(await service.previewOwn(opened.sessionId, opened.start.plan)).toMatchObject({ pageCount: 2 });
    expect((await service.previewOwn(opened.sessionId, opened.start.plan) as any).problems).toBeUndefined();
    // A fragment the checks refuse is sent back once, said the way it is put right in the plan; its paragraphs are organized by the rules meanwhile.
    const written = { corrections: [{ ref: "s4", text: "2．一个三角形的两个内角分别是 $40^{\\circ}$ 和 60°，第三个内角是多少度？" }],
      fragments: [...plan.fragments.filter((fragment: any) => JSON.stringify(fragment.blocks) !== JSON.stringify([{ rules: "R3" }])),
        { key: "q2", blocks: [{ type: "question", number: "2", kind: "solution", stem: [{ ref: "s4", stripPrefix: "2．" }, { ref: "s404" }] }] }] };
    const planFile = opened.start.plan as string;
    await writeFile(planFile, JSON.stringify(written));
    const sent: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: planFile });
    expect(sent).toMatchObject({ delivered: false, problems: [{ id: expect.stringMatching(/^chk_/), issue: expect.stringContaining("片段 q2 没有收下") }] });
    expect(sent.next).toContain("plan.json");
    written.fragments[written.fragments.length - 1].blocks[0].stem.pop();
    await writeFile(planFile, JSON.stringify(written));
    // The questions a plan makes have generated IDs: they are called something shorter, a row to each.
    const asked: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: planFile });
    expect(asked).toMatchObject({ delivered: false, tagging: { questions: [{ id: "q1" }, { id: "q2" }] } });
    expect(asked.next).toContain('questions:{"题目id":["题型","medium","标签名"]}');
    const delivered: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: planFile }, false, { questions: { q1: ["", "easy"], q2: ["", "medium"] } });
    expect(delivered).toMatchObject({ delivered: true, record: { conversion: { tags: { questions: 0 } } } });
    const blocks = (await readChalkLeeArchive(await readFile(delivered.file.path))).document.content.content as any[];
    const questions = blocks.filter(block => block.type === "question");
    expect(questions.map(question => question.attrs.number.label)).toEqual(["1", "2"]);
    expect(questions.map(question => question.attrs.difficulty)).toEqual(["easy", "medium"]);
    // The words corrected read as corrected, the formula a formula.
    expect(JSON.stringify(questions[1])).toContain('"latex":"40^{\\\\circ}"');
    expect(importText(questions[1].content[0])).toContain("和 60°，第三个内角是多少度？");
    expect(importText(questions[1].content[0])).not.toContain("2．");
    // Delivered again, the plan is that delivery.
    expect(await service.finishOwn(opened.sessionId, "WorkBuddy", { document: planFile })).toMatchObject({ delivered: true, file: { path: delivered.file.path } });
  });

  it("points out once a question converting by rules was not sure of, delivered as written, and writes the starting document where asked", async () => {
    const sourcePath = path.join(root, "期中.docx");
    await writeFile(sourcePath, "word bytes");
    const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] }) as any;
    input = { ...input, sourcePath, sourceHash: createHash("sha256").update("word bytes").digest("hex"), units: [{ id: "part_1", label: "第 1 部分", nativeReferences: true, images: [], blocks: [
      paragraph("s1", "一、选择题"), paragraph("s2", "1．下列各数中，最小的数是（　　）"), paragraph("s3", "A．-2　　B．0　　C．1　　D．3"),
      paragraph("s4", "3．一个三角形的两个内角分别是 40° 和 60°，第三个内角是多少度？")] }] };
    await expect(service.openDocument("期中.docx", "WorkBuddy", path.join(root, "没有这个文件夹"))).rejects.toThrow("startIn");
    // Asked for in the workspace, the starting document is a hidden folder the file tree does not show.
    const opened: any = await service.openDocument("期中.docx", "WorkBuddy", root);
    expect(path.dirname(opened.start.folder)).toBe(await realpath(root));
    expect(path.basename(opened.start.folder)).toMatch(/^\.底稿-期中-[0-9a-f]{8}$/);
    // Left as a paragraph, the line is its own place to look at again: after the stem and the four options on the line above.
    expect(opened.start.unsure).toEqual([expect.objectContaining({ question: "3", nodeId: "p6", ref: "s4", fragment: "t1", reason: expect.stringContaining("没有认出来") })]);
    expect(await readFile(opened.start.plan, "utf8")).toContain('{"key":"t1","blocks":[{"refs":"s4"}]}');
    const reminded: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder });
    expect(reminded).toMatchObject({ delivered: false, unsure: [{ id: expect.stringMatching(/^chk_/), nodeId: "p6", question: "3" }] });
    // Once only: the next delivery goes on, and the question left unchecked is pointed out to the teacher.
    expect(await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder })).toMatchObject({ delivered: false, tagging: expect.anything() });
    const delivered: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder }, false, { tags: {} });
    expect(delivered.record.conversion.followUp.items).toEqual([expect.objectContaining({ nodeId: "p6", reason: expect.stringContaining("没把握") })]);
    // Delivered whole, the starting document written in the workspace is gone; delivered again, it is that delivery.
    await expect(readdir(opened.start.folder)).rejects.toThrow();
    expect(await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder })).toMatchObject({ delivered: true, file: { path: delivered.file.path } });
    await expect(service.previewOwn(opened.sessionId, path.join(root, "没有这个文件夹"))).rejects.toThrow("找不到");
    // A question changed, or kept with a reason, is not asked about.
    const changed: any = await service.openDocument("期中.docx");
    expect(changed.start.folder).toContain(starts);
    const text = await readFile(changed.start.document, "utf8");
    await writeFile(changed.start.document, text.replace("第三个内角是多少度？", "第三个内角是多少度？（核对过）"));
    expect(await service.finishOwn(changed.sessionId, "WorkBuddy", { document: changed.start.folder })).toMatchObject({ delivered: false, tagging: expect.anything() });
    const kept: any = await service.openDocument("期中.docx");
    const id = (await service.finishOwn(kept.sessionId, "WorkBuddy", { document: kept.start.folder }) as any).unsure[0].id;
    expect(await service.finishOwn(kept.sessionId, "WorkBuddy", { document: kept.start.folder }, false, undefined, [{ id, reason: "对照原稿，原稿确实没有第 2 题" }])).toMatchObject({ tagging: expect.anything() });
  });

  it("goes on from what ChalkLee AI converted before its balance ran out, and delivers back into that document with the teacher's edits", async () => {
    const pageImage = (page: number) => ({ id: `page_${page}`, dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 600, heightPt: 800 });
    input = { ...input, units: [1, 2].map(page => ({ id: `page_${page}`, label: `第${page}页`, page, blocks: [], text: "", images: [pageImage(page)] })) };
    // ChalkLee AI converted page 1; its balance ran out before page 2, which stays as its image.
    const made = makeDocument("paper", input, "paper.pdf");
    const kept = preserveImportPage(input.units[1], pageImage(2));
    made.content.content = [
      { type: "question", attrs: { id: "q_ai_1", number: { mode: "fixed", label: "1" } }, content: [{ type: "questionStem", attrs: { id: "q_ai_1_stem" }, content: [
        { type: "paragraph", attrs: { id: "q_ai_1_p" }, content: [{ type: "text", text: "计算 3+4 的结果" }] }] }] },
      ...kept.blocks
    ] as any;
    const saved = await saveImportDocument({ root, input, title: "paper", sourceName: "paper.pdf", credentials: { model: "deepseek-flash", baseUrl: "https://api.deepseek.com", apiKey: "" } },
      made, [kept.asset], [], { strategy: "autonomous-v1", status: "converted", structureModel: "deepseek-flash", calls: [], cachedUnits: 0,
        followUp: { service: "模型余额或额度不足", questions: [], pages: [2], items: [{ page: 2, reason: "这一页还没整理好，保留了原稿图像" }] },
        units: [{ id: "page_1", label: "第1页", page: 1, status: "converted" }, { id: "page_2", label: "第2页", page: 2, status: "source-preserved", reason: "402 Insufficient Balance" }] },
      new AbortController().signal, () => {});
    expect(builtInProgress(saved.record)).toEqual({ pages: [2], service: "模型余额或额度不足" });
    // The teacher corrects question 1 before handing the rest on.
    const teacher = await readChalkLeeArchive(await readFile(saved.file.path));
    (teacher.document.content.content[0] as any).content[0].content[0].content[0].text = "计算 3+4 的结果（老师改过）";
    await writeFile(saved.file.path, await createChalkLeeArchive(teacher.document, teacher.manifest.assets.map(asset => ({ ...asset, data: teacher.assets[asset.id] }))));

    const opened: any = await service.openDocument("paper.pdf", "WorkBuddy");
    expect(opened).toMatchObject({ convertsInto: path.basename(saved.file.path), start: { questions: 1, imagePages: [2], note: expect.stringContaining("ChalkLee AI 转了一部分") } });
    const start = JSON.parse(await readFile(opened.start.document, "utf8"));
    expect(JSON.stringify(start.content)).toContain("老师改过");
    expect(await readdir(path.join(opened.start.folder, "assets", "pages"))).toEqual([expect.stringContaining("page_2_unconverted_source")]);
    // Delivered with page 2 still its image, it is sent back once with that page to write out.
    expect(await service.previewOwn(opened.sessionId, opened.start.folder)).toMatchObject({ problems: [{ page: 2, issue: expect.stringContaining("第2页还是底稿里整页保留的图片") }] });
    // The agent writes page 2 in place of its image, and leaves the rest as it is.
    const keptIds = new Set(start.content.content.filter((node: any) => JSON.stringify(node).includes("第 2 页") || JSON.stringify(node).includes("本页还没转好")).map((node: any) => node.attrs.id));
    expect(keptIds.size).toBe(3);
    start.content.content = [...start.content.content.filter((node: any) => !keptIds.has(node.attrs.id)),
      { type: "question", attrs: { id: "q_new", number: { mode: "fixed", label: "2" } }, content: [{ type: "questionStem", attrs: { id: "q_new_stem" }, content: [
        { type: "paragraph", attrs: { id: "q_new_p" }, content: [{ type: "text", text: "比较 5 和 8 的大小" }] }] }] }];
    await writeFile(opened.start.document, JSON.stringify(start));
    const delivered: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: opened.start.folder }, false, { tags: {} });
    // Back into the same document: the teacher's edit, ChalkLee AI's question and the agent's new one; no page image left.
    expect(delivered.file.path).toBe(saved.file.path);
    const text = importText((await readChalkLeeArchive(await readFile(saved.file.path))).document.content);
    expect(text).toContain("计算 3+4 的结果（老师改过）");
    expect(text).toContain("比较 5 和 8 的大小");
    expect(text).not.toContain("第 2 页原稿");
    expect((await readdir(root, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith(".chalklee")).map(entry => entry.name)).toEqual([path.basename(saved.file.path)]);
    expect(getAiCredentials).not.toHaveBeenCalled(); expect(runImportAgent).not.toHaveBeenCalled();
  });

  it("cuts a picture named by its place in a PDF original, and says where none can be cut", async () => {
    const opened: any = await service.openDocument(input.sourcePath);
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      await writeFile(path.join(outside, "document.json"), JSON.stringify({ content: [
        { type: "paragraph", content: [{ type: "text", text: "原文" }] },
        { type: "image", page: 1, crop: [100, 100, 300, 200], alt: "题图" }] }));
      const preview: any = await service.previewOwn(opened.sessionId, outside);
      expect(preview.cuts).toEqual([expect.objectContaining({ page: 1, crop: [100, 100, 300, 200], box: [100, 100, 300, 200], fitted: false })]);
      const delivered: any = await service.finishOwn(opened.sessionId, "Codex", { document: outside });
      const archive = await readChalkLeeArchive(await readFile(delivered.file.path));
      // Sized as printed: 300 of the page's 1000 across a page 600pt wide.
      expect(archive.document.content.content.find(node => node.type === "image")?.attrs).toMatchObject({ widthPt: 180, heightPt: 120, alt: "题图" });
      await writeFile(path.join(outside, "document.json"), JSON.stringify({ content: [{ type: "image", page: 2, crop: [100, 100, 300, 200] }] }));
      const other: any = await service.openDocument(input.sourcePath);
      await expect(service.previewOwn(other.sessionId, outside)).rejects.toThrow("没有第 2 页");
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("asks once about a page the starting document keeps as its picture, still not written out", async () => {
    const reading = { unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", tables: [], imageCandidates: [], layouts: [
      { id: "l1", type: "text", box: [100, 100, 800, 30], text: "1．下列各数中，最小的数是（　　）" }, { id: "l2", type: "text", box: [100, 140, 800, 30], text: "A．-2　　B．0　　C．1　　D．3" }] };
    // Page 1 is read; page 2 cannot be, and is kept as its picture.
    const recognize = vi.fn(async (_png: string, file: string) => { if (file.startsWith("page_2")) throw new Error("识别失败"); return reading; });
    input = { ...input, units: [1, 2].map(page => ({ id: `page_${page}`, label: `第${page}页`, page, blocks: [], text: "", images: [{ id: `page_${page}`, dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 600, heightPt: 800 }] })) };
    await service.close();
    service = new ExternalImportService(options({ ocr: async () => ({ provider: "paddleocr-vl" }), recognizer: { recognize },
      render: async (_pdf: Uint8Array, pages: number[]) => ({ count: 2, images: pages.map(page => ({ page, dataUrl: "data:image/png;base64,aW1hZ2U=" })) }) }));
    const opened: any = await service.openDocument(input.sourcePath);
    expect(opened.start).toMatchObject({ ocrPages: [1], imagePages: [2] });
    expect(opened.start.note).toContain("第 2 页文字识别失败");
    expect(opened.start.note).not.toContain("没来得及识别");
    const problem = { page: 2, issue: expect.stringContaining("第2页还是底稿里整页保留的图片") };
    expect(await service.previewOwn(opened.sessionId, opened.start.folder)).toMatchObject({ problems: [problem] });
    expect(await service.finishOwn(opened.sessionId, "Codex", { document: opened.start.folder }, false, { tags: {} })).toMatchObject({ delivered: false, problems: [problem] });
    // Delivered again as it was, the page is pointed out to the teacher.
    const delivered: any = await service.finishOwn(opened.sessionId, "Codex", { document: opened.start.folder }, false, { tags: {} });
    expect(delivered.record.conversion.followUp.items).toEqual(expect.arrayContaining([expect.objectContaining({ page: 2, reason: "第2页还是整页图片，没有转成文字" })]));
  });

  it("distinguishes a failed OCR service from running out of time without exposing response details", async () => {
    await service.close();
    service = new ExternalImportService(options({ ocr: async () => ({ provider: "paddleocr-vl" }),
      recognizer: { recognize: async () => { throw new Error("HTTP 500 private details"); } },
      render: async () => ({ count: 1, images: [{ page: 1, dataUrl: "data:image/png;base64,aW1hZ2U=" }] }) }));
    const result: any = await service.openDocument(input.sourcePath);
    expect(result.start).toBeUndefined();
    expect(result.startNote).toContain("第 1 页文字识别失败");
    expect(result.startNote).not.toMatch(/没来得及识别|private details/);
  });

  it("reads a scan's pages with the OCR chosen for external AI into its starting document, as far as there is time for", async () => {
    const reading = { unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", tables: [], imageCandidates: [], layouts: [
      { id: "l1", type: "paragraph_title", box: [100, 50, 400, 30], text: "一、选择题" },
      { id: "l2", type: "text", box: [100, 100, 800, 30], text: "1．下列各数中，最小的数是（　　）" },
      { id: "l3", type: "text", box: [100, 140, 800, 30], text: "A．-2　　B．0　　C．1　　D．3" }] };
    const recognize = vi.fn(async () => reading);
    const scanReading = (ms?: number) => ({ ocr: async () => ({ provider: "paddleocr-vl" }), recognizer: { recognize }, ms,
      render: async (_pdf: Uint8Array, pages: number[]) => ({ count: 1, images: pages.map(page => ({ page, dataUrl: "data:image/png;base64,aW1hZ2U=" })) }) });
    await service.close();
    service = new ExternalImportService(options(scanReading()));
    const opened: any = await service.openDocument(input.sourcePath);
    expect(opened.start).toMatchObject({ questions: 1, ocrPages: [1] });
    expect(opened.start.imagePages).toBeUndefined();
    expect(await readFile(opened.start.document, "utf8")).toContain("最小的数是");
    // Read once: the page is kept, and opening again does not ask the service for it.
    await service.openDocument(input.sourcePath);
    expect(recognize).toHaveBeenCalledTimes(1);
    // The conversion's record names the service and the pages it read.
    const delivered: any = await service.finishOwn(opened.sessionId, "Codex", { document: opened.start.folder }, false, { tags: {} });
    expect(delivered.record.conversion.ocrPages).toEqual([{ service: "paddleocr-vl", pages: [1] }]);
    // With no time to read a page not read before there is no starting document, and the agent is told why.
    await service.close();
    service = new ExternalImportService(options(scanReading(0)));
    const other = Buffer.from("%PDF-other");
    await writeFile(input.sourcePath, other);
    input = { ...input, sourceHash: createHash("sha256").update(other).digest("hex") };
    const late: any = await service.openDocument(input.sourcePath);
    expect(late.start).toBeUndefined();
    expect(late.startNote).toContain("没来得及识别");
  });

  it("makes whole the drawings OCR's boxes cut through on a scan before its starting document is written", async () => {
    // Two lines of words and a drawing under them, its box without the drawing's top.
    const pixels = new Uint8Array(4000000).fill(255);
    const print = (x: number, y: number, width: number, height: number) => { for (let row = y; row < y + height; row++) for (let column = x; column < x + width; column++) {
      if (row < y + 3 || row >= y + height - 3 || column < x + 3 || column >= x + width - 3) pixels.fill(0, (row * 1000 + column) * 4, (row * 1000 + column) * 4 + 3);
    } };
    for (let at = 0; at < 25; at++) for (const y of [100, 130]) print(64 + at * 16, y, 12, 14);
    print(200, 200, 300, 200);
    const drawnPage = vi.spyOn(image, "toBitmap").mockImplementation(() => pixels);
    try {
      const reading = { unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]", tables: [], imageCandidates: [], layouts: [
        { id: "l1", type: "text", box: [60, 98, 420, 48], text: "1．如图，把长方形纸片沿虚线折叠，使两条边互相重合，求折痕的长" }, { id: "l2", type: "image", box: [195, 260, 310, 145] }] };
      input.units[0] = { ...input.units[0], text: "", scanned: true };
      await service.close();
      service = new ExternalImportService(options({ ocr: async () => ({ provider: "paddleocr-vl" }), recognizer: { recognize: async () => reading },
        render: async (_pdf: Uint8Array, pages: number[]) => ({ count: 1, images: pages.map(page => ({ page, dataUrl: "data:image/png;base64,aW1hZ2U=" })) }) }));
      const opened: any = await service.openDocument(input.sourcePath);
      expect(opened.start).toMatchObject({ ocrPages: [1], plan: expect.any(String) });
      // The plan is organized from the same places.
      const [[, transcript]] = JSON.parse(await readFile(path.join(await conversionStorageDirectory(root, "external-imports", opened.sessionId), "scans.json"), "utf8"));
      const [x, y, width, height] = transcript.figures[0].crop;
      expect(y).toBeLessThanOrEqual(200); expect(y).toBeGreaterThan(146);
      expect(x).toBeLessThanOrEqual(200); expect(x + width).toBeGreaterThanOrEqual(500); expect(y + height).toBeGreaterThanOrEqual(400);
    } finally { drawnPage.mockRestore(); }
  });

  it.each(["doc", "DOCX", "md", "markdown"])("opens %s originals, preserves the source without overwriting collisions, and links only usable results", async extension => {
    const kind = extension.toLowerCase() === "doc" ? "doc" : extension.toLowerCase() === "docx" ? "docx" : "markdown";
    const sourcePath = path.join(root, `原稿.${extension}`);
    await writeFile(sourcePath, "original bytes");
    input = { ...input, sourcePath, sourceHash: createHash("sha256").update("original bytes").digest("hex"), units: [{ id: "part_1", label: "第 1 部分", nativeReferences: true, images: [], blocks: [] }] };
    const opened = await service.openDocument(`原稿.${extension}`);
    expect(opened).toMatchObject({ sourceKind: kind, unitCount: 1 });
    expect(opened).not.toHaveProperty("pageCount");
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      await writeFile(path.join(root, "原稿.chalklee"), "existing work");
      const delivered: any = await service.finishOwn(opened.sessionId, "WorkBuddy", { document: await writeOwnArchive(outside, "out.chalklee", ["计算 $x^2$"]) }, false, { tags: {} });
      expect(await readFile(path.join(root, "原稿.chalklee"), "utf8")).toBe("existing work");
      const archive = await readChalkLeeArchive(await readFile(delivered.file.path));
      expect(archive.document.provenance?.sources[0]).toMatchObject({ type: kind, sha256: input.sourceHash });
      const history = await readImportHistory(root, delivered.file.path);
      expect(await readFile(history!.source!.path, "utf8")).toBe("original bytes");
      expect((await scanWorkspace(root)).root.children.find(node => node.name === `原稿.${extension}`)).toMatchObject({ convertedTo: [delivered.file.path] });
      await rm(delivered.file.path);
      expect((await scanWorkspace(root)).root.children.find(node => node.name === `原稿.${extension}`)).not.toHaveProperty("convertedTo");
    } finally { await rm(outside, { recursive: true, force: true }); }
  });

  it("confines workspace operations and imports copies without overwriting source or collisions", async () => {
    await expect(service.workspaceService.createFolder("../", "outside")).rejects.toThrow("工作区");
    await expect(service.workspaceService.createFolder(".chalklee", "hidden")).rejects.toThrow();
    const folder = await service.workspaceService.createFolder(".", "试验"); expect(folder.name).toBe("试验");
    const first = await service.workspaceService.importDocument(input.sourcePath, "试验"), second = await service.workspaceService.importDocument(input.sourcePath, "试验");
    expect(second.path).not.toBe(first.path); expect(await readFile(input.sourcePath, "utf8")).toBe("%PDF-test");
  });

  it("reports session steps to the desktop task list and closes sessions the user stops", async () => {
    const track = vi.fn(async (_event: ExternalConversionEvent) => {});
    const tracked = new ExternalImportService({ ...options(), track });
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    try {
      const file = await writeOwnArchive(outside, "out.chalklee", ["计算 $1+1$"]);
      const { sessionId } = await tracked.openDocument("paper.pdf", "WorkBuddy");
      expect(track.mock.calls[0][0]).toMatchObject({ kind: "open", sessionId, agent: "WorkBuddy", own: true, workspaceRoot: await realpath(root), source: { name: "paper.pdf" }, sourceHash: input.sourceHash });
      await tracked.previewOwn(sessionId, file);
      await vi.waitFor(() => expect(track.mock.calls.filter(([event]) => event.kind === "call-start" && event.sessionId === sessionId).length).toBeGreaterThanOrEqual(2));
      await tracked.stopSession(await realpath(root), sessionId);
      await expect(tracked.previewOwn(sessionId, file)).rejects.toThrow("用户已在 ChalkLee 中停止");
      await expect(tracked.finishOwn(sessionId, "WorkBuddy", { document: file }, true)).rejects.toThrow("停止");
      expect(await tracked.listSessions()).toMatchObject([{ sessionId, stopped: true }]);
      const reopened = new ExternalImportService(options());
      await expect(reopened.previewOwn(sessionId, file)).rejects.toThrow("停止"); await reopened.close();
      track.mockRejectedValueOnce(new Error("ChalkLee AI 正在转换这份文档"));
      await expect(tracked.openDocument("paper.pdf")).rejects.toThrow("ChalkLee AI 正在转换");
      const second = await tracked.openDocument("paper.pdf");
      const result: any = await tracked.finishOwn(second.sessionId, "WorkBuddy", { document: file }, true);
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith({ kind: "finished", sessionId: second.sessionId, result: expect.objectContaining({ file: result.file }) }));
      expect(track.mock.calls.find(([event]) => event.kind === "open" && event.sessionId === second.sessionId)?.[0]).toMatchObject({ agent: "外部 Agent", own: true });
    } finally { await rm(outside, { recursive: true, force: true }); await tracked.close(); }
  });

  it("continues a legacy session without rewriting its prepared pages for each review", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    await service.close();
    const directory = await conversionStorageDirectory(root, "external-imports", sessionId);
    const file = path.join(directory, "session.json"), pages = path.join(directory, "units.jsonl");
    const workspace = await realpath(root);
    const original = await loadExternalSession(workspace, sessionId);
    original.input.units[0].text = "试卷\n" + "题目".repeat(200000);
    original.input.units.push({ ...original.input.units[0], id: "page_2", page: 2, text: "第二页" });
    await writeFile(file, JSON.stringify({ ...original, version: 1 }));
    await rm(pages);
    const resumed = await loadExternalSession(workspace, sessionId);
    expect(resumed).toEqual(original);
    await storeExternalSession(resumed);
    const first = await stat(pages);
    const loaded = await loadExternalSession(workspace, sessionId);
    expect(loaded.input.units).toEqual(original.input.units);
    loaded.sentBack = true;
    await storeExternalSession(loaded);
    expect((await stat(pages)).ino).toBe(first.ino);
    expect((await loadExternalSession(workspace, sessionId)).sentBack).toBe(true);
    service = new ExternalImportService(options());
    expect(await service.listSessions()).toMatchObject([{ sessionId, source: input.sourcePath }]);
    const document = await writeOwnArchive(starts, "reviewed.chalklee", ["原文"]);
    const saved: any = await service.finishOwn(sessionId, "Codex", { document }, false, { tags: {} });
    expect(saved.delivered).toBe(true);
    await service.close();
    service = new ExternalImportService(options());
    const retry: any = await service.finishOwn(sessionId, "Codex", { document }, false, { tags: {} });
    expect(retry.file).toEqual(saved.file);
  });

  it("refuses to deliver from a changed or incomplete page file after reopening", async () => {
    const { sessionId } = await service.openDocument(input.sourcePath);
    await service.close();
    const pages = path.join(await conversionStorageDirectory(root, "external-imports", sessionId), "units.jsonl");
    const document = await writeOwnArchive(starts, "other.chalklee", ["原文"]);
    service = new ExternalImportService(options());
    const deliver = () => service.finishOwn(sessionId, "Codex", { document }, false, { tags: {} });
    const original = await readFile(pages, "utf8");
    await writeFile(pages, original.replace("原文", "改文"));
    await expect(deliver()).rejects.toThrow("与保存时不一致");
    await writeFile(pages, "");
    await expect(deliver()).rejects.toThrow("不完整");
    expect((await readdir(root)).filter(name => name.endsWith(".chalklee") && name !== ".chalklee")).toEqual([]);
    expect(await readFile(input.sourcePath, "utf8")).toBe("%PDF-test");
  });

  it("retains prepared source data after cancellation and can resume through a new connection", async () => {
    const track = vi.fn(async (_event: ExternalConversionEvent) => {});
    let finish!: (value: PreparedImport) => void;
    const preparation = new Promise<PreparedImport>(resolve => { finish = resolve; });
    const tracked = new ExternalImportService({ ...options(), track, worker: { prepare: async () => preparation } });
    const outside = await mkdtemp(path.join(tmpdir(), "chalklee-own-"));
    const before = await readFile(path.join(root, "paper.pdf"));
    const controller = new AbortController();
    try {
      const file = await writeOwnArchive(outside, "out.chalklee", ["计算 $1+1$"]);
      const opening = tracked.withClient({ connectionId: "c1", signal: controller.signal }, () => tracked.openDocument("paper.pdf", "豆包工作"));
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith(expect.objectContaining({ kind: "call-start", connectionId: "c1" })));
      controller.abort();
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith(expect.objectContaining({ kind: "cancelled" })));
      finish(input);
      const { sessionId } = await opening;
      expect(await readFile(path.join(root, "paper.pdf"))).toEqual(before);
      await tracked.withClient({ connectionId: "c2" }, () => tracked.previewOwn(sessionId, file));
      expect(track).toHaveBeenCalledWith({ kind: "call-start", sessionId, connectionId: "c2" });
      expect(track).toHaveBeenLastCalledWith({ kind: "call-end", sessionId });
    } finally { finish(input); await rm(outside, { recursive: true, force: true }); await tracked.close(); }
  });

  it("opens an original for a caller that stopped waiting but will come back for it, and not for one that is gone", async () => {
    const client = { connectionId: "12345678-1234-4234-8234-123456789abc", agent: "Codex", signal: AbortSignal.abort() }, open = () => service.openDocument(input.sourcePath, "Codex");
    await expect(service.withClient(client, open)).rejects.toThrow();
    await expect(service.withClient({ ...client, keeps: true }, open)).resolves.toMatchObject({ sessionId: expect.any(String) });
  });
  it("reports a failed preparation so the task does not stay converting", async () => {
    const track = vi.fn(async (_event: ExternalConversionEvent) => {});
    const failing = new ExternalImportService({ ...options(), worker: { prepare: vi.fn(async () => { throw new Error("原稿损坏"); }) }, track });
    try {
      await expect(failing.openDocument("paper.pdf")).rejects.toThrow("原稿损坏");
      const { sessionId } = track.mock.calls[0][0];
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith({ kind: "failed", sessionId, error: "原稿损坏" }));
      await expect(failing.stopSession(await realpath(root), sessionId)).resolves.toBeUndefined();
    } finally { await failing.close(); }
  });

  it("stops a session while its original is still being prepared, without waiting for the preparation", async () => {
    const track = vi.fn(async (_event: ExternalConversionEvent) => {});
    let preparing!: () => void;
    const started = new Promise<void>(resolve => { preparing = resolve; });
    const prepare = vi.fn((_task: unknown, signal: AbortSignal) => { preparing(); return new Promise<PreparedImport>((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })); });
    const slow = new ExternalImportService({ ...options(), worker: { prepare }, track });
    try {
      const opening = expect(slow.openDocument("paper.pdf")).rejects.toThrow("已在 ChalkLee 中停止");
      await started;
      await slow.stopSession(await realpath(root), track.mock.calls[0][0].sessionId);
      await opening;
      expect(track.mock.calls.map(([event]) => event.kind)).not.toContain("failed");
    } finally { await slow.close(); }
  });
});
