import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExternalImportService } from "../../conversion/externalSession";
import { archivePreview } from "../../../shared/questionBank/search";
import { QuestionBankIndex } from "../../questionBank/questionIndex";
import { scanWorkspace } from "../../workspace/files";
import { connectionNotes, createChalkLeeMcp } from "../mcp";

vi.mock("electron", () => ({ nativeImage: {} }));

let root: string, client: Client, service: ExternalImportService;
/** What the question bank's index would report as the documents' notes. */
let indexedNotes: Array<{ path: string; note: string }> = [];
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const reply = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ type: string; text?: string }> };
  if (reply.isError) throw new Error(reply.content[0]?.text);
  return JSON.parse(reply.content[0].text!);
};

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-mcp-catalog-")));
  indexedNotes = [];
  service = new ExternalImportService({ workspace: async () => root, worker: { prepare: vi.fn() }, editorUrl: file => `http://localhost/?file=${file ?? ""}`, changed: vi.fn(), notes: async () => indexedNotes });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "catalog-test", version: "1" });
  await Promise.all([createChalkLeeMcp(service).connect(serverSide), client.connect(clientSide)]);
});
afterEach(async () => { await client.close(); await service.close(); await rm(root, { recursive: true, force: true }); });

describe("shared catalog tools over real MCP and a real workspace", () => {
  it("creates a portable skill, then lists and previews it without reconnecting", async () => {
    const result = await call("document_create", { directory: "技能", name: "出课后练习",
      markdown: "---\nname: homework-practice\ndescription: '课后巩固: 练习'\nmetadata:\n  subject: 数学\n---\n\n先读讲义。" });
    const file = "技能/homework-practice/SKILL.md";
    expect(result.created).toBe(file);
    const list = await call("workspace_list", { directory: "技能" });
    expect(list.entries).toContainEqual(expect.objectContaining({ path: file, skillName: "出课后练习", skill: "课后巩固: 练习" }));
    const preview = await call("document_preview", { path: file });
    expect(preview.text).toContain("name: homework-practice");
    expect(preview.text).toContain("subject: 数学");
    expect(preview.text).toContain("先读讲义。");
    expect(preview.revision).toBe(result.revision);
  });

  it("tells a connecting agent the workspace's skills and marks them in workspace_list", async () => {
    await mkdir(path.join(root, "技能")); await mkdir(path.join(root, "英语", "技能"), { recursive: true });
    await writeFile(path.join(root, "技能", "出单元巩固练习.md"), "---\nname: unit-practice\ndescription: 学完一个单元后出巩固练习\n---\n\n第一步：先读知识清单");
    await writeFile(path.join(root, "英语", "技能", "别的.md"), "# 不在根目录的技能文件夹里");
    // Without a list the instructions still say where skills live.
    expect(client.getInstructions()).toContain("“技能”文件夹中是老师教会的做法");
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const connected = new Client({ name: "WorkBuddy", version: "1" });
    await Promise.all([createChalkLeeMcp(service, { notes: await connectionNotes(service) }).connect(serverSide), connected.connect(clientSide)]);
    const instructions = connected.getInstructions()!;
    expect(instructions).toContain("- 《出单元巩固练习》技能/出单元巩固练习.md：学完一个单元后出巩固练习");
    expect(instructions).toContain("以 workspace_list 为准");
    expect(instructions).not.toContain("第一步");
    // An agent working in the same folder can tell it is the workspace.
    expect(instructions).toContain(`ChalkLee 当前工作区的完整路径：${root}`);
    await connected.close();

    const listed = await call("workspace_list");
    expect(listed.root).toBe(root);
    const entries = listed.entries as Array<{ path: string; skill?: string }>;
    expect(entries.find(entry => entry.path === "技能/出单元巩固练习.md")?.skill).toBe("学完一个单元后出巩固练习");
    expect(entries.find(entry => entry.path === "英语/技能/别的.md")).not.toHaveProperty("skill");
    // Listing a folder inside the workspace does not make its own 技能 folder count.
    expect(((await call("workspace_list", { directory: "英语" })).entries as Array<{ skill?: string }>).some(entry => entry.skill)).toBe(false);
  });

  it("reads a ChalkLee skill through in words as well as pictures of its pages", async () => {
    await mkdir(path.join(root, "技能"));
    await call("document_create", { directory: "技能", name: "按进度出题", blocks: [{ type: "paragraph", text: "按教学进度出巩固练习" },
      { type: "question", stem: ["示例：$1+1=$（　）"], options: [{ label: "A", content: ["2"] }, { label: "B", content: ["3"] }] }] });
    await call("document_create", { name: "期中", blocks: [{ type: "paragraph", text: "不是技能" }] });
    expect(((await call("workspace_list", { directory: "技能" })).entries as Array<{ path: string; skill?: string }>)
      .find(entry => entry.path === "技能/按进度出题.chalklee")?.skill).toBe("按教学进度出巩固练习");
    // Rendering pages needs the desktop window; the words come from the document itself.
    const rendered = vi.spyOn(service.workspaceService, "previewDocument").mockImplementation(async candidate =>
      ({ path: path.join(root, candidate), revision: (await service.workspaceService.readText(candidate)).revision, pageCount: 1, images: [] }) as never);
    const preview = await call("document_preview", { path: "技能/按进度出题.chalklee" });
    expect(preview.text).toContain("按教学进度出巩固练习\n1. 示例：$1+1=$（　）\nA. 2\nB. 3");
    expect(await call("document_preview", { path: "期中.chalklee" })).not.toHaveProperty("text");
    expect(rendered).toHaveBeenCalledTimes(2);
  });

  it("reads a long ChalkLee skill to the last instruction without re-rendering or mixing revisions", async () => {
    await mkdir(path.join(root, "技能"));
    const file = "技能/讲义.chalklee";
    await call("document_create", { directory: "技能", name: "讲义", blocks: [
      ...Array.from({ length: 38 }, () => ({ type: "paragraph", text: "例题及解法".repeat(200) })),
      { type: "paragraph", text: "最后核对全部答案。" }
    ] });
    const full = await service.workspaceService.readSkill(file);
    expect(full.endsWith("最后核对全部答案。")).toBe(true);
    const { revision } = await service.workspaceService.readText(file);
    const rendered = vi.spyOn(service.workspaceService, "previewDocument").mockResolvedValue({ path: path.join(root, file), revision, pageCount: 20, images: [] } as never);
    let part = await call("document_preview", { path: file });
    expect(part.nextSourceOffset).toBeGreaterThan(0);
    await expect(call("document_preview", { path: file, sourceOffset: part.nextSourceOffset, expectedRevision: `sha256:${"0".repeat(64)}` })).rejects.toThrow("已变化");
    let text = part.text;
    while (part.nextSourceOffset !== undefined) {
      expect(part.nextSourceOffset).toBe(text.length);
      part = await call("document_preview", { path: file, expectedRevision: revision, sourceOffset: part.nextSourceOffset });
      text += part.text;
    }
    expect(text).toBe(full);
    expect(rendered).toHaveBeenCalledTimes(1);
  });

  it("creates, lists, reads, edits and restyles a paper with workspace-relative paths", async () => {
    const created = await call("document_create", { name: "期中", blocks: [{ type: "question", number: "1", stem: ["$1+1=$（　）"], options: [{ label: "A", content: ["2"] }, { label: "B", content: ["3"] }] }] });
    expect(created).toMatchObject({ created: "期中.chalklee", previewUrl: expect.stringContaining("期中.chalklee") });
    expect(await call("workspace_create_folder", { name: "讲义" })).toEqual({ created: "讲义" });
    const listing = await call("workspace_list");
    expect(listing.entries).toEqual(expect.arrayContaining([expect.objectContaining({ path: "期中.chalklee", kind: "chalklee" }), { path: "讲义/", kind: "directory" }]));
    expect((await call("workspace_search", { query: "期中" })).matches).toEqual([expect.objectContaining({ path: "期中.chalklee", kind: "chalklee" })]);

    const questions = await call("document_questions", { path: "期中.chalklee" });
    expect(questions).toMatchObject({ path: "期中.chalklee", total: 1 });
    const updated = await call("question_update", { path: "期中.chalklee", expectedRevision: questions.revision, edits: [{ questionId: questions.questions[0].id, patch: { answer: ["A"], attrs: { score: 5, difficulty: "easy", region: "浙江/杭州" } } }] });
    expect(updated).toMatchObject({ path: "期中.chalklee", saved: true, updatedQuestionIds: [questions.questions[0].id] });
    expect((await call("document_questions", { path: "期中.chalklee" })).questions[0].attrs).toMatchObject({ score: 5, difficulty: "easy", region: "浙江/杭州" });
    // A stale revision is refused rather than overwriting the newer content.
    await expect(call("question_update", { path: "期中.chalklee", expectedRevision: questions.revision, edits: [{ questionId: questions.questions[0].id, patch: { attrs: { score: 1 } } }] })).rejects.toThrow("版本已变化");

    const style = await call("document_style_read", { path: "期中.chalklee" });
    expect(await call("document_style_update", { path: "期中.chalklee", expectedRevision: style.revision, page: { orientation: "landscape" } })).toMatchObject({ saved: true });
    expect((await call("document_style_read", { path: "期中.chalklee" })).page).toMatchObject({ orientation: "landscape" });
    // A margin written straight on the page, as models often do, is a margin.
    const landscape = await call("document_style_read", { path: "期中.chalklee" });
    expect(await call("document_style_update", { path: "期中.chalklee", expectedRevision: landscape.revision, page: { top: 40, marginsPt: { left: 50 } } })).toMatchObject({ saved: true });
    expect((await call("document_style_read", { path: "期中.chalklee" })).page.marginsPt).toMatchObject({ top: 40, left: 50 });
  });

  it("offers the student layout for exercises and carries the requested version to the browser", async () => {
    const { created: file } = await call("document_create", { name: "练习", blocks: [{ type: "question", stem: ["求和。"], answer: ["8"], analysis: ["相加。"] }] });
    const style = await call("document_style_update", { path: file, body: { fontSizePt: 13 } });
    expect(style.version).toBe("student");
    expect(new URL(style.previewUrl).searchParams.get("version")).toBe("student");
    const read = await call("document_questions", { path: file, includeContent: true });
    expect(JSON.stringify(read.questions)).toContain("相加。");
    const show = await call("document_show", { path: file, version: style.version });
    expect(new URL(show.previewUrl).searchParams.get("version")).toBe("student");
    const teacher = await call("document_show", { path: file, browser: true, version: "teacher" });
    expect(new URL(teacher.previewUrl).searchParams.get("version")).toBe("teacher");
    expect(new URL((await call("document_show", { path: file })).previewUrl).searchParams.has("version")).toBe(false);
    expect(await call("document_style_update", { path: file, solutionLabels: { answer: "答：" } })).toMatchObject({ version: "teacher" });
    expect(await call("document_style_update", { path: file, metadata: { year: 2026 } })).not.toHaveProperty("version");
  });

  it("writes a document's note and finds the document by it", async () => {
    await call("document_create", { name: "期中", blocks: [{ type: "question", stem: ["第一题"] }] });
    const style = await call("document_style_read", { path: "期中.chalklee" });
    expect(style.metadata).toEqual({ year: null, grade: null, region: null, subject: null, note: null, citation: null });
    expect(await call("document_style_update", { path: "期中.chalklee", expectedRevision: style.revision, metadata: { note: "  实验中学 2024 秋季\n均分 78 " } })).toMatchObject({ saved: true });
    const noted = await call("document_style_read", { path: "期中.chalklee" });
    expect(noted.metadata.note).toBe("实验中学 2024 秋季\n均分 78");
    indexedNotes = [{ path: path.join(root, "期中.chalklee"), note: noted.metadata.note }];
    expect((await call("workspace_search", { query: "实验中学 期中" })).matches).toEqual([expect.objectContaining({ path: "期中.chalklee", note: "实验中学 2024 秋季\n均分 78" })]);
    expect((await call("workspace_search", { query: "期中" })).matches[0]).not.toHaveProperty("note");
    expect(await call("document_style_update", { path: "期中.chalklee", expectedRevision: noted.revision, metadata: { note: null } })).toMatchObject({ saved: true });
    expect((await call("document_style_read", { path: "期中.chalklee" })).metadata.note).toBeNull();
  });

  it("lets external agents restructure an existing paper and read a Word original", async () => {
    await call("document_create", { name: "周测", blocks: [{ type: "heading", level: 1, text: "2025 周测" }, { type: "question", stem: ["第一题"] }] });
    const outline = await call("document_outline", { path: "周测.chalklee" });
    const [title, first] = outline.blocks.slice(-2);
    const inserted = await call("content_insert", { path: "周测.chalklee", after: first.id, blocks: [{ type: "question", stem: ["第二题"], options: [{ label: "A", content: ["1"] }, { label: "B", content: ["2"] }], optionLayout: "two-column" }] });
    expect(inserted).toMatchObject({ path: "周测.chalklee", saved: true, insertedIds: [expect.any(String)] });
    expect(await call("content_update", { path: "周测.chalklee", edits: [{ find: "2025", replace: "2026" }] })).toMatchObject({ replaced: 1 });
    await call("content_move", { path: "周测.chalklee", ids: [inserted.insertedIds[0]], before: first.id });
    await call("content_delete", { path: "周测.chalklee", ids: [first.id] });
    const after = await call("document_outline", { path: "周测.chalklee" });
    expect(after.blocks.map((block: { text: string }) => block.text).slice(-2)).toEqual(["2026 周测", "第二题 1 2"]);
    expect(after.blocks.some((block: { id: string }) => block.id === title.id)).toBe(true);

    const zip = new JSZip(); zip.file("[Content_Types].xml", "<Types/>"); zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>八年级物理期末</w:t></w:r></w:p></w:body></w:document>");
    await writeFile(path.join(root, "期末.docx"), await zip.generateAsync({ type: "nodebuffer" }));
    expect(await call("document_preview", { path: "期末.docx" })).toMatchObject({ path: "期末.docx", kind: "docx", text: "八年级物理期末" });
  });

  it("lets external agents preview and run a reversible organisation through the window", async () => {
    await writeFile(path.join(root, "期中.chalklee"), "x");
    const tool = (await client.listTools()).tools.find(item => item.name === "file_organize")!;
    expect(tool.annotations).toMatchObject({ destructiveHint: true, readOnlyHint: false });
    expect(tool.description).toContain("先用 preview:true");
    const moves = [{ path: "期中.chalklee", to: "数学" }];
    expect(await call("file_organize", { moves, preview: true })).toEqual({ preview: true, title: "整理目录：移动 1 项，新建 1 个文件夹", lines: ["数学/（新建）：期中.chalklee"] });
    // Without a window the move would bypass open documents, so it is refused rather than done behind them.
    await expect(call("file_organize", { moves })).rejects.toThrow("需要打开 ChalkLee 窗口");
    expect((await call("workspace_list")).entries).not.toEqual(expect.arrayContaining([{ path: "数学/", kind: "directory" }]));
    const fileUi = vi.fn(async (action: { path: string; directory?: string }) => {
      const target = path.join(action.directory!, path.basename(action.path));
      await (await import("node:fs/promises")).rename(action.path, target);
      return { targetPath: target };
    });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    await Promise.all([createChalkLeeMcp(service, { clientName: "WorkBuddy", app: () => ({ ui: fileUi }) as never }).connect(serverSide), windowed.connect(clientSide)]);
    const reply = await windowed.callTool({ name: "file_organize", arguments: { moves } }) as { content: Array<{ text: string }> };
    const result = JSON.parse(reply.content[0].text);
    expect(result).toMatchObject({ moved: 1, createdFolders: ["数学"] });
    expect(fileUi).toHaveBeenCalledWith(expect.objectContaining({ action: "file", operation: "move" }));
    const { organizeRecords } = await import("./workspaceOrganize");
    expect((await organizeRecords(root, [result.organizeId]))[0]).toMatchObject({ by: "WorkBuddy", moved: 1 });
    await windowed.close();
  });

  it("lets external agents search the question bank and insert its questions through the window", async () => {
    await writeFile(path.join(root, "组卷.chalklee"), "x"); await writeFile(path.join(root, "期中.chalklee"), "x");
    await expect(call("question_search", { query: "函数" })).rejects.toThrow("需要打开 ChalkLee 窗口");
    await expect(call("question_insert", { path: "组卷.chalklee", questions: [{ path: "期中.chalklee", questionId: "q1" }] })).rejects.toThrow("需要打开 ChalkLee 窗口");
    const searchQuestions = vi.fn(async () => ({
      total: 1, status: { state: "ready", indexedDocuments: 1, totalDocuments: 1 }, facets: { types: [{ value: "choice", count: 1 }], years: [], tags: [] },
      items: [{ relativePath: "期中.chalklee", questionId: "q1", documentTitle: "期中", number: "1", type: "选择题", stem: "一次函数 y = 2x + 1", options: [], subQuestions: [], subQuestionCount: 0, answer: "C", imageCount: 0, score: null, difficulty: null, tags: [], years: [], grades: [], duplicates: [] }]
    }));
    const insertUi = vi.fn(async () => ({ inserted: 1, skipped: 0, questionIds: ["n1"] }));
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    await Promise.all([createChalkLeeMcp(service, { clientName: "WorkBuddy", app: () => ({ searchQuestions, ui: insertUi }) as never }).connect(serverSide), windowed.connect(clientSide)]);
    const result = async (name: string, args: Record<string, unknown>) => JSON.parse(((await windowed.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0].text);
    expect(await result("question_search", { query: "函数", region: "浙江" })).toMatchObject({ total: 1, questions: [{ path: "期中.chalklee", questionId: "q1", type: "选择题" }] });
    expect(searchQuestions).toHaveBeenCalledWith(expect.objectContaining({ region: "浙江" }));
    expect(await result("question_insert", { path: "组卷.chalklee", questions: [{ path: "期中.chalklee", questionId: "q1" }] })).toMatchObject({ path: "组卷.chalklee", inserted: 1 });
    expect(insertUi).toHaveBeenCalledWith(expect.objectContaining({ action: "insert-bank-questions", path: path.join(root, "组卷.chalklee"), questions: [{ path: path.join(root, "期中.chalklee"), questionId: "q1" }] }));
    // Swapping an old question of a handout for one from the bank is one step in the window.
    await result("question_insert", { path: "组卷.chalklee", questions: [{ path: "期中.chalklee", questionId: "q1" }], replace: "old" });
    expect(insertUi).toHaveBeenLastCalledWith(expect.objectContaining({ action: "insert-bank-questions", replaceQuestionId: "old" }));
    const both = await windowed.callTool({ name: "question_insert", arguments: { path: "组卷.chalklee", questions: [{ path: "期中.chalklee", questionId: "q1" }], replace: "old", after: "h1" } }) as { isError?: boolean; content: Array<{ text: string }> };
    expect(both.isError).toBe(true);
    expect(insertUi).toHaveBeenCalledTimes(2);
    await windowed.close();
  });

  it("lets external agents find knowledge in the library and put it into a handout with questions after it", async () => {
    await writeFile(path.join(root, "讲义.chalklee"), "x"); await writeFile(path.join(root, "第03讲.chalklee"), "x");
    const searchKnowledge = vi.fn(async () => ({
      revision: 1, tokens: [], total: 1, knowledgeCount: 1, status: { state: "ready", indexedDocuments: 1, totalDocuments: 1 }, facets: { folders: [] },
      items: [{ relativePath: "第03讲.chalklee", knowledgeId: "k1", documentTitle: "第03讲", title: "滑片移动的动态分析", trail: ["第03讲 动态电路"], tags: ["动态电路"], ownGrades: [], autoGrades: [9], text: "串联电路中电阻大的分得电压大", copies: 0 }]
    }));
    const insertUi = vi.fn(async () => ({ inserted: 1, skipped: 0, questionIds: ["n2"], knowledge: { title: "滑片移动的动态分析", blockId: "n1" } }));
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    await Promise.all([createChalkLeeMcp(service, { clientName: "WorkBuddy", app: () => ({ searchQuestions: vi.fn(), searchKnowledge, ui: insertUi }) as never }).connect(serverSide), windowed.connect(clientSide)]);
    const result = async (name: string, args: Record<string, unknown>) => JSON.parse(((await windowed.callTool({ name, arguments: args })) as { content: Array<{ text: string }> }).content[0].text);
    expect(await result("question_search", { query: "动态电路", knowledge: true, tags: ["动态电路"], grade: 9 })).toMatchObject({ total: 1, knowledge: [{ path: "第03讲.chalklee", knowledgeId: "k1", title: "滑片移动的动态分析", section: "第03讲 动态电路", grades: [9] }] });
    expect(searchKnowledge).toHaveBeenCalledWith(expect.objectContaining({ query: "动态电路", tagUnits: [["动态电路"]], grade: 9 }));
    expect(await result("question_insert", { path: "讲义.chalklee", knowledge: { path: "第03讲.chalklee", knowledgeId: "k1" }, questions: [{ path: "第03讲.chalklee", questionId: "q1" }], after: "h1" }))
      .toMatchObject({ path: "讲义.chalklee", knowledge: { title: "滑片移动的动态分析" }, inserted: 1 });
    expect(insertUi).toHaveBeenCalledWith(expect.objectContaining({ action: "insert-bank-questions", knowledge: { path: path.join(root, "第03讲.chalklee"), knowledgeId: "k1" }, afterQuestionId: "h1" }));
    const empty = await windowed.callTool({ name: "question_insert", arguments: { path: "讲义.chalklee" } }) as { isError?: boolean };
    expect(empty.isError).toBe(true);
    await windowed.close();
  });

  it("tells external agents what the teacher has open in the window, as ChalkLee AI is told with each message", async () => {
    await writeFile(path.join(root, "期中.chalklee"), "x");
    const paper = path.join(root, "期中.chalklee");
    let windowRoot = root;
    const ui = vi.fn(async (action: { action: string }) => action.action !== "context" ? {} : {
      workspaceRoot: windowRoot, place: "documents", activeDocument: { path: paper, name: "期中", kind: "chalklee", dirty: false },
      selectedQuestion: { id: "q3", label: "3" }, openDocuments: [], basketCount: 2,
      pickedQuestions: [{ path: paper, questionId: "q5", label: "5", document: "期中" }]
    });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    await Promise.all([createChalkLeeMcp(service, { clientName: "WorkBuddy", app: () => ({ ui }) as never }).connect(serverSide), windowed.connect(clientSide)]);
    const list = async () => JSON.parse(((await windowed.callTool({ name: "workspace_list", arguments: { depth: 1 } })) as { content: Array<{ text: string }> }).content[0].text);
    expect((await list()).inView.split("\n")).toEqual([
      "当前文档：期中.chalklee（CHALKLEE）", "选中题目：第 3 题，id q3",
      "已选题目：共 1 道（老师勾选的，“这些题”“选中的题”指它们）", "- 《期中》第 5 题，期中.chalklee，id q5", "选题篮：2 题"
    ]);
    // A window on another workspace, or none, has nothing to tell about this one.
    windowRoot = path.join(root, "别处");
    expect(await list()).not.toHaveProperty("inView");
    expect(await call("workspace_list")).not.toHaveProperty("inView");
    await windowed.close();
  });

  it("identifies archive folders in external instructions and listings without marking namesakes", async () => {
    expect(client.getInstructions()).toContain("previewId");
    for (const folder of ["收录题目", "归档题目", "讲义/归档题目"]) {
      await mkdir(path.join(root, folder), { recursive: true });
      await writeFile(path.join(root, folder, "一月.chalklee"), "sample");
    }
    const list = (await call("workspace_list")).entries as { path: string; questionArchive?: boolean }[];
    expect(list.filter(entry => entry.questionArchive).map(entry => entry.path).sort()).toEqual([
      "归档题目/", "归档题目/一月.chalklee", "收录题目/", "收录题目/一月.chalklee"
    ].sort());
  });

  it("previews real papers over MCP and refuses a change to a surviving solution before touching the window", async () => {
    const shared = { type: "question", stem: ["已知抛物线经过原点和点 (2,0)，求这条抛物线的对称轴。"] };
    const original = { type: "question", stem: ["反比例函数的图象经过点 A（2，3），求这个函数的解析式。"], analysis: ["代入点 A 的坐标。"] };
    await call("document_create", { name: "试卷", blocks: [shared, original] });
    await call("document_create", { name: "讲义", blocks: [shared, { ...original, analysis: ["先求常数项。"] }] });
    const index = new QuestionBankIndex({ rebuildDelayMs: 0, persistDelayMs: 0 });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    const ui = vi.fn();
    const orphanQuestions = async (paths: string[]) => archivePreview(await index.orphans(paths));
    try {
      await index.open(root, (await scanWorkspace(root)).root);
      await index.flush();
      await Promise.all([createChalkLeeMcp(service, { app: () => ({ ui, orphanQuestions }) as never }).connect(serverSide), windowed.connect(clientSide)]);
      const trash = (args: Record<string, unknown>) => windowed.callTool({ name: "file_trash", arguments: { path: "试卷.chalklee", ...args } }) as Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
      const preview = JSON.parse((await trash({ preview: true })).content[0].text);
      expect(preview).toMatchObject({ total: 2, affected: 1, different: 1, elsewhere: 1, willArchive: 1, willLose: 0,
        questions: [{ path: "试卷.chalklee", number: "2", different: true }] });
      await rm(path.join(root, "讲义.chalklee"));
      const changed = await trash({ previewId: preview.previewId });
      expect(changed.isError).toBe(true);
      expect(changed.content[0].text).toContain("没有删除");
      expect(ui).not.toHaveBeenCalled();
      expect((await service.workspaceService.info("试卷.chalklee")).kind).toBe("chalklee");
    } finally {
      index.close();
      await windowed.close();
    }
  });

  it("gives external agents the window's file, version and basket actions, refused without a window", async () => {
    await writeFile(path.join(root, "期中.chalklee"), "x");
    const tools = (await client.listTools()).tools;
    expect(tools.find(tool => tool.name === "file_trash")).toMatchObject({ annotations: { destructiveHint: true }, description: expect.stringContaining("用户同意后再调用") });
    expect(tools.map(tool => tool.name)).not.toEqual(expect.arrayContaining(["memory"]));
    expect(tools.map(tool => tool.name)).not.toContain("conversion_start");
    await expect(call("file_trash", { path: "期中.chalklee" })).rejects.toThrow("需要打开 ChalkLee 窗口");
    const ui = vi.fn(async (action: { action: string; operation?: string }) => action.action === "version" && action.operation === "list"
      ? { versions: [{ id: "v1", createdAt: Date.UTC(2026, 10, 19, 1), label: "AI 修改前", questionCount: 3, file: "期中.chalklee" }] } : {});
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
    const windowed = new Client({ name: "WorkBuddy", version: "1" });
    const trashPreview = { selectionRevision: "initial", impactRevision: "only" };
    const orphanQuestions = vi.fn(async () => ({ ...trashPreview, ready: true, count: 8, total: 20 }));
    await Promise.all([createChalkLeeMcp(service, { clientName: "WorkBuddy", app: () => ({ ui, orphanQuestions }) as never }).connect(serverSide), windowed.connect(clientSide)]);
    const result = async (name: string, args: Record<string, unknown>) => {
      const reply = await windowed.callTool({ name, arguments: args }) as { isError?: boolean; content: Array<{ text: string }> };
      if (reply.isError) throw new Error(reply.content[0].text);
      return JSON.parse(reply.content[0].text);
    };
    const target = { path: "期中.chalklee" };
    const plan = await result("file_trash", target);
    expect(plan).toMatchObject({ preview: true, previewId: expect.any(String), affected: 8, total: 20, elsewhere: 12, willArchive: 8, willLose: 0 });
    expect(ui).not.toHaveBeenCalled();
    const approved = { ...target, previewId: plan.previewId };
    expect(await result("file_trash", approved)).toEqual({ trashed: "期中.chalklee" });
    expect(ui).toHaveBeenLastCalledWith({ action: "file", operation: "trash", path: path.join(root, target.path), keepQuestions: true, trashPreview });
    await expect(result("file_trash", approved)).rejects.toThrow("预览已失效");
    const preview = async () => (await result("file_trash", { ...target, preview: true })).previewId;
    await expect(result("file_trash", { ...target, previewId: await preview(), keepQuestions: false })).rejects.toThrow("预览已失效");
    const expired = await preview();
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 11 * 60_000);
    try {
      await expect(result("file_trash", { ...target, previewId: expired })).rejects.toThrow("预览已失效");
    } finally { clock.mockRestore(); }
    const stale = await preview();
    trashPreview.impactRevision = "another-answer";
    await expect(result("file_trash", { ...target, previewId: stale })).rejects.toThrow("预览已失效");
    const unavailable = await preview();
    orphanQuestions.mockResolvedValueOnce({ ...trashPreview, ready: false, count: 0, total: 0 });
    await expect(result("file_trash", { ...target, previewId: unavailable })).rejects.toThrow("没有删除");
    expect(ui).toHaveBeenCalledTimes(1);
    const direct = await result("file_trash", { ...target, keepQuestions: false, preview: true });
    expect(direct).toMatchObject({ willArchive: 0, willLose: 8 });
    await result("file_trash", { ...target, keepQuestions: false, previewId: direct.previewId });
    expect(ui).toHaveBeenLastCalledWith({ action: "file", operation: "trash", path: path.join(root, target.path), trashPreview });
    await result("question_insert", { archive: true, questions: [{ path: "期中.chalklee", questionId: "q2" }] });
    expect(ui).toHaveBeenLastCalledWith({ action: "archive-questions", paths: [path.join(root, "期中.chalklee")],
      targets: [{ path: path.join(root, "期中.chalklee"), questionId: "q2" }] });
    await result("file_trash", { ...target, previewId: await preview(), keepQuestions: true });
    expect(ui).toHaveBeenLastCalledWith({ action: "file", operation: "trash", path: path.join(root, target.path), keepQuestions: true, trashPreview });
    await mkdir(path.join(root, "归档题目"));
    await writeFile(path.join(root, "归档题目", "2026年12月.chalklee"), "month");
    const folder = { path: "归档题目" };
    const archive = await result("file_trash", { ...folder, preview: true });
    expect(archive).toMatchObject({ archive: true, willLose: 8, willArchive: 0, summary: expect.stringContaining("不会再次归档") });
    await expect(result("file_trash", { ...folder, keepQuestions: true })).rejects.toThrow("自身");
    await result("file_trash", { ...folder, previewId: archive.previewId });
    expect(ui).toHaveBeenLastCalledWith({ action: "file", operation: "trash", path: path.join(root, folder.path), trashPreview });
    expect(await result("document_versions", { action: "list", path: "期中.chalklee" })).toMatchObject({ total: 1, versions: [{ id: "v1", label: "AI 修改前", questions: 3 }] });
    await result("question_basket", { action: "order", questions: [{ path: "期中.chalklee", questionId: "q2" }] });
    expect(ui).toHaveBeenLastCalledWith({ action: "basket", operation: "order", questions: [{ path: path.join(root, "期中.chalklee"), questionId: "q2" }] });
    await windowed.close();
  });
});
