import { describe, expect, it } from "vitest";
import { assistantTurns } from "./assistantTurns";
import {
  buildSimilarQuestionPrompt, createDefaultSimilarConfig, parseSimilarQuestionPrompt, rememberSimilarConfig, rememberedSimilarConfig,
  resizeSimilarConfig, similarConfigFromPlan, similarQuestionExternalText, similarSlots
} from "./SimilarQuestions";

describe("similar question config", () => {
  it("defaults to 3 distinct directions covering practice, pitfalls, and harder", () => {
    const config = createDefaultSimilarConfig();
    expect(config.count).toBe(3);
    expect(config.directions.map(item => item.kind)).toEqual(["parallel", "pitfall", "harder"]);
  });

  it("picks unused directions when increasing count and trims cleanly when decreasing", () => {
    const four = resizeSimilarConfig(createDefaultSimilarConfig(3), 4);
    expect(four.directions.map(item => item.kind)).toEqual(["parallel", "pitfall", "harder", "reformat"]);
    const five = resizeSimilarConfig(four, 5);
    expect(five.directions.map(item => item.kind)).toEqual(["parallel", "pitfall", "harder", "reformat", "life"]);
    const two = resizeSimilarConfig(five, 2);
    expect(two.directions.map(item => item.kind)).toEqual(["parallel", "pitfall"]);
  });

  it("writes a request whose first line names the tab and whose last line says where the mother question is", () => {
    const config = {
      count: 2,
      directions: [
        { kind: "pitfall" as const, custom: "" },
        { kind: "custom" as const, custom: "结合化学浓度计算" }
      ],
      note: "数据尽量用整数"
    };
    const target = { filePath: "/w/数学/期中.chalklee", documentTitle: "期中", questionId: "q3", label: "第 3 题" };
    const prompt = buildSimilarQuestionPrompt(config, target, "数学/期中.chalklee");
    expect(prompt.split("\n")[0]).toBe("相似题 第 3 题");
    expect(prompt).toContain("请以《期中》第 3 题为母题，出 2 道相似题，显示在右侧供我挑选，不改动原卷：");
    expect(prompt).toContain("2. 结合化学浓度计算");
    expect(prompt).toContain("补充要求：数据尽量用整数");

    const plan = parseSimilarQuestionPrompt(prompt)!;
    expect(plan).toMatchObject({
      title: "相似题 第 3 题", mother: "《期中》第 3 题", documentTitle: "期中", label: "第 3 题", count: 2,
      directions: ["易错专练", "结合化学浓度计算"], note: "数据尽量用整数",
      location: { relativePath: "数学/期中.chalklee", questionId: "q3" }
    });
    expect(similarConfigFromPlan(plan)).toEqual(config);
    expect(parseSimilarQuestionPrompt("把第 3 题出 2 道相似题")).toBeNull();
  });

  it("asks an app outside ChalkLee for the same questions, to choose from in its own conversation", () => {
    const config = { count: 2, directions: [{ kind: "pitfall" as const, custom: "" }, { kind: "custom" as const, custom: "结合化学浓度计算" }], note: "数据尽量用整数" };
    const text = similarQuestionExternalText(config, { filePath: "/w/数学/期中.chalklee", documentTitle: "期中", questionId: "q3", label: "第 3 题" }, "数学/期中.chalklee");
    expect(text.split("\n")).toEqual([
      "请通过已连接的 ChalkLee MCP，以 ChalkLee 当前工作区「./数学/期中.chalklee」中的第 3 题（题目 id q3）为母题，出 2 道相似题：",
      "1. 易错专练", "2. 结合化学浓度计算", "补充要求：数据尽量用整数",
      "先在对话里给我挑选，不改动原卷；我选定后再存进题库或放进我说的文档。"
    ]);
    // Not the panel's own request, so it never reads back as a similar-question tab.
    expect(parseSimilarQuestionPrompt(text)).toBeNull();
  });

  it("names a question without a number by its document", () => {
    const prompt = buildSimilarQuestionPrompt(createDefaultSimilarConfig(1), { filePath: "/w/a.chalklee", documentTitle: "讲义", questionId: "q", label: null }, "a.chalklee");
    expect(prompt.split("\n")[0]).toBe("相似题");
    expect(parseSimilarQuestionPrompt(prompt)).toMatchObject({ documentTitle: "讲义", label: null, count: 1 });
  });

  it("remembers the count and directions but not the one-off note", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) };
    expect(rememberedSimilarConfig(storage)).toEqual(createDefaultSimilarConfig());
    rememberSimilarConfig({ count: 2, directions: [{ kind: "harder", custom: "" }, { kind: "custom", custom: "结合传统文化" }, { kind: "parallel", custom: "" }], note: "不超纲" }, storage);
    expect(rememberedSimilarConfig(storage)).toEqual({ count: 2, directions: [{ kind: "harder", custom: "" }, { kind: "custom", custom: "结合传统文化" }], note: "" });
    store.set("chalklee.similarQuestions.config", "{broken");
    expect(rememberedSimilarConfig(storage)).toEqual(createDefaultSimilarConfig());
  });
});

const question = (id: string, direction: string, slot?: number) => ({
  id, direction, slot, node: { type: "question" as const, attrs: { id }, content: [] }, type: "solution" as const,
  difficulty: null, score: null, tags: [], hasSolutions: true
});
const similarCall = (id: string, questions: ReturnType<typeof question>[]) => ([
  { role: "assistant" as const, id: `a-${id}`, timestamp: 1, content: [{ type: "toolCall" as const, id, name: "similar_questions", arguments: { questions } }] },
  { role: "toolResult" as const, id: `r-${id}`, toolCallId: id, toolName: "similar_questions", text: "{}", isError: false, timestamp: 2,
    details: { similarQuestions: { source: { path: "/w/期中.chalklee", relativePath: "期中.chalklee", documentTitle: "期中", questionId: "q3", label: "第 3 题" }, questions } } }
]);

describe("similar question slots", () => {
  const plan = { count: 3, directions: ["举一反三", "易错专练", "提高难度"] };

  it("fills slots in order, keeps unfilled ones as places, and replaces a card that a later reply names", () => {
    const first = assistantTurns([
      { role: "user", id: "u1", text: "相似题 第 3 题", timestamp: 0 },
      ...similarCall("c1", [question("n1", "举一反三")]),
      ...similarCall("c2", [question("n2", "易错专练")])
    ], false, null, null);
    expect(similarSlots(first, plan).map(slot => [slot.slot, slot.question?.id ?? null, slot.direction])).toEqual([
      [1, "n1", "举一反三"], [2, "n2", "易错专练"], [3, null, "提高难度"]
    ]);

    const later = assistantTurns([
      { role: "user", id: "u1", text: "相似题 第 3 题", timestamp: 0 },
      ...similarCall("c1", [question("n1", "举一反三")]),
      ...similarCall("c2", [question("n2", "易错专练")]),
      ...similarCall("c3", [question("n3", "提高难度")]),
      { role: "user", id: "u2", text: "第 2 道换成整数解", timestamp: 3 },
      ...similarCall("c4", [question("n2b", "易错专练", 2)]),
      { role: "user", id: "u3", text: "再来 1 道", timestamp: 4 },
      ...similarCall("c5", [question("n4", "生活情境")])
    ], false, null, null);
    const slots = similarSlots(later, plan);
    expect(slots.map(slot => slot.question?.id)).toEqual(["n1", "n2b", "n3", "n4"]);
    expect(slots[1].source?.label).toBe("第 3 题");
  });
});

describe("assistantTurns similar_questions block", () => {
  it("merges incremental similar_questions calls in one turn into a single block", () => {
    const turns = assistantTurns([
      { role: "user", id: "u1", text: "出相似题", timestamp: 1 },
      {
        role: "assistant",
        id: "a1",
        timestamp: 2,
        content: [
          { type: "toolCall", id: "tc1", name: "document_questions", arguments: { path: "期中.chalklee" } },
          { type: "toolCall", id: "tc2", name: "similar_questions", arguments: { questions: [{}] } }
        ]
      },
      { role: "toolResult", id: "r1", toolCallId: "tc1", toolName: "document_questions", text: "{}", isError: false, timestamp: 3 },
      { role: "toolResult", id: "r2", toolCallId: "tc2", toolName: "similar_questions", text: "{}", isError: false, timestamp: 4 },
      {
        role: "assistant",
        id: "a2",
        timestamp: 5,
        content: [
          { type: "thinking", thinking: "准备第二道" },
          { type: "toolCall", id: "tc3", name: "similar_questions", arguments: { questions: [{}] } }
        ]
      },
      { role: "toolResult", id: "r3", toolCallId: "tc3", toolName: "similar_questions", text: "{}", isError: false, timestamp: 6 }
    ], false, null, null);
    expect(turns[0].blocks.map(block => block.kind)).toEqual(["steps", "similarQuestions", "thinking"]);
    const similar = turns[0].blocks.find(block => block.kind === "similarQuestions");
    expect(similar?.kind === "similarQuestions" && similar.steps.map(step => step.id)).toEqual(["tc2", "tc3"]);
  });

  it("surfaces a clear error when the model hits output length inside thinking", () => {
    const turns = assistantTurns([
      { role: "user", id: "u1", text: "出相似题", timestamp: 1 },
      {
        role: "assistant",
        id: "a1",
        timestamp: 2,
        stopReason: "length",
        content: [{ type: "thinking", thinking: "一直在思考直到超过长度上限" }]
      }
    ], false, null, null);
    expect(turns[0].error).toContain("单次输出长度上限");
  });
});
