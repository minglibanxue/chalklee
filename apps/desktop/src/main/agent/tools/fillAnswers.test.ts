import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChalkLeeArchive, readChalkLeeArchive, type ChalkLeeDocument, type ChalkLeeQuestionNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { assignDuplicateGroups, extractQuestionBankEntries, indexQuestionBankEntry, searchQuestionBank } from "../../../shared/questionBank/search";
import { AgentWorkspaceService } from "../workspace";
import type { ToolHost } from "./toolKit";

const runImportAgent = vi.hoisted(() => vi.fn());
vi.mock("../../conversion/model", () => ({ runImportAgent }));

const { FILL_ANSWER_TOOLS, fillAnswersConfirmation, planFillAnswers } = await import("./fillAnswers");

const paragraph = (id: string, text: string) => ({ type: "paragraph" as const, attrs: { id }, content: [{ type: "text" as const, text }] });
const question = (id: string, stem: string, extra: unknown[] = []): ChalkLeeQuestionNode => ({
  type: "question",
  attrs: { id, number: { mode: "auto" } },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [paragraph(`${id}_p`, stem)] }, ...extra]
}) as ChalkLeeQuestionNode;
const answerNode = (id: string, text: string) => ({ type: "questionAnswer", attrs: { id: `${id}_ans` }, content: [paragraph(`${id}_ap`, text)] });

let root: string, service: AgentWorkspaceService;
const fileOf = (name: string) => path.join(root, `${name}.chalklee`);
async function writePaper(name: string, ...questions: ChalkLeeQuestionNode[]) {
  const document: ChalkLeeDocument = createEmptyChalkLeeDocument(name);
  document.content.content = questions;
  await writeFile(fileOf(name), await createChalkLeeArchive(document));
}
async function readPaper(name: string) {
  return (await readChalkLeeArchive(await readFile(fileOf(name)))).document;
}

async function buildHost(names: string[], onProgress?: (text: string | null) => void): Promise<ToolHost> {
  const indexed = (await Promise.all(names.map(async name => {
    const doc = await readPaper(name);
    return extractQuestionBankEntries(doc, { path: fileOf(name), relativePath: `${name}.chalklee`, documentTitle: name }).map(indexQuestionBankEntry);
  }))).flat();
  assignDuplicateGroups(indexed);
  return {
    surface: "assistant",
    root,
    documents: service,
    fillCredentials: async () => ({ baseUrl: "", model: "m", apiKey: "k" }),
    progress: onProgress,
    app: {
      ui: vi.fn(),
      searchQuestions: request => searchQuestionBank(indexed, request, {
        root, revision: 1, status: { state: "ready", indexedDocuments: names.length, totalDocuments: names.length, questionCount: indexed.length, failedDocuments: 0 }
      }),
      questionCopies: async (filePath, questionId) => {
        const key = `${filePath}\u0000${questionId}`;
        const hit = indexed.find(item => item.key === key);
        if (!hit) return [];
        return indexed.filter(item => item.duplicateGroup === hit.duplicateGroup).map(item => ({ path: item.path, questionId: item.questionId }));
      },
      startConversion: vi.fn(),
      conversions: () => [],
      conversionAction: vi.fn(),
      tags: { tree: vi.fn(), writeTree: vi.fn(), documentsWith: vi.fn() }
    }
  };
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-fill-answers-")));
  service = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn(), editGroup: "run-1" });
  runImportAgent.mockReset();
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("question_fill_answers tool", () => {
  const tool = FILL_ANSWER_TOOLS[0];

  it("limits a regional plan to the chosen city and refuses an invalid region", async () => {
    await writePaper("宁波中考", question("a", "解方程"));
    await writePaper("杭州中考", question("b", "画出函数的图象"));
    const host = await buildHost(["宁波中考", "杭州中考"]);
    const plan = await planFillAnswers({ region: "浙江/宁波" }, host);
    expect(plan.files.map(file => file.path)).toEqual([fileOf("宁波中考")]);
    await expect(planFillAnswers({ region: "江苏/宁波" }, host)).rejects.toThrow("地区无效");
    await expect(planFillAnswers({ path: "杭州中考.chalklee", region: "浙江/宁波" }, host)).rejects.toThrow("请勿同时指定");
  });

  it("fills missing answers from library filters, syncs to empty copies, reports progress, and undoes the whole batch", async () => {
    const sharedStem = "已知抛物线开口向上且经过原点和点 A 求其对称轴方程";
    await writePaper("甲", question("a1", sharedStem), question("a2", "已有答案的题目", [answerNode("a2", "C")]));
    await writePaper("乙", question("b1", sharedStem));

    runImportAgent.mockImplementation(async (_cred, input) => {
      const items = JSON.parse(input).questions.flatMap((unit: any) => unit.items);
      return JSON.stringify({ answers: items.map((item: any) => ({ id: item.id, answer: "x = 1", analysis: "由对称性可得" })) });
    });

    const progress: Array<string | null> = [];
    const host = await buildHost(["甲", "乙"], value => progress.push(value));
    const result = await tool.execute({ solution: "missing-answer", part: "both" }, host);

    expect(result.value).toMatchObject({ answered: 1, syncedCopies: 1, papers: 2 });
    expect(progress[0]).toContain("正在补答案与解析");
    expect(progress.at(-1)).toBeNull();

    // Both copies receive the AI-marked answer and analysis; untouched question keeps original answer.
    for (const [name, id] of [["甲", "a1"], ["乙", "b1"]] as const) {
      const doc = await readPaper(name);
      const q = doc.content.content.find((node: any) => node.attrs?.id === id) as any;
      expect(q.content.filter((part: any) => part.type === "questionAnswer" || part.type === "questionAnalysis").map((part: any) => [part.type, part.attrs.origin])).toEqual([
        ["questionAnswer", "ai"], ["questionAnalysis", "ai"]
      ]);
    }
    const untouched = (await readPaper("甲")).content.content.find((node: any) => node.attrs?.id === "a2") as any;
    expect(untouched.content.filter((part: any) => part.type === "questionAnalysis")).toEqual([]);

    // Undoing the assistant run restores both papers.
    expect(service.editedDocuments().sort()).toEqual(["甲.chalklee", "乙.chalklee"].sort());
    const undone = await service.undoRunEdits();
    expect(undone.restored.sort()).toEqual(["甲.chalklee", "乙.chalklee"].sort());
    for (const [name, id] of [["甲", "a1"], ["乙", "b1"]] as const) {
      const doc = await readPaper(name);
      const q = doc.content.content.find((node: any) => node.attrs?.id === id) as any;
      expect(q.content.filter((part: any) => part.type === "questionAnswer" || part.type === "questionAnalysis")).toEqual([]);
    }
  });

  it("asks confirmation only past the threshold or across multiple documents", async () => {
    await writePaper("小卷", question("q1", "题目一"), question("q2", "题目二"));
    await writePaper("大卷", ...Array.from({ length: 12 }, (_, index) => question(`b${index + 1}`, `大卷第 ${index + 1} 题`)));
    const host = await buildHost(["小卷", "大卷"]);

    expect(fillAnswersConfirmation(await planFillAnswers({ path: "小卷.chalklee", part: "both" }, host))).toBeNull();
    const bigConfirm = fillAnswersConfirmation(await planFillAnswers({ path: "大卷.chalklee", part: "answer" }, host));
    expect(bigConfirm).toMatchObject({ title: "给 12 道题补答案", action: "开始补全", tone: "primary" });
    const multiConfirm = fillAnswersConfirmation(await planFillAnswers({ questions: [{ path: "小卷.chalklee", questionId: "q1" }, { path: "大卷.chalklee", questionId: "b1" }], part: "both" }, host));
    expect(multiConfirm?.title).toBe("给 2 道题补答案与解析");
  });

  it("keeps already saved papers when stopped mid-batch", async () => {
    await writePaper("第一份", question("p1", "第一份的题"));
    await writePaper("第二份", question("p2", "第二份的题"));
    const controller = new AbortController();
    runImportAgent.mockImplementationOnce(async () => {
      controller.abort();
      return JSON.stringify({ answers: [{ id: "q1", answer: "A", analysis: "解析" }] });
    });

    const host = await buildHost(["第一份", "第二份"]);
    const result = await tool.execute({
      questions: [{ path: "第一份.chalklee", questionId: "p1" }, { path: "第二份.chalklee", questionId: "p2" }],
      part: "both"
    }, host, controller.signal);

    expect(result.value).toMatchObject({ answered: 1, papers: 1, stopped: true });
    const first = (await readPaper("第一份")).content.content[0] as any;
    const second = (await readPaper("第二份")).content.content[0] as any;
    expect(first.content.some((part: any) => part.type === "questionAnswer")).toBe(true);
    expect(second.content.some((part: any) => part.type === "questionAnswer")).toBe(false);
  });

  it("reuses exact-face non-AI answers from other copies before calling the model, without reusing AI copies", async () => {
    const analysisNode = (id: string, text: string, origin?: string) => ({
      type: "questionAnalysis", attrs: { id: `${id}_ana`, ...(origin ? { origin } : {}) }, content: [paragraph(`${id}_anp`, text)]
    });
    const aiAnswerNode = (id: string, text: string) => ({
      type: "questionAnswer", attrs: { id: `${id}_ans`, origin: "ai" }, content: [paragraph(`${id}_ap`, text)]
    });
    const stemFull = "若二次函数图像顶点在原点且经过点二四求解析式";
    const stemAnsOnly = "已知等腰三角形顶角为八十度求底角度数";
    const stemAiOnly = "已知反比例函数经过点三二求比例系数";

    await writePaper("真题",
      question("o1", stemFull, [answerNode("o1", "y = x^2"), analysisNode("o1", "代入点可得")]),
      question("o2", stemAnsOnly, [answerNode("o2", "50°")]),
      question("o3", stemAiOnly, [aiAnswerNode("o3", "k = 6"), analysisNode("o3", "AI 解析", "ai")])
    );
    await writePaper("空白周测",
      question("b1", stemFull),
      question("b2", stemAnsOnly),
      question("b3", stemAiOnly)
    );

    let sentPayload: any;
    runImportAgent.mockImplementationOnce(async (_cred, input) => {
      sentPayload = JSON.parse(input);
      const items = sentPayload.questions.flatMap((unit: any) => unit.items);
      return JSON.stringify({
        answers: items.map((item: any) => ({
          id: item.id,
          ...(item.needs.includes("answer") ? { answer: "k = 6" } : {}),
          analysis: item.existingAnswer ? `围绕 ${item.existingAnswer} 的解析` : "AI 补的解析"
        }))
      });
    });

    const host = await buildHost(["真题", "空白周测"]);
    const result = await tool.execute({ path: "空白周测.chalklee", part: "both" }, host);

    // b1 fully reused (0 model calls for it), b2 reused answer + AI filled analysis (also synced to 真题's empty analysis), b3 AI filled both.
    expect(result.value).toMatchObject({ reused: 2, reusedFrom: ["真题"], answered: 2, syncedCopies: 1, papers: 2 });
    expect(runImportAgent).toHaveBeenCalledTimes(1);
    const sentItems = sentPayload.questions.flatMap((unit: any) => unit.items);
    expect(sentItems).toHaveLength(2);
    expect(sentItems[0]).toMatchObject({ existingAnswer: "50°", needs: ["analysis"] });
    expect(sentItems[1]).toMatchObject({ needs: ["answer", "analysis"] });

    const doc = await readPaper("空白周测");
    const originsOf = (paperDoc: ChalkLeeDocument, id: string) => (paperDoc.content.content.find((node: any) => node.attrs?.id === id) as any).content
      .filter((part: any) => part.type === "questionAnswer" || part.type === "questionAnalysis")
      .map((part: any) => [part.type, part.attrs?.origin]);
    // b1: reused human answer & analysis -> no AI mark.
    expect(originsOf(doc, "b1")).toEqual([["questionAnswer", undefined], ["questionAnalysis", undefined]]);
    // b2: reused human answer (no AI mark) + AI-filled analysis (AI mark).
    expect(originsOf(doc, "b2")).toEqual([["questionAnswer", undefined], ["questionAnalysis", "ai"]]);
    // b3: AI-filled both.
    expect(originsOf(doc, "b3")).toEqual([["questionAnswer", "ai"], ["questionAnalysis", "ai"]]);
    // 真题's o2 kept its human answer and received the synced AI analysis; o1 stayed untouched.
    const originalDoc = await readPaper("真题");
    expect(originsOf(originalDoc, "o1")).toEqual([["questionAnswer", undefined], ["questionAnalysis", undefined]]);
    expect(originsOf(originalDoc, "o2")).toEqual([["questionAnswer", undefined], ["questionAnalysis", "ai"]]);

    // When every question can be reused from existing copies, no API credentials are needed at all.
    await writePaper("纯复用卷", question("r1", stemFull));
    const noModelHost = await buildHost(["真题", "纯复用卷"]);
    noModelHost.fillCredentials = async () => null;
    const freeResult = await tool.execute({ path: "纯复用卷.chalklee", part: "both" }, noModelHost);
    expect(freeResult.value).toMatchObject({ reused: 1, answered: 0, papers: 1 });
    expect(runImportAgent).toHaveBeenCalledTimes(1);
  });
});
