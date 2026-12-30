import { expect, it } from "vitest";
import { DocumentQuestionStorage } from "./packedQuestions";
import {
  assignDuplicateGroups, indexQuestionBankEntry, normalizeQuestionQuery, prepareQuestionBankSearch, publicQuestionBankEntry, questionDuplicateBucket,
  type IndexedQuestion, type QuestionBankEntry
} from "../../shared/questionBank/search";

it("preserves text hits, ranking, duplicate copies, facets and editable card content across packed pages", () => {
  const entries = Array.from({ length: 130 }, (_, i): QuestionBankEntry => ({
    path: "/w/测试.chalklee", relativePath: "测试.chalklee", documentTitle: "测试",
    questionId: String(i), number: String(i + 1), section: "试题", type: "选择题", typeGiven: true, writing: false, group: false,
    stem: ["前后", "相连", "", "圆锥圆锥", "$x^2$ 与面积"][i % 5],
    options: i % 4 ? [] : [{ label: "A", text: "面积" }], subQuestions: [], subQuestionCount: 0,
    answer: "A", analysis: i % 2 ? "圆锥" : "", imageCount: 0, score: 2, difficulty: null,
    tags: i % 2 ? ["立体几何"] : [], years: [2026], grades: [8], order: i,
    contentHash: ["0", "0000001", "1fffffffffffff", "20000000000000", "aba4", "AB1", "1x"][i] ?? "content" + i, renderHash: "render" + i, paper: { widthPx: 300, heightPx: 100, solutionsPx: 15 },
    copiedFrom: null, figures: [], faceKey: "question-" + i, shortFace: true
  }));
  const storage = new DocumentQuestionStorage();
  const copies = entries.map(q => ({ ...q, path: "/w/另一卷.chalklee", relativePath: "另一卷.chalklee",
    copiedFrom: { relativePath: q.relativePath, questionId: q.questionId } }));
  const expected = [...entries, ...copies].map(indexQuestionBankEntry);
  const packed = [...storage.index(entries), ...storage.index(copies)];
  assignDuplicateGroups(expected);
  assignDuplicateGroups(packed);
  expect(prepareQuestionBankSearch(packed, { query: "" }, {}).total).toBe(entries.length);
  for (const query of ["", "圆锥", "圆锥 面积", "圆锥 没有此词 面积", "圆锥 立体几何", "圆锥", "面积 面积", "面积 圆锥", "圆锥 面积 立体几何 圆锥 面积", "后相", "相连", "立体几何", "x^2", "没有此词"]) {
    const request = { query };
    const tokens = normalizeQuestionQuery(query);
    for (let i = 0; i < packed.length; i++) {
      expect(packed[i].search).toEqual(expected[i].search);
      if (tokens.length) expect(packed[i].scoreTokens!(tokens) > 0)
        .toBe(tokens.every(t => Object.values(expected[i].search).some(field => field.includes(t))));
    }
    expect(prepareQuestionBankSearch(packed, request, {}).page(100)).toEqual(prepareQuestionBankSearch(expected, request, {}).page(100));
  }
  const singleEntries = entries.map((q, i) => ({ ...q, region: i % 3 ? "浙江/杭州" : "上海", tags: i < 90 ? ["几何", "图形"] : ["代数"],
    solutionState: { complete: true, missingAnswer: false, missingAnalysis: false, ai: false } }));
  const singles = storage.index(singleEntries), plain = singleEntries.map(indexQuestionBankEntry);
  const context = {
    removed: (q: IndexedQuestion) => q.order % 7 === 0,
    tagTree: { groups: [{ id: "group", name: "数学", children: ["几何", "图形"] }], tags: ["代数"] }
  };
  for (const request of [{ query: "" }, { query: "", region: "浙江" }, { query: "圆锥" }, { query: "没有此词" }, { query: "圆锥", removed: true },
    { query: "面积", tags: ["图形"] }, { query: "面积", sort: "recent" as const }]) {
    expect(prepareQuestionBankSearch(singles, request, context).page(100)).toEqual(prepareQuestionBankSearch(plain, request, context).page(100));
  }
  const { pages, searchData } = storage.cachePages(singles)!;
  const location = { path: "/新位置/测试.chalklee", relativePath: "新目录/测试.chalklee", documentNote: "新文档备注" };
  const warm = new DocumentQuestionStorage().restore(pages, { path: singleEntries[0].path, relativePath: singleEntries[0].relativePath }, searchData);
  expect(warm.map(publicQuestionBankEntry)).toEqual(singleEntries);
  expect(prepareQuestionBankSearch(warm, { query: "", region: "浙江/杭州" }, {}).total).toBe(86);
  for (const questions of [singles, warm]) {
    expect(questions.map(q => q.contentHash)).toEqual(singleEntries.map(q => q.contentHash));
    expect(questions.map(questionDuplicateBucket)).toEqual(plain.map(questionDuplicateBucket));
  }
  expect(prepareQuestionBankSearch(warm, { query: "圆锥" }, context).page(100))
    .toEqual(prepareQuestionBankSearch(plain, { query: "圆锥" }, context).page(100));
  const restored = new DocumentQuestionStorage().restore(pages, location, searchData);
  const moved = singleEntries.map(q => ({ ...q, ...location }));
  expect(restored.map(publicQuestionBankEntry)).toEqual(moved);
  expect(prepareQuestionBankSearch(restored, { query: "新文档备注" }, {}).page(100))
    .toEqual(prepareQuestionBankSearch(moved.map(indexQuestionBankEntry), { query: "新文档备注" }, {}).page(100));
  const card = publicQuestionBankEntry(packed[0]);
  card.options[0].text = "改动";
  card.years.pop();
  expect(publicQuestionBankEntry(packed[0])).toEqual(entries[0]);

  // A saved edit keeps both identifiers. Searches using the old snapshot and
  // the revised paper must each show their own card, including after eviction.
  const changed = { ...entries[0], stem: "更新后的题干", answer: "B" };
  const updated = storage.index([changed, ...entries.slice(1)]);
  expect(publicQuestionBankEntry(updated[0])).toEqual(changed);
  expect(publicQuestionBankEntry(packed[0])).toEqual(entries[0]);
  storage.clear();
  expect(publicQuestionBankEntry(updated[0])).toEqual(changed);
  expect(publicQuestionBankEntry(packed[0])).toEqual(entries[0]);
});
