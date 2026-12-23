import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readChalkLeeArchive, type ChalkLeeDocument } from "@chalklee/format";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { QuestionTagTree } from "../../shared/questionBank/tagTree";
import type { TaggingPreferences } from "../../shared/questionBank/taggingScope";
import { questionPaperCourse, questionPaperTypeCourse } from "../../shared/questionBank/search";
import { PRESET_COURSES as ALL_COURSES } from "../../shared/questionBank/tagPresets/presetCourses";

const runImportAgent = vi.hoisted(() => vi.fn());
vi.mock("./model", () => ({ runImportAgent, IMPORT_PROMPT_VERSION: "test", PDF_IMPORT_SYSTEM_PROMPT: "pdf" }));
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: vi.fn() } }));
vi.mock("../../shared/questionBank/tagPresets/tagPresets", () => ({
  PRESET_COURSES: [
    { id: "初中数学", stage: "初中", subject: "数学" }, { id: "初中道德与法治", stage: "初中", subject: "道德与法治" },
    { id: "高中思想政治", stage: "高中", subject: "思想政治" },
    { id: "高中数学", stage: "高中", subject: "数学" }, { id: "初中英语", stage: "初中", subject: "英语" }
  ],
  loadPresetCourse: async () => ({ knowledge: [["数与式", [["实数", ["平方根", "立方根"]], "代数式"]], ["函数", ["一次函数", "反比例函数"]]],
    textbooks: [{ version: "人教版", volume: "八年级上册", tree: [["第十六章 整式的乘法", [["16.1 幂的运算", ["16.1.1 同底数幂的乘法", "16.1.2 幂的乘方与积的乘方"]]]]] }] })
}));

const { applyExternalConversionTags, conversionTaggingRequest, taggingNames, COURSE_PROMPT, knowledgeVocabulary, parseTaggingReply, placeConversionTags, placeKnowledgeTags, setConversionTagStore, startEarlyTagging, tagChooser, tagCleaner, tagConvertedQuestions } = await import("./tagging");
const { saveImportDocument } = await import("./documentImport");
const { makeDocument } = await import("./replyBlocks");

const text = (value: string) => ({ type: "text", text: value });
const question = (id: string, stem: string, tags?: string[]) => ({
  type: "question", attrs: { id, kind: "fill-blank", number: { mode: "auto" }, ...(tags ? { tags } : {}) },
  content: [{ type: "questionStem", attrs: { id: `${id}_stem` }, content: [{ type: "paragraph", attrs: { id: `${id}_p` }, content: [text(stem)] }] }]
});
function paper(title: string, content: unknown[]): ChalkLeeDocument {
  const document = createEmptyChalkLeeDocument(title);
  document.content.content = content as ChalkLeeDocument["content"]["content"];
  return document;
}
const credentials = { baseUrl: "https://example.test", model: "m", apiKey: "k" };
const noSupplement = { preferences: { onlyExisting: false, presets: [], supplementKnowledge: false } };
const names = (node: any): unknown => typeof node === "string" ? node : [node.name, node.children.map(names)];

function memoryStore(tree: QuestionTagTree, used: string[] = [], options: { preferences?: TaggingPreferences } = {}) {
  const state = { tree };
  setConversionTagStore({ read: async () => ({ tree: state.tree, used, preferences: options.preferences }), update: async (_root, change) => { state.tree = change(state.tree); } });
  return state;
}

afterEach(() => { setConversionTagStore(null); runImportAgent.mockReset(); });

describe("conversion course", () => {
  it("recognizes formal university entrance titles and spaced subject captions", () => {
    const document = paper("全国卷", [
      { type: "heading", attrs: { id: "title", level: 1 }, content: [text("2026年普通高等学校招生全国统一考试")] },
      { type: "paragraph", content: [text("数 学")] }, question("q1", "求函数值")
    ]);
    expect(questionPaperCourse(document, "原稿.pdf")?.id).toBe("高中数学");
    expect(questionPaperCourse(paper("初二连词", [question("q1", "and")]), "english/练习.doc")?.id).toBe("初中英语");
  });
  it("uses the printed exam title before conflicting download names and folders", () => {
    const document = paper("高考数学原卷", [{ type: "heading", attrs: { id: "title", level: 1 }, content: [text("2024年初中毕业数学试卷")] }, question("q1", "求平方根")]);
    expect(questionPaperCourse(document, "高考/高中/数学.docx")?.id).toBe("初中数学");
  });
  it("reads the subject and stage from the title and path", () => {
    expect(questionPaperCourse(paper("2025年九年级数学期中试卷", []), "数学/期中.pdf")?.id).toBe("初中数学");
    expect(questionPaperCourse(paper("期中试卷", []), "初二/政治/期中.pdf")?.id).toBe("初中道德与法治");
    expect(questionPaperCourse(paper("高考政治模拟", []), "模拟.pdf")?.id).toBe("高中思想政治");
  });
  it("does not take a subject from a word list's blanks, as 历史悠久____ in an English handout", () => {
    const document = paper("初二英语", [
      { type: "heading", attrs: { id: "u1", level: 2 }, content: [text("Unit 1 look it up")] },
      { type: "paragraph", attrs: { id: "w1" }, content: [text("灭绝____一种____通识教育____")] },
      { type: "paragraph", attrs: { id: "w2" }, content: [text("历史悠久"), { type: "blank", attrs: { id: "b1", widthPt: 40 } }, text("与...相似"), { type: "blank", attrs: { id: "b2", widthPt: 40 } }] },
      question("q1", "dinosaur")
    ]);
    expect(questionPaperCourse(document, "试题/english/初二英语.chalklee")?.id).toBe("初中英语");
    // The first opening line naming one subject says it, though lines below mention another.
    const list = paper("Unit 1 知识清单", [
      { type: "paragraph", attrs: { id: "o1" }, content: [text("沪教版英语 八年级上册")] },
      { type: "paragraph", attrs: { id: "o2" }, content: [text("学习目标：了解百科全书里的历史、艺术和自然知识。")] }
    ]);
    expect(questionPaperCourse(list, "知识清单.chalklee")?.id).toBe("初中英语");
    // A paper's head asking for names still says what the paper is.
    expect(questionPaperCourse(paper("期中", [{ type: "paragraph", attrs: { id: "h" }, content: [text("八年级数学试卷 班级____ 姓名____")] }, question("q1", "计算")]), "期中.pdf")?.id).toBe("初中数学");
  });

  it("gives none when the subject or stage is unclear", () => {
    expect(questionPaperCourse(paper("七年级期中试卷", []), "期中.pdf")).toBeNull();
    expect(questionPaperCourse(paper("数学练习", []), "练习.pdf")).toBeNull();
  });

  it("takes the stage from a subject set on the paper when its text names none", () => {
    const document = paper("函数-1-一次函数", []);
    document.metadata.subject = "初中数学";
    expect(questionPaperCourse(document, "函数.docx")?.id).toBe("初中数学");
    expect(questionPaperTypeCourse(document, "函数.docx")).toBe("初中数学");
  });

  it("takes the subject set on the paper over what it names, and offers a subject's types when the stage is unclear", () => {
    const set = (title: string, subject: string) => { const document = paper(title, []); document.metadata.subject = subject; return document; };
    expect(questionPaperCourse(set("九年级数学期中试卷", "物理"), "期中.pdf")?.id).toBe("初中物理");
    expect(questionPaperCourse(set("八下期中完形填空专项", "英语"), "专项.pdf")?.id).toBe("初中英语");
    expect(questionPaperCourse(set("高二期中", "高二政治"), "期中.pdf")?.id).toBe("高中思想政治");
    expect(questionPaperTypeCourse(paper("数学天津卷", []), "卷.pdf")).toBe("数学");
    expect(questionPaperTypeCourse(set("函数-1-一次函数", "数学"), "函数.pdf")).toBe("数学");
    expect(questionPaperTypeCourse(paper("七年级期中试卷", []), "期中.pdf")).toBeNull();
  });
});

describe("tagging reply", () => {
  it("keeps up to five clean tags for questions of this paper", () => {
    const tags = parseTaggingReply('好的 {"tags":{"q1":["一次函数"," 一次函数 ","九年级","2024","选择题","函数图像","平方根","立方根","实数","数轴"],"q9":["实数"],"q2":[]}} 以上是标签 {"note":"无"}', new Set(["q1", "q2"]));
    expect([...tags.tags]).toEqual([["q1", ["一次函数", "函数图像", "平方根", "立方根", "实数"]]]);
  });

  it("keeps only the tags offered, written as offered", () => {
    const choose = tagChooser(["函数的图像", "16.1.1 同底数幂的乘法"]);
    const tags = parseTaggingReply('{"tags":{"q1":["函数的图像","16.1.1同底数幂的乘法","16.1 幂的运算","自拟的考点"]}}', new Set(["q1"]), tag => tag, choose);
    expect(tags.tags.get("q1")).toEqual(["函数的图像", "16.1.1 同底数幂的乘法"]);
  });

  it("turns a tag written as a path into its own name, unless the teacher keeps that name", () => {
    const clean = tagCleaner(new Set(["比例：正比例"]));
    const tags = parseTaggingReply('{"tags":{"q1":["词汇/词汇辨析：形容词辨析","比例：正比例","函数 › 一次函数"]}}', new Set(["q1"]), clean);
    expect(tags.tags.get("q1")).toEqual(["形容词辨析", "比例：正比例", "一次函数"]);
  });
});

describe("types and difficulty", () => {
  it("reads a reply that has a row to each question", () => {
    const reply = parseTaggingReply('{"q1":["单选题","hard","一次函数","平方根"],"q2":["","medium"],"q3":["填空题","",["实数"],"q9":["填空题","easy"]}', new Set(["q1", "q2", "q3"]));
    expect([...reply.types]).toEqual([["q1", "单选题"], ["q3", "填空题"]]);
    expect([...reply.difficulty]).toEqual([["q1", "hard"], ["q2", "medium"]]);
    expect([...reply.tags]).toEqual([["q1", ["一次函数", "平方根"]], ["q3", ["实数"]]]);
  });

  it("keeps a type and a known difficulty for questions of this paper", () => {
    const reply = parseTaggingReply('{"types":{"q1":" 单词拼写 ","q2":"","q9":"翻译"},"difficulty":{"q1":"hard","q2":"很难","q9":"easy"},"tags":{}}', new Set(["q1", "q2"]));
    expect([...reply.types]).toEqual([["q1", "单词拼写"]]);
    expect([...reply.difficulty]).toEqual([["q1", "hard"]]);
  });

  it("asks for types only where the paper tells none, and writes those its subject shows", async () => {
    memoryStore({ groups: [], tags: [] });
    const heading = { type: "heading", attrs: { id: "h1", level: 2 }, content: [text("一、单项选择")] };
    const document = paper("七年级英语练习", [
      question("q1", "根据首字母写单词：b____"), question("q2", "Write a sentence"), question("q3", "翻译句子"), question("q4", "写出反义词"),
      heading, question("q5", "What ____ you do?"), { ...question("q6", "He ____ a book."), attrs: { ...question("q6", "").attrs, difficulty: "easy" } }
    ]);
    runImportAgent.mockResolvedValue(JSON.stringify({
      types: { q1: "单词拼写", q2: "实验题", q3: "翻译", q4: "填空题", q5: "完成句子" },
      difficulty: { q1: "fairly-easy", q5: "medium", q6: "hard" }, tags: {}
    }));
    const result = await tagConvertedQuestions("/w", document, "english/练习.doc", credentials, new AbortController().signal);
    const request = JSON.parse(runImportAgent.mock.calls[0][1]), asked = runImportAgent.mock.calls.flatMap(call => JSON.parse(call[1]).questions);
    expect(request.questionTypes).toContain("单词拼写");
    expect(asked.map((q: any) => q.type ?? null)).toEqual([null, null, null, null, "单项选择", "单项选择"]);
    expect(asked[5].difficulty).toBe("easy");
    const attrs = (id: string) => (document.content.content as any[]).find(node => node.attrs?.id === id).attrs;
    // 实验题 and 填空题 are no types of 初中英语; q5 is under a heading that names one.
    expect(["q1", "q2", "q3", "q4", "q5"].map(id => attrs(id).typeName ?? null)).toEqual(["单词拼写", null, "翻译", null, null]);
    expect(["q1", "q5", "q6"].map(id => attrs(id).difficulty)).toEqual(["fairly-easy", "medium", "easy"]);
    expect(result).toMatchObject({ typed: 2, rated: 2, tagged: 0 });
  });

  it("asks which of a 选择题 section's questions have several correct choices, and tells each apart", async () => {
    memoryStore({ groups: [], tags: [] });
    const choice = (id: string, stem: string, answer = "") => ({ ...question(id, stem), attrs: { id, number: { mode: "auto" } }, content: [
      ...question(id, stem).content,
      { type: "optionGroup", attrs: { id: `${id}_o` }, content: ["A", "B", "C", "D"].map(label => ({ type: "option", attrs: { id: `${id}_${label}`, label }, content: [{ type: "paragraph", attrs: { id: `${id}_${label}p` }, content: [text(label)] }] })) },
      ...(answer ? [{ type: "questionAnswer", attrs: { id: `${id}_a` }, content: [{ type: "paragraph", attrs: { id: `${id}_ap` }, content: [text(answer)] }] }] : [])
    ] });
    const heading = (id: string, words: string) => ({ type: "heading", attrs: { id, level: 2 }, content: [text(words)] });
    const document = paper("高三数学练习", [
      heading("h1", "一、选择题（每题5分）"), choice("q1", "集合的交集是（　　）"), choice("q2", "下列说法正确的有（　　）"), choice("q3", "下列说法正确的是（　　）", "AC"),
      heading("h2", "二、选择题：在每小题给出的选项中，有多项符合题目要求"), choice("q4", "函数的性质")
    ]);
    runImportAgent.mockResolvedValue(JSON.stringify({ types: { q1: "单选题", q2: "多选题", q3: "单选题", q4: "单选题" }, difficulty: {}, tags: {} }));
    await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    const [, input, , , prompt] = runImportAgent.mock.calls[0], request = JSON.parse(input);
    expect(prompt).toContain("“单选题”和“多选题”");
    expect(request.questionTypes).not.toContain("选择题");
    expect(request.questions.map((q: any) => q.type)).toEqual(["选择题", "选择题", "多选题", "多选题"]);
    // Two are told by the answer and by the section; the paper's word stands over the model's.
    expect(["q1", "q2", "q3", "q4"].map(id => (document.content.content as any[]).find(node => node.attrs?.id === id).attrs.typeName ?? null)).toEqual(["单选题", "多选题", null, null]);
  });
});

describe("tagging converted questions", () => {
  it("discards a late suggestion when the teacher disables supplementation during conversion", async () => {
    const tree = { groups: [], tags: [] };
    memoryStore(tree);
    const document = paper("七年级数学练习", [question("q1", "求平方根", ["旧标签"])]);
    runImportAgent.mockImplementationOnce(async () => {
      memoryStore(tree, [], noSupplement);
      return JSON.stringify({ tags: { q1: ["平方根"] }, difficulty: { q1: "easy" } });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    expect(result).toMatchObject({ tagged: 0, knowledgeTags: [], rated: 1 });
    expect(document.content.content[0]).toMatchObject({ attrs: { tags: ["旧标签"], difficulty: "easy" } });
  });

  it("tags independent batches concurrently while preserving every question and deterministic group choices", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 121 }, (_, i) => question(`q${i}`, "求平方根", ["老师标签"])));
    let active = 0, maximum = 0;
    runImportAgent.mockImplementation(async (_credentials, input) => {
      active++; maximum = Math.max(maximum, active);
      const batch = JSON.parse(input).questions;
      await new Promise(resolve => setTimeout(resolve, batch[0].id === "q1" ? 15 : 1));
      active--;
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    expect(maximum).toBe(6);
    expect(result?.tagged).toBe(121);
    expect(document.content.content.every(node => (node.type === "question" || node.type === "questionGroup") && JSON.stringify(node.attrs?.tags) === JSON.stringify(["老师标签", "平方根"]))).toBe(true);
    expect(result?.knowledgeTags).toEqual(["平方根"]);
  });
  it("asks DeepSeek for eight batches at a time, each started as one ends, with the same tags and groups", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 601 }, (_, i) => question(`q${i}`, "求平方根", ["老师标签"])));
    let active = 0, maximum = 0;
    runImportAgent.mockImplementation(async (_credentials, input) => {
      active++; maximum = Math.max(maximum, active);
      const batch = JSON.parse(input).questions;
      // The first batch is slow: the others do not wait for it.
      await new Promise(resolve => setTimeout(resolve, batch[0].id === "q1" ? 40 : 1));
      active--;
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", { ...credentials, baseUrl: "https://api.deepseek.com/v1" }, new AbortController().signal);
    expect(maximum).toBe(8);
    expect(runImportAgent).toHaveBeenCalledTimes(16);
    expect(result?.tagged).toBe(601);
    expect(result?.knowledgeTags).toEqual(["平方根"]);
  });

  it("shares a paper among the requests sent at once, so no one reply holds up the rest", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 47 }, (_, i) => question(`q${i}`, "求平方根")));
    const sizes: number[] = [];
    runImportAgent.mockImplementation(async (_credentials, input) => {
      const batch = JSON.parse(input).questions;
      sizes.push(batch.length);
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    expect((await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal))?.tagged).toBe(47);
    expect(sizes.sort((a, b) => b - a)).toEqual([8, 8, 8, 8, 8, 7]);
    // A short paper is not split into requests that are mostly overhead.
    sizes.length = 0;
    await tagConvertedQuestions("/w", paper("九年级数学练习", Array.from({ length: 12 }, (_, i) => question(`p${i}`, "求平方根"))), "练习.doc", credentials, new AbortController().signal);
    expect(sizes.sort((a, b) => b - a)).toEqual([5, 5, 2]);
  });

  it("leaves the document untouched when a concurrent tag batch fails", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 81 }, (_, i) => question(`q${i}`, "求平方根")));
    const before = structuredClone(document);
    let settled = 0;
    runImportAgent.mockImplementation(async (_credentials, input) => {
      const batch = JSON.parse(input).questions;
      // Asked again once; a batch that fails twice leaves the paper untagged.
      if (batch.some((q: any) => q.id === "q50")) throw new Error("service unavailable");
      await new Promise(resolve => setTimeout(resolve, 1)); settled++;
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    await expect(tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal)).rejects.toThrow("service unavailable");
    expect(settled).toBe(5);
    expect(document).toEqual(before);
  });
  it("asks again for a batch that takes far longer than the paper's others, however slow the model is", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 121 }, (_, i) => question(`q${i}`, "求平方根")));
    const late: boolean[] = [];
    let stalled = 0;
    runImportAgent.mockImplementation(async (used, input) => {
      const batch = JSON.parse(input).questions;
      // The second batch stalls the first time it is asked. Nothing has come back yet to say how long a request takes.
      if (batch[0].id === "q22" && !stalled++) {
        late.push(used.isLate(600_000));
        await new Promise(resolve => setTimeout(resolve, 40));
        // The others took some milliseconds: late only after half a minute.
        late.push(used.isLate(29_000), used.isLate(31_000));
        throw new Error("aborted");
      }
      await new Promise(resolve => setTimeout(resolve, 5));
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    expect(late).toEqual([false, false, true]);
    expect(stalled).toBe(2);
    expect(result?.tagged).toBe(121);
  });
  it("gives a slow model's requests several times as long as its others took", async () => {
    memoryStore({ groups: [], tags: [] });
    let clock = 0, begun = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const document = paper("九年级数学练习", Array.from({ length: 241 }, (_, i) => question(`q${i}`, "求平方根")));
      const late: boolean[] = [];
      let allBegun = () => {};
      const together = new Promise<void>(resolve => { allBegun = resolve; });
      runImportAgent.mockImplementation(async (used, input) => {
        const batch = JSON.parse(input).questions;
        // The first six are asked together, and each takes 40 seconds.
        if (batch[0].id === "q241") late.push(used.isLate(190_000), used.isLate(210_000));
        else {
          if (++begun === 6) { clock = 40_000; allBegun(); }
          await together;
        }
        return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
      });
      await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
      expect(late).toEqual([false, true]);
    } finally { now.mockRestore(); }
  });
  it("keeps the tags chosen while the paper was organized for questions it kept, and asks only about the rest", async () => {
    memoryStore({ groups: [], tags: [] });
    const asked: string[][] = [];
    runImportAgent.mockImplementation(async (_credentials, input) => {
      const batch = JSON.parse(input).questions;
      asked.push(batch.map((q: any) => q.text));
      return JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, [q.text.includes("立方根") ? "立方根" : "平方根"]])),
        difficulty: Object.fromEntries(batch.map((q: any) => [q.id, "medium"])) });
    });
    const texts = Array.from({ length: 6 }, (_, i) => `求 ${i + 1} 的平方根`);
    const early = startEarlyTagging("/w", paper("九年级数学练习", texts.map((text, i) => question(`early_${i}`, text))), "练习.doc", credentials, new AbortController().signal);
    // The finished paper has new node IDs, one question rewritten and one more; its section is now a heading, and an
    // answer from the key is in the first question.
    const kept = [...texts.slice(0, 5), "求 8 的立方根", "求 9 的平方根"].map((text, i) => question(`final_${i}`, text)) as any[];
    kept[0].content.push({ type: "questionAnswer", attrs: { id: "final_0_answer" }, content: [{ type: "paragraph", attrs: { id: "final_0_a" }, content: [text("±1")] }] });
    const final = paper("九年级数学练习", [{ type: "heading", attrs: { id: "section", level: 2 }, content: [text("一、填空题")] }, ...kept]);
    await early.replies;
    asked.length = 0;
    const result = await tagConvertedQuestions("/w", final, "练习.doc", credentials, new AbortController().signal, early);
    expect(asked.flat().sort()).toEqual(["求 8 的立方根", "求 9 的平方根"]);
    expect(result).toMatchObject({ tagged: 7, rated: 7, early: 5 });
    expect((final.content.content as any[]).slice(1).map(node => node.attrs.tags)).toEqual([...Array(5).fill(["平方根"]), ["立方根"], ["平方根"]]);
  });

  it("names questions to the model briefly, and gives each its own answers back", async () => {
    memoryStore({ groups: [], tags: [] });
    const nodeId = (i: number) => `node_0b9d3c52-6c1e-4f0a-9a53-${String(i).padStart(12, "0")}`;
    const document = paper("九年级数学练习", Array.from({ length: 12 }, (_, i) => question(nodeId(i), i % 2 ? "求立方根" : "求平方根")));
    const asked: string[] = [];
    runImportAgent.mockImplementation(async (_credentials, input) => {
      expect(input).not.toContain("node_");
      const batch = JSON.parse(input).questions;
      asked.push(...batch.map((q: any) => q.id));
      const each = (value: (q: any) => unknown) => Object.fromEntries(batch.map((q: any) => [q.id, value(q)]));
      // A printed number, or another batch's question, is nobody's.
      return JSON.stringify({ types: { ...each(() => "计算题"), 1: "作图题" }, difficulty: { ...each(q => q.text.includes("立方") ? "hard" : "easy"), 2: "medium" },
        tags: { ...each(q => [q.text.includes("立方") ? "立方根" : "平方根"]), [batch[0].id === "q1" ? "q12" : "q1"]: ["一次函数"] } });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    expect(asked.sort()).toEqual(Array.from({ length: 12 }, (_, i) => `q${i + 1}`).sort());
    expect(result).toMatchObject({ tagged: 12, rated: 12 });
    expect((document.content.content as any[]).map(node => [node.attrs.tags, node.attrs.difficulty]))
      .toEqual(Array.from({ length: 12 }, (_, i) => i % 2 ? [["立方根"], "hard"] : [["平方根"], "easy"]));
  });

  it("asks a batch once more when its reply cannot be read", async () => {
    memoryStore({ groups: [], tags: [] });
    const document = paper("九年级数学练习", Array.from({ length: 3 }, (_, i) => question(`q${i}`, "求平方根")));
    let calls = 0;
    runImportAgent.mockImplementation(async (_credentials, input) => {
      const batch = JSON.parse(input).questions;
      return ++calls === 1 ? "{\"tags\": {\"q0\": [\"平方根\"" : JSON.stringify({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) });
    });
    const result = await tagConvertedQuestions("/w", document, "练习.doc", credentials, new AbortController().signal);
    expect(calls).toBe(2);
    expect(result?.tagged).toBe(3);
  });
  it("makes up no tag: a name neither in the teacher's tree nor among the knowledge points is left out", async () => {
    const own = { id: "own", name: "我的专题", children: ["老师用名"] };
    const state = memoryStore({ groups: [own], tags: [] });
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["实数估算", "老师用名", "平方根 "] } }));
    const document = paper("九年级数学试卷", [question("q1", "估算根式")]);
    const tagging = await tagConvertedQuestions("/w", document, "卷.docx", credentials, new AbortController().signal);
    expect(runImportAgent.mock.calls[0][4]).toContain("不自拟名称");
    expect((document.content.content as any[])[0].attrs.tags).toEqual(["老师用名", "平方根"]);
    await placeConversionTags("/w", tagging!);
    expect(state.tree.groups.map(names)).toEqual([["我的专题", ["老师用名"]], ["初中数学", [["知识点", [["数与式", [["实数", ["平方根"]]]]]]]]]);
    expect(state.tree.groups[0]).toEqual(own);
    const before = structuredClone(state.tree);
    await placeConversionTags("/w", tagging!);
    expect(state.tree).toEqual(before);
  });

  it("without a classification of the teacher's in use, offers the subject's knowledge points and files those used under the subject", async () => {
    const state = memoryStore({ groups: [], tags: [] });
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["平方根"], q2: ["反比例函数", "函数"], q3: ["配方法", "数形结合"] } }));
    const document = paper("九年级数学期中试卷", [question("q1", "4 的平方根是____", ["老师的标签"]), question("q2", "y=k/x 过点(1,2)"), question("q3", "用配方法解方程")]);

    const tagging = await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);

    const input = JSON.parse(runImportAgent.mock.calls[0][1]);
    expect(input).toMatchObject({ course: "初中数学", tagTree: [], otherTags: [], knowledgePoints: [{ 数与式: [{ 实数: ["平方根", "立方根"] }, "代数式"] }, { 函数: ["一次函数", "反比例函数"] }] });
    expect(input.questions.map((entry: { id: string }) => entry.id)).toEqual(["q1", "q2", "q3"]);
    expect((document.content.content as any[]).map(node => node.attrs.tags)).toEqual([["老师的标签", "平方根"], ["反比例函数"], undefined]);
    expect(tagging).toMatchObject({ course: "初中数学", tagged: 2, knowledgeTags: ["平方根", "反比例函数"] });

    await placeConversionTags("/w", tagging!);
    expect(names(state.tree.groups[0])).toEqual(["初中数学", [["知识点", [["数与式", [["实数", ["平方根"]]]], ["函数", ["反比例函数"]]]]]]);
    expect(state.tree.tags).toEqual([]);
  });

  it("uses only custom tags when the teacher turns supplementation off", async () => {
    const state = memoryStore({ groups: [{ id: "g", name: "代数", children: [{ id: "g2", name: "方程", children: ["配方法"] }, "反比例函数"] }], tags: [] }, ["配方法"], noSupplement);
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["平方根"], q2: ["反比例函数"], q3: ["配方法", "数形结合"] } }));
    const document = paper("九年级数学期中试卷", [question("q1", "4 的平方根是____"), question("q2", "y=k/x 过点(1,2)"), question("q3", "用配方法解方程")]);

    const tagging = await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);

    const input = JSON.parse(runImportAgent.mock.calls[0][1]);
    expect(input).toMatchObject({ tagTree: [{ 代数: [{ 方程: ["配方法"] }, "反比例函数"] }], otherTags: [] });
    expect(input.knowledgePoints).toBeUndefined();
    expect(tagging).toMatchObject({ knowledgeTags: [] });
    await placeConversionTags("/w", tagging!);
    expect(state.tree.groups.map(names)).toEqual([["代数", [["方程", ["配方法"]], "反比例函数"]]]);
  });

  it("uses only textbooks and ignores previously generated knowledge when supplementation is off", async () => {
    const book = { id: "book", name: "人教版 八年级上册", children: [{ id: "ch16", name: "第十六章 整式的乘法", children: [{ id: "s161", name: "16.1 幂的运算", children: ["16.1.1 同底数幂的乘法", "16.1.2 幂的乘方与积的乘方"] }] }] };
    const grown = { id: "grown", name: "知识点", children: [{ id: "fn", name: "函数", children: ["一次函数"] }] };
    const state = memoryStore({ groups: [{ id: "c", name: "初中数学", children: [book, grown] }], tags: [] }, [], noSupplement);
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["16.1.1 同底数幂的乘法"], q2: ["16.1 幂的运算"], q3: ["一次函数"], q4: ["平方根"] } }));
    const document = paper("八年级数学期中试卷", [question("q1", "a²·a³"), question("q2", "幂的运算综合"), question("q3", "一次函数"), question("q4", "平方根")]);

    const tagging = await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);

    const input = JSON.parse(runImportAgent.mock.calls[0][1]);
    expect(input.knowledgePoints).toBeUndefined();
    expect(input.tagTree).toEqual([{ 初中数学: [{ "人教版 八年级上册": [{ "第十六章 整式的乘法": [{ "16.1 幂的运算": ["16.1.1 同底数幂的乘法", "16.1.2 幂的乘方与积的乘方"] }] }] }] }]);
    expect((document.content.content as any[]).map(node => node.attrs.tags ?? null)).toEqual([["16.1.1 同底数幂的乘法"], null, null, null]);
    expect(tagging).toMatchObject({ tagged: 1, knowledgeTags: [] });
    await placeConversionTags("/w", tagging!);
    expect(state.tree.groups[0].children).toEqual([book, grown]);
  });

  it("offers the catalog alongside a textbook by default", async () => {
    const book = { id: "book", name: "人教版 八年级上册", children: ["16.1.1 同底数幂的乘法"] };
    const grown = { id: "grown", name: "知识点", children: [{ id: "fn", name: "函数", children: ["一次函数"] }] };
    memoryStore({ groups: [{ id: "c", name: "初中数学", children: [book, grown] }], tags: [] });
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["16.1.1 同底数幂的乘法", "平方根"] } }));
    const document = paper("八年级数学期中试卷", [question("q1", "a²·a³ 与平方根")]);
    const tagging = await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);
    expect(JSON.parse(runImportAgent.mock.calls[0][1]).knowledgePoints).toBeDefined();
    expect(tagging).toMatchObject({ knowledgeTags: ["平方根"] });
  });

  it("only picks tags already in the tree when the teacher asked for that", async () => {
    const grown = { id: "grown", name: "知识点", children: [{ id: "fn", name: "函数", children: ["一次函数"] }] };
    memoryStore({ groups: [{ id: "c", name: "初中数学", children: [grown] }], tags: [] }, [], { preferences: { onlyExisting: true, presets: [] } });
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["一次函数", "平方根"] } }));
    const document = paper("八年级数学期中试卷", [question("q1", "一次函数与平方根")]);
    const tagging = await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);
    const input = JSON.parse(runImportAgent.mock.calls[0][1]);
    expect(input.knowledgePoints).toBeUndefined();
    expect(input.tagTree).toEqual([{ 初中数学: [{ 知识点: [{ 函数: ["一次函数"] }] }] }]);
    expect((document.content.content as any[])[0].attrs.tags).toEqual(["一次函数"]);
    expect(tagging).toMatchObject({ knowledgeTags: [] });
  });

  it("keeps knowledge points the teacher added even with supplementation off", async () => {
    const added = { id: "added", name: "知识点", children: [{ id: "fn", name: "函数", children: ["一次函数"] }] };
    memoryStore({ groups: [{ id: "c", name: "初中数学", children: [added] }], tags: [] }, [], { preferences: { onlyExisting: false, presets: ["added"], supplementKnowledge: false } });
    runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["一次函数", "平方根"] } }));
    const document = paper("八年级数学期中试卷", [question("q1", "一次函数与平方根")]);
    await tagConvertedQuestions("/w", document, "期中.pdf", credentials, new AbortController().signal);
    expect(JSON.parse(runImportAgent.mock.calls[0][1]).knowledgePoints).toBeUndefined();
    expect((document.content.content as any[])[0].attrs.tags).toEqual(["一次函数"]);
  });

  it("asks nothing for a paper without questions", async () => {
    memoryStore({ groups: [], tags: [] });
    expect(await tagConvertedQuestions("/w", paper("数学", []), "a.pdf", credentials, new AbortController().signal)).toBeNull();
    expect(runImportAgent).not.toHaveBeenCalled();
  });
});

describe("a paper that does not name its course", () => {
  const judging = (course: unknown, reply: (batch: any[]) => object) => runImportAgent.mockImplementation(async (_credentials, input, _images, _signal, prompt) =>
    JSON.stringify(prompt === COURSE_PROMPT ? { course } : reply(JSON.parse(input).questions)));
  const coursesAsked = () => runImportAgent.mock.calls.filter(call => call[4] === COURSE_PROMPT).map(call => JSON.parse(call[1]).courses);

  it("is asked about once, gets the course as its subject, and is tagged from its knowledge points", async () => {
    const state = memoryStore({ groups: [], tags: [] });
    judging("初中数学", batch => ({ tags: { [batch[0].id]: ["一次函数"], [batch[1].id]: ["平方根", "实数比较"] } }));
    const document = paper("函数-1-一次函数", [question("q1", "一次函数 y=2x+1 的图象经过哪些象限"), question("q2", "比较 √5 与 2 的大小")]);
    const tagging = await tagConvertedQuestions("/w", document, "函数-1-一次函数.docx", credentials, new AbortController().signal);
    expect(coursesAsked()).toEqual([ALL_COURSES.map(course => course.id)]);
    const request = runImportAgent.mock.calls.find(call => call[4] !== COURSE_PROMPT)!;
    expect(JSON.parse(request[1])).toMatchObject({ course: "初中数学", knowledgePoints: [{ 数与式: [{ 实数: ["平方根", "立方根"] }, "代数式"] }, { 函数: ["一次函数", "反比例函数"] }] });
    expect(document.metadata.subject).toBe("初中数学");
    expect(tagging).toMatchObject({ course: "初中数学", tagged: 2 });
    await placeConversionTags("/w", tagging!);
    expect(state.tree.groups.map(names)).toEqual([["初中数学", [["知识点", [["数与式", [["实数", ["平方根"]]]], ["函数", ["一次函数"]]]]]]]);
    expect(state.tree.tags).toEqual([]);
  });

  it("is asked about among the courses of the stage or subject it names", async () => {
    memoryStore({ groups: [], tags: [] });
    judging(null, () => ({ tags: {} }));
    await tagConvertedQuestions("/w", paper("七年级期中试卷", [question("q1", "填空")]), "期中.pdf", credentials, new AbortController().signal);
    await tagConvertedQuestions("/w", paper("数学练习", [question("q1", "求值")]), "练习.pdf", credentials, new AbortController().signal);
    expect(coursesAsked()).toEqual([ALL_COURSES.filter(course => course.stage === "初中").map(course => course.id), ["小学数学", "初中数学", "高中数学"]]);
    // Questions from throughout a long paper, whatever it opens with.
    runImportAgent.mockClear();
    await tagConvertedQuestions("/w", paper("同步练习册", Array.from({ length: 34 }, (_, i) => question(`q${i}`, `第${i + 1}题`))), "同步练习册.pdf", credentials, new AbortController().signal);
    const shown = JSON.parse(runImportAgent.mock.calls.find(call => call[4] === COURSE_PROMPT)![1]).questions;
    expect([shown.length, shown[0], shown[11]]).toEqual([12, "第1题", "第34题"]);
  });

  it("is tagged from the teacher's tree alone when its course cannot be told", async () => {
    const own = { id: "own", name: "我的专题", children: [{ id: "fn", name: "函数专题", children: ["一次函数综合"] }] };
    const state = memoryStore({ groups: [own, { id: "c", name: "初中数学", children: [{ id: "k", name: "知识点", children: [] }] }], tags: [] });
    judging("大学数学", batch => ({ tags: { [batch[0].id]: ["一次函数综合", "函数专题", "初中数学", "一次函数"] } }));
    const document = paper("专题练习", [question("q1", "一次函数综合")]);
    const tagging = await tagConvertedQuestions("/w", document, "专题.docx", credentials, new AbortController().signal);
    expect(document.metadata.subject).toBeUndefined();
    expect(JSON.parse(runImportAgent.mock.calls.find(call => call[4] !== COURSE_PROMPT)![1]).knowledgePoints).toBeUndefined();
    // No subject's group by its name, nor a knowledge point without the subject's.
    expect((document.content.content as any[])[0].attrs.tags).toEqual(["一次函数综合"]);
    expect(tagging).toMatchObject({ course: null, tagged: 1, knowledgeTags: [] });
    await placeConversionTags("/w", tagging!);
    expect(state.tree.groups.map(names)).toEqual([["我的专题", [["函数专题", ["一次函数综合"]]]], ["初中数学", [["知识点", []]]]]);
  });

  it("is asked about once when the paper was tagged while it was organized", async () => {
    memoryStore({ groups: [], tags: [] });
    judging("初中数学", batch => ({ tags: Object.fromEntries(batch.map((q: any) => [q.id, ["平方根"]])) }));
    const texts = ["求 4 的平方根", "求 9 的平方根"];
    const early = startEarlyTagging("/w", paper("第03讲", texts.map((text, i) => question(`early_${i}`, text))), "第03讲.md", credentials, new AbortController().signal);
    await early.replies;
    const final = paper("第03讲", texts.map((text, i) => question(`final_${i}`, text)));
    const result = await tagConvertedQuestions("/w", final, "第03讲.md", credentials, new AbortController().signal, early);
    expect(coursesAsked()).toHaveLength(1);
    expect(final.metadata.subject).toBe("初中数学");
    expect(result).toMatchObject({ course: "初中数学", early: 2, knowledgeTags: ["平方根"] });
  });

  it("is judged by an external agent, which names the course with its tags", async () => {
    const state = memoryStore({ groups: [], tags: [] });
    const document = paper("第03讲", [question("q1", "解不等式 2x-1>3")]);
    const request = await conversionTaggingRequest("/fixed", document, "第03讲.md");
    expect(request).toMatchObject({ course: null, courses: ALL_COURSES.map(course => course.id) });
    expect(request!.instructions).toContain("course 为 null");
    // An agent following earlier instructions may still send group paths; they are not needed.
    const result = await applyExternalConversionTags("/fixed", document, "第03讲.md", { course: "初中数学", tags: { q1: ["一次函数", "不等式的解法"] }, groups: { 不等式的解法: ["初中数学", "知识点", "实数"] } });
    expect(document.metadata.subject).toBe("初中数学");
    expect((document.content.content as any[])[0].attrs.tags).toEqual(["一次函数"]);
    await placeConversionTags("/fixed", result!);
    expect(state.tree.groups.map(names)).toEqual([["初中数学", [["知识点", [["函数", ["一次函数"]]]]]]]);
    expect(runImportAgent).not.toHaveBeenCalled();
  });
});

describe("saving a converted paper", () => {
  it("tags the delivered copy only, so a later proofread keeps the tags as added after the draft", async () => {
    const root = await realRoot();
    try {
      memoryStore({ groups: [], tags: [] });
      runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["平方根"] }, difficulty: { q1: "easy" } }));
      const sourcePath = path.join(root, "九年级数学期中.pdf");
      await writeFile(sourcePath, "%PDF-1.4");
      const input = { sourcePath, sourceHash: "a".repeat(64), page: createEmptyChalkLeeDocument("").appearance.page, units: [], warnings: [] } as any;
      const document = makeDocument("九年级数学期中", input, "九年级数学期中.pdf");
      document.content.content = [question("q1", "4 的平方根是____")] as ChalkLeeDocument["content"]["content"];
      const conversion = { strategy: "autonomous-v1" as const, status: "converted" as const, structureModel: "m", calls: [], cachedUnits: 0 };
      const result = await saveImportDocument({ root, input, credentials, title: "九年级数学期中", sourceName: "九年级数学期中.pdf" }, document, [], [], conversion, new AbortController().signal, () => {});

      const attrsOf = async (bytes: Uint8Array) => ((await readChalkLeeArchive(bytes)).document.content.content as any[]).find(node => node.type === "question").attrs;
      expect(await attrsOf(new Uint8Array(await readFile(result.file.path)))).toMatchObject({ tags: ["平方根"], difficulty: "easy" });
      const initial = await attrsOf(new Uint8Array(await readFile(path.join(root, ".chalklee", "history", document.id, "initial.chalklee"))));
      expect([initial.tags, initial.difficulty]).toEqual([undefined, undefined]);
      expect(result.record.conversion).toMatchObject({ tags: { course: "初中数学", questions: 1 } });
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("judges types and difficulty when the workspace offers no eligible tags", async () => {
    const root = await realRoot();
    try {
      memoryStore({ groups: [], tags: [] }, [], noSupplement);
      runImportAgent.mockResolvedValue(JSON.stringify({ tags: { q1: ["平方根"] }, difficulty: { q1: "easy" } }));
      const sourcePath = path.join(root, "九年级数学期中.pdf");
      await writeFile(sourcePath, "%PDF-1.4");
      const input = { sourcePath, sourceHash: "a".repeat(64), page: createEmptyChalkLeeDocument("").appearance.page, units: [], warnings: [] } as any;
      const document = makeDocument("九年级数学期中", input, "九年级数学期中.pdf");
      document.content.content = [question("q1", "4 的平方根是____")] as ChalkLeeDocument["content"]["content"];
      const result = await saveImportDocument({ root, input, credentials, title: "九年级数学期中", sourceName: "九年级数学期中.pdf" }, document, [], [],
        { strategy: "autonomous-v1", status: "converted", structureModel: "m", calls: [], cachedUnits: 0 }, new AbortController().signal, () => {});
      expect(runImportAgent).toHaveBeenCalledTimes(1);
      const [, request, , , prompt] = runImportAgent.mock.calls[0];
      expect(prompt).not.toContain("标签");
      expect(JSON.parse(request)).not.toHaveProperty("knowledgePoints");
      const saved = ((await readChalkLeeArchive(new Uint8Array(await readFile(result.file.path)))).document.content.content as any[]).find(node => node.type === "question").attrs;
      expect([saved.tags, saved.difficulty]).toEqual([undefined, "easy"]);
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  it("still delivers the paper when tagging fails", async () => {
    const root = await realRoot();
    try {
      memoryStore({ groups: [], tags: [] });
      runImportAgent.mockRejectedValue(new Error("模型连接失败"));
      const sourcePath = path.join(root, "数学.pdf");
      await writeFile(sourcePath, "%PDF-1.4");
      const input = { sourcePath, sourceHash: "a".repeat(64), page: createEmptyChalkLeeDocument("").appearance.page, units: [], warnings: [] } as any;
      const document = makeDocument("数学", input, "数学.pdf");
      document.content.content = [question("q1", "4 的平方根是____")] as ChalkLeeDocument["content"]["content"];
      const result = await saveImportDocument({ root, input, credentials, title: "数学", sourceName: "数学.pdf" }, document, [], [],
        { strategy: "autonomous-v1", status: "converted", structureModel: "m", calls: [], cachedUnits: 0 }, new AbortController().signal, () => {});
      expect(result.file.name).toMatch(/数学/);
      expect(result.record.conversion?.tags).toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

const realRoot = async () => mkdtemp(path.join(tmpdir(), "chalklee-tagging-"));


describe("external conversion tagging", () => {
  it("uses the same vocabulary, cleaning and hierarchy without internal credentials", async () => {
    const state = memoryStore({ tags: [], groups: [] });
    const document = paper("初中数学练习", [question("q1", "求平方根")]);
    const request = await conversionTaggingRequest("/fixed", document, "paper.pdf");
    expect(request).toMatchObject({ course: "初中数学", questions: [{ id: "q1" }] });
    const result = await applyExternalConversionTags("/fixed", document, "paper.pdf", { tags: { q1: ["数与式/实数/平方根"] } });
    expect(document.content.content[0]).toMatchObject({ attrs: { tags: ["平方根"] } });
    await placeConversionTags("/fixed", result!);
    expect(state.tree.groups.map(names)).toEqual([["初中数学", [["知识点", [["数与式", [["实数", ["平方根"]]]]]]]]]);
    expect(runImportAgent).not.toHaveBeenCalled();
    await expect(applyExternalConversionTags("/fixed", document, "paper.pdf", { tags: { missing: ["平方根"] } })).rejects.toThrow("题目 missing 不在文档中");
    await expect(applyExternalConversionTags("/fixed", document, "paper.pdf", { tags: {}, difficulty: { missing: "easy" } })).rejects.toThrow("题目 missing 不在文档中");
    await applyExternalConversionTags("/fixed", document, "paper.pdf", { tags: {}, types: { q1: "判断题" }, difficulty: { q1: "medium" } });
    expect(document.content.content[0]).toMatchObject({ attrs: { typeName: "判断题", difficulty: "medium" } });
  });

  it("names questions briefly, takes a row to each, and knows them by those names after the document is changed", async () => {
    memoryStore({ tags: [], groups: [] });
    // One node of the document is called q1 already.
    const [first, second, own] = [question("0f8b6c1e-7d2a-4f19-9f53-2f6f3a1f0c11", "求平方根"), question("6a1d94e0-51c7-4a0e-8d53-0b1f2f7d9e22", "求立方根"), question("q1", "解方程")];
    const names = taggingNames(paper("初中数学练习", [first, second, own]));
    expect(names).toEqual({ q2: first.attrs.id, q3: second.attrs.id, q1: "q1" });
    const request = await conversionTaggingRequest("/fixed", paper("初中数学练习", [first, second, own]), "paper.pdf", names);
    expect(request!.questions.map(item => item.id)).toEqual(["q2", "q3", "q1"]);
    expect(request!.instructions).toContain('{"题目id":["题型","medium"');
    // The first question is gone and one put before the rest: the names still mean the questions they were given for.
    const changed = paper("初中数学练习", [question("新加的一道题目编号", "计算"), second, own]);
    const rows = { q3: ["", "easy", "立方根"], q1: ["解答题", "medium"] };
    await applyExternalConversionTags("/fixed", changed, "paper.pdf", { questions: rows, names });
    expect((changed.content.content as any[]).map(node => [node.attrs.difficulty, node.attrs.tags])).toEqual([[undefined, undefined], ["easy", ["立方根"]], ["medium", undefined]]);
    await expect(applyExternalConversionTags("/fixed", changed, "paper.pdf", { questions: { q2: ["", "easy"] }, names })).rejects.toThrow("题目 q2 不在文档中");
    // A row without its difficulty is asked for again rather than losing its first tag.
    await expect(applyExternalConversionTags("/fixed", changed, "paper.pdf", { questions: { q3: ["解答题", "立方根"] }, names })).rejects.toThrow("“立方根”不是难度");
  });
});

describe("knowledge points for a handout's knowledge", () => {
  it("offers the subject's knowledge points when the document names its course, else the one the tag tree holds", async () => {
    memoryStore({ groups: [], tags: [] });
    expect(await knowledgeVocabulary("/w", paper("九年级数学 实数知识清单", []), "数学/实数.chalklee")).toEqual({ course: "初中数学", points: ["平方根", "立方根", "代数式", "一次函数", "反比例函数"], tags: [] });
    // 数学 alone may be any stage: the subject the teacher's tags already have.
    expect((await knowledgeVocabulary("/w", paper("实数", []), "数学/实数.chalklee")).course).toBeNull();
    memoryStore({ groups: [{ id: "g", name: "初中数学", children: [] }], tags: [] });
    expect((await knowledgeVocabulary("/w", paper("实数", []), "数学/实数.chalklee")).course).toBe("初中数学");
  });

  it("omits new and previously generated knowledge points from handouts when supplementation is off", async () => {
    const book = { id: "book", name: "人教版 八年级上册", children: ["16.1.1 同底数幂的乘法"] };
    const grown = { id: "grown", name: "知识点", children: ["一次函数"] };
    memoryStore({ groups: [{ id: "c", name: "初中数学", children: [book, grown] }], tags: ["散标签"] }, [], noSupplement);
    expect(await knowledgeVocabulary("/w", paper("八年级数学 知识清单", []), "数学/清单.chalklee")).toEqual({ course: "初中数学", points: [], tags: ["16.1.1 同底数幂的乘法"] });
  });

  it("files the knowledge points knowledge first uses under the subject and leaves its other tags alone", async () => {
    const state = memoryStore({ groups: [], tags: [] });
    await placeKnowledgeTags("/w", { course: "初中数学", points: ["平方根", "立方根"] }, ["平方根", "我的说法"]);
    expect(state.tree.groups.map(names)).toEqual([["初中数学", [["知识点", [["数与式", [["实数", ["平方根"]]]]]]]]]);
    // Not offered, not filed.
    await placeKnowledgeTags("/w", { course: "初中数学", points: [] }, ["立方根"]);
    expect(JSON.stringify(state.tree)).not.toContain("立方根");
  });
});



describe("workspace limits on automatic tagging", () => {
  it("rates questions without adding tags in an empty workspace with supplementation off", async () => {
    memoryStore({ groups: [], tags: [] }, [], noSupplement);
    const document = paper("初中数学练习", [question("q1", "求值", ["原标签"])]);
    expect(await conversionTaggingRequest("/w", document, "八年级数学.pdf")).not.toHaveProperty("knowledgePoints");
    await applyExternalConversionTags("/w", document, "八年级数学.pdf", { tags: { q1: ["平方根"] }, difficulty: { q1: "easy" } });
    expect(document.content.content[0].attrs).toMatchObject({ tags: ["原标签"], difficulty: "easy" });
  });

  it("keeps the teacher's knowledge tags but refuses additions when the workspace switch is off", async () => {
    const state = memoryStore({ groups: [{ id: "m", name: "初中数学", children: [{ id: "k", name: "知识点", children: ["一次函数"] }] }], tags: [] }, [],
      { preferences: { onlyExisting: false, presets: ["k"], supplementKnowledge: false } });
    const document = paper("七年级数学", [question("q1", "求值")]);
    expect(await conversionTaggingRequest("/w", document, "数学.pdf")).not.toHaveProperty("knowledgePoints");
    await applyExternalConversionTags("/w", document, "数学.pdf", { tags: { q1: ["一次函数", "平方根"] } });
    expect(document.content.content[0]).toMatchObject({ attrs: { tags: ["一次函数"] } });
    await placeConversionTags("/w", { course: "初中数学", knowledgeTags: ["平方根"] });
    expect(JSON.stringify(state.tree)).not.toContain("平方根");
  });

  it("does not reintroduce a disabled group through the catalog or other tags", async () => {
    memoryStore({ groups: [{ id: "b", name: "复习", children: ["平方根"] }], tags: ["立方根"] }, ["立方根", "平方根"],
      { preferences: { onlyExisting: false, presets: [], supplementKnowledge: true, choices: { 初中数学: { b: false, $loose: false } } } });
    const document = paper("七年级数学", [question("q1", "求值")]);
    const result = await applyExternalConversionTags("/w", document, "七年级数学.pdf", { tags: { q1: ["平方根", "立方根", "一次函数"] } });
    expect(result?.knowledgeTags).toEqual(["一次函数"]);
    expect(document.content.content[0]).toMatchObject({ attrs: { tags: ["一次函数"] } });
  });
});
