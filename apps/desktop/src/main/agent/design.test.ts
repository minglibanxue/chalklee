import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileChalkLeeDesign, compileChalkLeeDesignStyles, createChalkLeeArchive, readChalkLeeArchive } from "@chalklee/format";
import { AgentWorkspaceService } from "./workspace";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { AgentEditorBridge } from "./editorBridge";
import { agentDocumentRevision } from "../../shared/agent/editing";
import { CHALKLEE_RUNNING_PRESETS } from "../../shared/document/paperPresets";
import { parseHTML } from "linkedom";
import postcss from "postcss";

let root: string, file: string;
beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-design-"))); file = path.join(root, "设计.chalklee");
  const document = createEmptyChalkLeeDocument("设计");
  document.content.content = [{ type: "paragraph", attrs: { id: "body" }, content: [{ type: "text", text: "保留正文" }] }];
  await writeFile(file, await createChalkLeeArchive(document));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });
const service = (options: Partial<ConstructorParameters<typeof AgentWorkspaceService>[0]> = {}) => new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "url", changed: vi.fn(), ...options });

describe("document-owned CSS design", () => {
  it("parses rules, intersects all target selectors with one paper, and retains print rules and pseudo elements", () => {
    const css = ':root { --design-ink: #123; color: var(--design-ink) !important; } h1, body p, p + aside { border-color: red; } @media print { h1::first-letter { color: red; } }';
    const compiled = compileChalkLeeDesign(css, "doc-one");
    expect(compiled).toContain('#chalklee-print-root [data-chalklee-design="doc-one"] {');
    expect(compiled).toContain(':is([data-chalklee-design="doc-one"] .chalklee-editor-content, [data-chalklee-design="doc-one"] .chalklee-editor-content *):is( body p)');
    expect(compiled).toContain("@media print"); expect(compiled).toContain("::first-letter");
    expect(compileChalkLeeDesign(css, "doc-two")).not.toContain("doc-one");
  });
  it("keeps scoped paint rules and treats styles that can change measurements as layout rules", () => {
    const paint = ':root { color: #145; } p:empty { background-color: white; border-inline-start-color: blue; } @media print { p::first-letter { color: black; } }';
    expect(compileChalkLeeDesignStyles(paint, "doc-one")).toEqual({
      css: compileChalkLeeDesign(paint, "doc-one"),
      affectsLayout: false,
      measurementCss: "",
      needsContext: true
    });
    for (const css of [
      "p { color: red; line-height: 2; }",
      "p { border: 2px solid red; }",
      ":root { --design-size: 14pt; }",
      "p::before { content: '注'; }",
      "@media print { p { padding-left: 2pt; } }"
    ]) {
      expect(compileChalkLeeDesignStyles(css, "doc-one").affectsLayout).toBe(true);
    }
  });
  it("retains question-local typography and edges in the measurement sheet without reapplying root font rules", () => {
    const css = `:root { --design-gap: 8px; font-size: 112%; }
:root, p { line-height: 1.5; }
[data-chalklee-question] { padding: var(--design-gap); border: 1px solid red; }
.chalklee-question-object > [data-chalklee-region=stem] p { margin-bottom: .2em; }`;
    const result = compileChalkLeeDesignStyles(css, "doc-one");
    expect(result.css).toBe(compileChalkLeeDesign(css, "doc-one"));
    expect(result.affectsLayout).toBe(true);
    expect(result.measurementCss).toContain("line-height: 1.5");
    expect(result.measurementCss).toContain("padding: var(--design-gap)");
    expect(result.measurementCss).toContain("margin-bottom: .2em");
    expect(result.measurementCss).not.toContain("font-size: 112%");
    expect(result.measurementCss).not.toContain("--design-gap: 8px");
  });
  it("keeps a full layout when rules depend on surrounding elements, editing state or explicit sizing", () => {
    for (const css of [
      ".chalklee-question-object + .chalklee-question-object { padding-top: 1em; }",
      ".chalklee-question-object.is-editing p { font-size: 2em; }",
      "p:has(strong) { line-height: 2; }",
      "body p { font-size: 2em; }",
      ".chalklee-editor-content { padding: 1em; }",
      "p { min-width: 80%; }",
      "p { margin-left: anchor-size(--reference width); }"
    ]) {
      expect(compileChalkLeeDesignStyles(css, "doc-one").measurementCss).toBeNull();
    }
  });
  it("never matches another paper, application chrome, or editing controls through broad/ancestor/sibling selectors", () => {
    const { document } = parseHTML('<html><body><button id="app">工具栏</button><article data-chalklee-design="one"><div class="chalklee-editor-content"><h1 id="title">标题</h1><p id="body">正文</p><aside id="inside">说明</aside><div class="chalklee-question-object-head"><button id="control">操作</button></div></div><aside id="outside">侧栏</aside></article><article data-chalklee-design="two"><div class="chalklee-editor-content"><p id="other">另一文档</p></div></article></body></html>');
    const sheet = postcss.parse(compileChalkLeeDesign('* , body p, p + aside, article + article p { color: teal; }', "one"));
    const matches = new Set<string>();
    sheet.walkRules(rule => document.querySelectorAll(rule.selector).forEach(node => matches.add(node.id)));
    expect(matches.has("title")).toBe(true); expect(matches.has("body")).toBe(true); expect(matches.has("inside")).toBe(true);
    for (const id of ["app", "control", "outside", "other"]) expect(matches.has(id)).toBe(false);
  });
  it.each([
    'h1 { color: red', '@import "https://example.org/font.css";', 'p { background: url(https://example.org/x); }',
    ':root { --chalklee-page-height: 0; }', ':root { padding: 0; }', 'p { position: fixed; }', 'p { position: sticky; }', 'p { z-index: 9; }', 'p { content: "替换正文"; }',
    'p { float: left; }', 'p::before { content: url(https://example.org/x.svg); }', 'p { overflow: scroll; }',
    'h1 { --design-image: URL(https://example.org/x); }', 'p { background: u\\72l(x); }', 'p { & span { color: red; } }',
    '@font-face { font-family: custom; src: url(x); }', '@keyframes fade { from { opacity: 0; } }',
    '@layer chalklee-visibility { [data-chalklee-region="answer"] { display: block !important; } }'
  ])("rejects invalid or unsupported CSS without modifying archive bytes: %s", async css => {
    const api = service(), original = await readFile(file), { revision } = await api.readStyle(file);
    await expect(api.updateStyle(file, revision, { design: { css } })).rejects.toThrow();
    expect(await readFile(file)).toEqual(original);
  });
  it("lets decorations draw their own text, shapes and inline pictures", () => {
    const css = `h2 { position: relative; overflow: hidden; }
h2::before { content: "★ " counter(chalklee-heading-1); position: absolute; left: -14pt; z-index: -1; transform: rotate(-6deg); }
[data-role="subtitle"]::after { content: ""; display: block; height: 6pt; background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='6'%3E%3Cpath d='M0 3h40' stroke='%231d4f91'/%3E%3C/svg%3E") repeat-x; }
li::marker, p::marker { content: "▸ "; }
.chalklee-box::after { content: ""; float: right; }`;
    const compiled = compileChalkLeeDesign(css, "doc-one");
    expect(compiled).toContain('content: "★ " counter(chalklee-heading-1)');
    expect(compiled).toContain("data:image/svg+xml");
    expect(compiled).toContain('[data-role="subtitle"]');
  });
  it("saves/reopens an independent style and page patch, preserves content and assets, and clears styles", async () => {
    const old = await readChalkLeeArchive(await readFile(file));
    const asset = { id: "image", path: "assets/image.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) };
    old.document.content.content = [{ type: "image", attrs: { id: "figure", assetId: "image" } }, ...old.document.content.content ?? []];
    await writeFile(file, await createChalkLeeArchive(old.document, [asset]));
    const api = service(), initial = await api.readStyle(file);
    const design = { name: "蓝色讲义", css: 'h1 { color: #123456; } .chalklee-question-object { border-radius: 8pt; }' };
    const updated = await api.updateStyle(file, initial.revision, { design, page: { marginsPt: { top: 42 }, columnCount: 2 } });
    const saved = await readChalkLeeArchive(await readFile(file));
    expect(saved.document.content).toEqual(old.document.content); expect(saved.assets.image).toEqual(asset.data);
    expect(saved.document.appearance.design).toEqual(design);
    expect(saved.document.appearance.page.marginsPt).toEqual({ ...old.document.appearance.page.marginsPt, top: 42 });
    expect(saved.document.appearance.body).toEqual(old.document.appearance.body);
    await expect(api.updateStyle(file, initial.revision, { design: null })).rejects.toThrow("版本已变化");
    await expect(api.updateStyle(file, updated.revision, { page: { columnCount: 12, marginsPt: { left: 350 } } })).rejects.toThrow("纸张设置无效");
    await api.updateStyle(file, updated.revision, { design: null });
    expect((await api.readStyle(file)).design).toBeNull();
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.page.columnCount).toBe(2);
  });
  it("styles the header by preset name, keeping its words", async () => {
    const api = service();
    await api.updateStyle(file, undefined, {
      headerFooter: { header: { left: "{标题}", style: "双线" }, footer: { center: "{page}" } }
    });
    const style = await api.readStyle(file);
    expect(style.headerFooter?.header).toEqual({ left: "{title}", style: CHALKLEE_RUNNING_PRESETS.find(item => item.name === "双线")!.style });
    await expect(api.updateStyle(file, undefined, { headerFooter: { header: { left: "x", style: "彩虹" } } })).rejects.toThrow("不是预设名");
  });
  it("sets the year and grade the question bank filters by, and returns them to automatic", async () => {
    const api = service();
    expect((await api.readStyle(file)).metadata).toEqual({ year: null, grade: null, region: null, subject: null, note: null, citation: null });
    const updated = await api.updateStyle(file, undefined, { metadata: { year: 2025, grade: 9, region: "浙江/杭州" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.metadata).toMatchObject({ year: 2025, grade: 9, region: "浙江/杭州" });
    await expect(api.updateStyle(file, updated.revision, { metadata: { grade: 13 } })).rejects.toThrow("年级无效");
    await expect(api.updateStyle(file, updated.revision, { metadata: { region: "江苏/杭州" } })).rejects.toThrow("地区无效");
    await api.updateStyle(file, updated.revision, { metadata: { grade: null, region: null } });
    expect((await api.readStyle(file)).metadata).toEqual({ year: 2025, grade: null, region: null, subject: null, note: null, citation: null });
  });
  it("distinguishes a deliberately blank property from automatic detection", async () => {
    const api = service();
    const metadata = { year: "", grade: "", subject: "", region: "" } as const;
    const updated = await api.updateStyle(file, undefined, { metadata });
    expect((await api.readStyle(file)).metadata).toMatchObject(metadata);
    await api.updateStyle(file, updated.revision, { metadata: { subject: null, grade: null } });
    expect((await api.readStyle(file)).metadata).toMatchObject({ ...metadata, subject: null, grade: null });
  });
  it("sets the subject the question types follow, and returns it to automatic", async () => {
    const api = service();
    const updated = await api.updateStyle(file, undefined, { metadata: { subject: "高中物理" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.metadata.subject).toBe("物理");
    await expect(api.updateStyle(file, updated.revision, { metadata: { subject: "体育" } })).rejects.toThrow("学科无效");
    await api.updateStyle(file, updated.revision, { metadata: { subject: null } });
    expect((await readChalkLeeArchive(await readFile(file))).document.metadata).not.toHaveProperty("subject");
  });
  it("sets the document's citation and hides the questions' citations from the paper", async () => {
    const api = service();
    await api.updateStyle(file, undefined, { metadata: { citation: "（2018 蛟川二模）" }, hideCitations: true });
    const saved = (await readChalkLeeArchive(await readFile(file))).document;
    expect(saved.metadata.citation).toBe("2018 蛟川二模");
    expect(saved.appearance.hideCitations).toBe(true);
    expect(await api.readStyle(file)).toMatchObject({ metadata: { citation: "2018 蛟川二模" }, hideCitations: true });
    // The citations' look and colour, each kept when the other changes; null is round brackets again.
    await api.updateStyle(file, undefined, { citationStyle: { look: "tag" } });
    await api.updateStyle(file, undefined, { citationStyle: { color: "#B91C1C" } });
    expect(await api.readStyle(file)).toMatchObject({ citationStyle: { look: "tag", color: "#b91c1c" } });
    await api.updateStyle(file, undefined, { citationStyle: null });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance).not.toHaveProperty("citationStyle");
    await api.updateStyle(file, undefined, { metadata: { citation: null }, hideCitations: false });
    const cleared = (await readChalkLeeArchive(await readFile(file))).document;
    expect(cleared.metadata.citation).toBe("");
    expect((await api.readStyle(file)).metadata.citation).toBe("");
    expect(cleared.appearance).not.toHaveProperty("hideCitations");
  });
  it("prints the bracket to answer in elsewhere, and back in the stem, without touching the questions", async () => {
    const api = service();
    const before = (await readChalkLeeArchive(await readFile(file))).document;
    expect(await api.readStyle(file)).toMatchObject({ answerBracket: "stem" });
    await api.updateStyle(file, undefined, { answerBracket: "beforeNumber" });
    const set = (await readChalkLeeArchive(await readFile(file))).document;
    expect([set.appearance.answerBracket, set.content]).toEqual(["beforeNumber", before.content]);
    await api.updateStyle(file, undefined, { answerBracket: "stem", answerBracketWidth: 3 });
    expect(await api.readStyle(file)).toMatchObject({ answerBracket: "stem", answerBracketWidth: 3 });
    await api.updateStyle(file, undefined, { answerBracketWidth: null });
    const back = (await readChalkLeeArchive(await readFile(file))).document.appearance;
    expect([back.answerBracket, back.answerBracketWidth]).toEqual([undefined, undefined]);
  });
  it("draws the tables in another look, keeping the rest when one part changes", async () => {
    const api = service();
    await api.updateStyle(file, undefined, { tableStyle: { look: "threeLine" } });
    await api.updateStyle(file, undefined, { tableStyle: { header: "both", color: "#1D4ED8" } });
    expect(await api.readStyle(file)).toMatchObject({ tableStyle: { look: "threeLine", header: "both", color: "#1d4ed8" } });
    // The standard grid headed by its first row leaves nothing behind.
    await api.updateStyle(file, undefined, { tableStyle: { look: "grid", header: "row" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.tableStyle).toEqual({ color: "#1d4ed8" });
    await api.updateStyle(file, undefined, { tableStyle: null });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance).not.toHaveProperty("tableStyle");
  });
  it("sets a table's header and lines, a heading's number and the answers' labels as the panel does", async () => {
    const api = service(), appearance = async () => (await readChalkLeeArchive(await readFile(file))).document.appearance;
    await api.updateStyle(file, undefined, { appendCss: "[data-chalklee-table] td { border: 1pt solid #fac8a0; padding: 3pt; }" });
    expect(await api.readStyle(file)).toMatchObject({ designedLooks: { tables: ["本文档"] } });
    await api.updateStyle(file, undefined, { tableStyle: { headerFill: "#FDEADA", lineWidthPt: 1.5 } });
    expect((await appearance()).tableStyle).toEqual({ headerFill: "#fdeada", lineWidthPt: 1.5 });
    expect((await appearance()).design!.css).not.toContain("#fac8a0");
    await api.updateStyle(file, undefined, { tableStyle: { look: "document" } });
    expect((await appearance()).design!.css).toContain("#fac8a0");
    expect(await appearance()).not.toHaveProperty("tableStyle");
    // What is not written of a number's words, or of the labels, stays.
    await api.updateStyle(file, undefined, { paragraphStyles: { h1: { number: { fontSizePt: 14, color: "#ff7242" } } } });
    await api.updateStyle(file, undefined, { paragraphStyles: { h1: { number: { fontSizePt: null as never, fontWeight: "normal" } } }, solutionLabels: { answer: "答：", analysis: "解：" } });
    expect((await appearance()).styles!.paragraphs.h1.look.number).toEqual({ color: "#ff7242", fontWeight: "normal" });
    await api.updateStyle(file, undefined, { paragraphStyles: { h1: { number: null } }, solutionLabels: { answer: null } });
    expect((await appearance()).styles?.paragraphs.h1?.look.number).toBeUndefined();
    expect((await appearance()).solutionLabels).toEqual({ analysis: "解：" });
    await expect(api.updateStyle(file, undefined, { paragraphStyles: { "q.stem": { number: { fontSizePt: 14 } } } })).rejects.toThrow("只能给标题");
  });
  it("prints the questions' difficulty on the paper and stops again", async () => {
    const api = service();
    await api.updateStyle(file, undefined, { showDifficulty: true });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.showDifficulty).toBe(true);
    expect(await api.readStyle(file)).toMatchObject({ showDifficulty: true });
    await api.updateStyle(file, undefined, { showDifficulty: false });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance).not.toHaveProperty("showDifficulty");
    // Its look and colour, each kept when the other is changed; null is the standard stars again.
    await api.updateStyle(file, undefined, { difficultyStyle: { look: "dots" } });
    await api.updateStyle(file, undefined, { difficultyStyle: { color: "#B91C1C" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.difficultyStyle).toEqual({ look: "dots", color: "#b91c1c" });
    expect(await api.readStyle(file)).toMatchObject({ difficultyStyle: { look: "dots", color: "#b91c1c" } });
    // Coloured by difficulty in place of the one colour, and one colour again in place of that.
    await api.updateStyle(file, undefined, { difficultyStyle: { colorBy: "level" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.difficultyStyle).toEqual({ look: "dots", colorBy: "level" });
    await api.updateStyle(file, undefined, { difficultyStyle: { look: "meter" } });
    await api.updateStyle(file, undefined, { difficultyStyle: { color: "#B91C1C" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance.difficultyStyle).toEqual({ look: "meter", color: "#b91c1c" });
    await api.updateStyle(file, undefined, { difficultyStyle: null });
    expect((await readChalkLeeArchive(await readFile(file))).document.appearance).not.toHaveProperty("difficultyStyle");
  });
  it("changes a few rules without rewriting the whole CSS", async () => {
    const api = service();
    const first = await api.updateStyle(file, undefined, { appendCss: "h1 { font-size: 20pt; }" });
    expect((await api.readStyle(file)).design).toEqual({ css: "h1 { font-size: 20pt; }\n" });
    await api.updateStyle(file, first.revision, { cssEdits: [{ find: "font-size: 20pt", replace: "font-size: 24pt" }], appendCss: "p { line-height: 1.8; }" });
    expect((await api.readStyle(file)).design?.css).toBe("h1 { font-size: 24pt; }\np { line-height: 1.8; }\n");
    await expect(api.updateStyle(file, undefined, { cssEdits: [{ find: "font-size: 99pt", replace: "x" }] })).rejects.toThrow("找不到");
    await expect(api.updateStyle(file, undefined, { cssEdits: [{ find: "; }", replace: "}" }] })).rejects.toThrow("出现了 2 次");
    await expect(api.updateStyle(file, undefined, { appendCss: "p { position: fixed; }" })).rejects.toThrow();
    await expect(api.updateStyle(file, undefined, { design: null, appendCss: "p { color: red; }" })).rejects.toThrow("不能与");
    // Rules the sheet already has are refused rather than piled up again.
    await expect(api.updateStyle(file, undefined, { appendCss: "p {\n  line-height: 1.8;\n}" })).rejects.toThrow("已经在文档中");
    expect((await api.readStyle(file)).design?.css).toBe("h1 { font-size: 24pt; }\np { line-height: 1.8; }\n");
  });
  it("previews unsaved editor content and newly added resources without saving, with revision checks", async () => {
    const archive = await readChalkLeeArchive(await readFile(file)), api = service();
    const document = structuredClone(archive.document);
    document.appearance.design = { css: "p { color: red; }" };
    document.content.content.push({ type: "image", attrs: { id: "new-image", assetId: "new-asset" } });
    const editor = { read: vi.fn(async () => [{ document, dirty: true, modifiedAt: (await api.info(file)).modifiedAt,
      assets: [{ id: "new-asset", path: "assets/new.png", mediaType: "image/png", dataBase64: "AQID" }] }]) } as unknown as AgentEditorBridge;
    const renderPreview = vi.fn(async (bytes: Uint8Array, pages?: number[]) => {
      const rendered = await readChalkLeeArchive(bytes);
      expect(rendered.document).toEqual(document); expect(rendered.assets["new-asset"]).toEqual(new Uint8Array([1, 2, 3]));
      expect(pages).toEqual([1]); return { pageCount: 1, images: [{ page: 1, dataUrl: "png" }], renderedHtml: "<p>保留正文</p>" };
    });
    const previewApi = service({ editors: editor, renderPreview }), original = await readFile(file);
    const revision = await agentDocumentRevision(document);
    expect(await previewApi.previewDocument(file, [1], revision)).toMatchObject({ revision, source: "editor", pageCount: 1 });
    expect(editor.read).toHaveBeenCalledWith(file, true); expect(await readFile(file)).toEqual(original);
    await expect(previewApi.previewDocument(file, [1], "wrong")).rejects.toThrow("版本已变化");
    await expect(previewApi.previewDocument(file, [0])).rejects.toThrow("页码"); expect(renderPreview).toHaveBeenCalledOnce();
  });
  it("commits live styles through the editor bridge after saving unrelated user changes", async () => {
    const api = service(), live = (await readChalkLeeArchive(await readFile(file))).document;
    live.content.content[0] = { type: "paragraph", attrs: { id: "user" }, content: [{ type: "text", text: "尚未保存的输入" }] };
    const commit = vi.fn(async () => []), release = vi.fn(async () => {});
    const snapshot = { document: live, dirty: true, modifiedAt: (await api.info(file)).modifiedAt };
    const editors = { read: async () => [snapshot], prepare: async () => ({ snapshots: [snapshot], assertLease: () => {},
      save: async () => { await writeFile(file, await createChalkLeeArchive(live)); }, commit, release }) } as unknown as AgentEditorBridge;
    const liveApi = service({ editors }), revision = (await liveApi.readStyle(file)).revision;
    await liveApi.updateStyle(file, revision, { design: { css: "p { color: blue; }" } });
    expect((await readChalkLeeArchive(await readFile(file))).document.content).toEqual(live.content);
    expect(commit).toHaveBeenCalledWith(expect.anything(), expect.anything(), [], "appearance", {}); expect(release).toHaveBeenCalledOnce();
  });
  it("reads and restyles an in-memory layout sample without writing disk, and blocks content edits", async () => {
    const samplePath = "chalklee:layout-sample/11111111-2222-4333-8444-555555555555";
    const sampleDoc = (await readChalkLeeArchive(await readFile(file))).document;
    const commit = vi.fn(async () => []), release = vi.fn(async () => {});
    const snapshot = { document: sampleDoc, dirty: false, modifiedAt: Date.now() };
    const editors = {
      paths: () => [file, samplePath],
      read: async (target: string) => target === samplePath ? [snapshot] : [],
      prepare: async (target: string) => target === samplePath
        ? { snapshots: [snapshot], assertLease: () => {}, save: async () => undefined, commit, release }
        : { snapshots: [], assertLease: () => {}, save: async () => undefined, commit: vi.fn(async () => []), release: vi.fn(async () => {}) }
    } as unknown as AgentEditorBridge;
    const liveApi = service({ editors });
    expect(liveApi.openDocuments()).toEqual([file]);
    const style = await liveApi.readStyle(samplePath);
    expect(style.source).toBe("editor");
    const updated = await liveApi.updateStyle(samplePath, style.revision, { design: { css: "h1 { color: #1d4f91; }" } });
    expect(updated).toMatchObject({ changed: true, saved: false });
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ appearance: expect.objectContaining({ design: { css: "h1 { color: #1d4f91; }" } }) }), expect.anything(), [], "appearance", {});
    expect(release).toHaveBeenCalledOnce();
    await expect(liveApi.updateContent(samplePath, [{ find: "保留正文", replace: "改字" }])).rejects.toThrow("模板示例文档只用来预览样式");
  });
});
