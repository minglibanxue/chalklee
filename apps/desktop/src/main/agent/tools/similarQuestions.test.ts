import { mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_SIMILAR_BASKET_PATH, QUESTION_COLLECTION_FOLDER, questionCollectionDocumentName } from "../../../shared/questionBank/search";
import { scanWorkspace } from "../../workspace/files";
import { AgentWorkspaceService } from "../workspace";
import { QuestionBankIndex } from "../../questionBank/questionIndex";
import { DOCUMENT_TOOLS } from "./documentTools";
import { SIMILAR_QUESTION_TOOLS } from "./similarQuestions";
import type { ToolHost } from "./toolKit";

vi.mock("electron", () => ({ nativeImage: {} }));

const tool = SIMILAR_QUESTION_TOOLS[0];
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

function fakeHost(root = "/workspace"): ToolHost {
  return {
    root,
    surface: "assistant",
    documents: {
      info: vi.fn(async (candidate: string) => ({
        path: path.join(root, candidate),
        relativePath: candidate,
        name: path.basename(candidate),
        kind: "chalklee"
      }))
    } as never
  };
}

describe("similar_questions tool", () => {
  it("expands structured candidate questions with SVG graphics and returns panel details without editing any paper", async () => {
    const result = await tool.execute({
      source: { path: "期中测试.chalklee", questionId: "q3", label: "第 3 题" },
      questions: [
        {
          direction: "基础改编",
          question: {
            type: "question",
            kind: "choice",
            stem: ["已知 $x^2 - 5x + 6 = 0$，求两根之和。"],
            options: [{ label: "A", content: ["5"] }, { label: "B", content: ["6"] }],
            answer: ["A"],
            analysis: ["由韦达定理得 $x_1 + x_2 = 5$。"],
            difficulty: "easy",
            score: 3,
            tags: ["一元二次方程"]
          }
        },
        {
          direction: "跨学科改编",
          question: {
            kind: "solution",
            stem: [
              "如图，在电路中电阻 $R_1 = 2\\,\\Omega$，求等效电阻。",
              { type: "graphic", svg: "<svg viewBox=\"0 0 100 60\"><rect x=\"20\" y=\"20\" width=\"60\" height=\"20\" fill=\"none\" stroke=\"#000\"/></svg>", widthPercent: 45 }
            ],
            answer: ["$4\\,\\Omega$"],
            analysis: ["串联电阻直接相加。"],
            difficulty: "medium",
            score: 6,
            tags: ["跨学科", "电路"]
          }
        }
      ]
    }, fakeHost());

    const batch = result.details?.similarQuestions;
    expect(batch?.source).toMatchObject({ relativePath: "期中测试.chalklee", documentTitle: "期中测试", questionId: "q3", label: "第 3 题" });
    expect(batch?.questions).toHaveLength(2);
    expect(batch?.questions[0]).toMatchObject({ direction: "基础改编", type: "choice", difficulty: "easy", score: 3, tags: ["一元二次方程"], hasSolutions: true });
    expect(batch?.questions[1]).toMatchObject({ direction: "跨学科改编", type: "solution", difficulty: "medium", score: 6, hasSolutions: true });
    // Graphic SVG survives intact inside the candidate stem.
    const stem = (batch!.questions[1].node.content as any[]).find(part => part.type === "questionStem");
    expect(stem.content.some((block: any) => block.type === "graphic" && String(block.attrs?.svg).includes("<rect"))).toBe(true);
  });

  it("rejects non-question blocks", async () => {
    await expect(tool.execute({
      questions: [{ direction: "基础改编", question: { type: "paragraph", text: "不是题目" } }]
    }, fakeHost())).rejects.toThrow("必须是题目");
  });

  it("persists and resolves AI similar-question draft items in the workspace question basket", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "chalklee-similar-basket-"));
    tempDirs.push(dir);
    const result = await tool.execute({
      questions: [{
        direction: "情境改编",
        question: {
          type: "question",
          kind: "choice",
          stem: ["某新能源车匀速行驶 $120\\text{ km}$ 用时 $2\\text{ h}$，速度为多少？"],
          options: [{ label: "A", content: ["60 km/h"] }, { label: "B", content: ["80 km/h"] }],
          answer: ["A"],
          difficulty: "easy",
          score: 4
        }
      }]
    }, fakeHost(dir));
    const candidate = result.details!.similarQuestions!.questions[0];

    const index = new QuestionBankIndex();
    await index.open(dir, (await scanWorkspace(dir)).root);
    const written = await index.writeBasket([{
      relativePath: AI_SIMILAR_BASKET_PATH,
      questionId: candidate.id,
      contentHash: "placeholder",
      addedAt: 1000,
      insertedInto: [],
      draft: {
        node: candidate.node,
        sourceLabel: "AI 相似题 · 情境改编",
        origin: { relativePath: "期中测试.chalklee", questionId: "q3" }
      }
    }]);
    expect(written).toHaveLength(1);
    expect(written[0]).toMatchObject({
      relativePath: AI_SIMILAR_BASKET_PATH,
      questionId: candidate.id,
      status: "ready",
      entry: { type: "choice", score: 4, difficulty: "easy", documentTitle: "AI 相似题 · 情境改编" }
    });
    expect(written[0].entry?.stem).toContain("新能源车");

    // Reopening the workspace reloads the staged draft item intact.
    const reopened = new QuestionBankIndex();
    await reopened.open(dir, (await scanWorkspace(dir)).root);
    const reloaded = await reopened.readBasket();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0]).toMatchObject({ status: "ready", draft: { sourceLabel: "AI 相似题 · 情境改编" } });
    expect(reloaded[0].entry?.score).toBe(4);
  });

  it("keeps the card's slot and reminder so a revised question replaces its card", async () => {
    const result = await tool.execute({
      questions: [
        { direction: "跨学科改编", slot: 2, note: "  请核对配图  ", question: { type: "question", kind: "solution", stem: ["换成整数解的新题"], answer: ["3"] } },
        { direction: "情境改编", slot: 0, question: { type: "question", kind: "solution", stem: ["没有合法序号的题"], answer: ["1"] } }
      ]
    }, fakeHost());
    const [revised, appended] = result.details!.similarQuestions!.questions;
    expect(revised).toMatchObject({ slot: 2, note: "请核对配图" });
    expect(revised.node.content).not.toContainEqual(expect.objectContaining({ type: "slot" }));
    expect(appended.slot).toBeUndefined();
    expect(appended.note).toBeUndefined();
  });

  it("keeps questions in this month's 收录题目 document, keeping their IDs, without overwriting or guessing a year", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-similar-bank-")));
    tempDirs.push(dir);
    const result = await tool.execute({
      questions: [
        { direction: "基础改编", question: { type: "question", kind: "choice", stem: ["第一道相似题 $x+1=2$"], options: [{ label: "A", content: ["1"] }], answer: ["A"] } },
        { direction: "跨学科改编", question: { type: "question", kind: "solution", stem: ["第二道跨学科题：求压强。"], answer: ["$100\\text{ Pa}$"] } }
      ]
    }, fakeHost(dir));
    const [first, second] = result.details!.similarQuestions!.questions;
    const documents = new AgentWorkspaceService({ workspace: async () => dir, editorUrl: () => "", changed: () => undefined });
    const month = `${QUESTION_COLLECTION_FOLDER}/${questionCollectionDocumentName()}.chalklee`;

    const saved1 = await documents.collectQuestionNode(first.node);
    expect(saved1).toMatchObject({ relativePath: month, documentTitle: questionCollectionDocumentName(), questionId: first.id });
    const saved2 = await documents.collectQuestionNode(second.node);
    expect(saved2).toMatchObject({ path: saved1.path, questionId: second.id });
    // The same card kept twice gets a fresh ID instead of clashing with the first copy.
    const again = await documents.collectQuestionNode(first.node);
    expect(again.path).toBe(saved1.path);
    expect(again.questionId).not.toBe(first.id);

    const index = new QuestionBankIndex();
    await index.open(dir, (await scanWorkspace(dir)).root);
    expect((await index.search({ query: "" })).total).toBe(3);
    expect((await index.search({ query: "跨学科" })).items[0].documentTitle).toBe(questionCollectionDocumentName());
    // The month in the file name is when the questions were kept, not their year.
    expect((await index.search({ query: "", year: new Date().getFullYear() })).total).toBe(0);
    expect(index.locate([first.id, second.id, "missing"]).map(item => item.relativePath)).toEqual([month, month]);
  });

  it("stores content_insert blocks in the collection when asked to collect", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-collect-")));
    tempDirs.push(dir);
    const documents = new AgentWorkspaceService({ workspace: async () => dir, editorUrl: () => "", changed: () => undefined });
    const insert = DOCUMENT_TOOLS.find(candidate => candidate.name === "content_insert")!;
    const host = { root: dir, surface: "assistant", documents } as unknown as ToolHost;
    const question = { type: "question", kind: "solution", stem: ["截图里的题"], answer: ["2"], tags: ["初三", "2024"] };
    await insert.execute({ collect: true, blocks: [question] }, host);
    await insert.execute({ collect: true, blocks: [{ ...question, stem: ["第二张截图的题"] }] }, host);
    await expect(insert.execute({ collect: true, path: "别处.chalklee", blocks: [question] }, host)).rejects.toThrow("collect");
    await expect(insert.execute({ blocks: [question] }, host)).rejects.toThrow("path");

    const index = new QuestionBankIndex();
    await index.open(dir, (await scanWorkspace(dir)).root);
    const kept = await index.search({ query: "" });
    expect(kept.total).toBe(2);
    expect(kept.items.every(item => item.relativePath === `${QUESTION_COLLECTION_FOLDER}/${questionCollectionDocumentName()}.chalklee`)).toBe(true);
    // A question's own year tag still counts.
    expect((await index.search({ query: "", year: 2024 })).total).toBe(2);
  });
});
