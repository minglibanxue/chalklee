import { describe, expect, it, vi } from "vitest";
import type { AssistantChatMessage } from "../../../shared/agent/assistant";
import { afterQuestionSearch, assistantStepLabel, assistantTurnLayout, assistantTurns, organizeIds, organizeSummary } from "./assistantTurns";

vi.mock("mathlive", () => ({ convertLatexToMarkup: (latex: string) => `<span class="ML__latex">${latex}</span>` }));
const { parseAssistantDocumentLink, renderAssistantMarkdown } = await import("./assistantMarkdown");

const user = (id: string, text: string): AssistantChatMessage => ({ role: "user", id, text, timestamp: 0 });
const reply = (id: string, content: any[], extra: object = {}): AssistantChatMessage => ({ role: "assistant", id, content, timestamp: 0, ...extra });
const result = (toolCallId: string, isError = false, text = "{}"): AssistantChatMessage => ({ role: "toolResult", id: `r_${toolCallId}`, toolCallId, toolName: "document_outline", text, isError, timestamp: 0 });

describe("assistant turns", () => {
  it("groups tool calls between texts into one step list and tracks their status", () => {
    const messages = [
      user("u1", "检查试卷"),
      reply("a1", [{ type: "text", text: "我先读取结构。" }, { type: "toolCall", id: "c1", name: "document_outline", arguments: { path: "高一/期中.chalklee" } }]),
      result("c1"),
      reply("a2", [{ type: "toolCall", id: "c2", name: "question_update", arguments: { path: "高一/期中.chalklee", edits: [{}, {}] } }]),
      result("c2", true),
      reply("a3", [{ type: "toolCall", id: "c3", name: "file_trash", arguments: { path: "旧.chalklee" } }])
    ];
    const [turn] = assistantTurns(messages, true, { id: "p", toolCallId: "c3", title: "删除", action: "删除" }, null);
    expect(turn.user?.text).toBe("检查试卷");
    expect(turn.blocks.map(block => block.kind)).toEqual(["text", "steps"]);
    const steps = turn.blocks[1].kind === "steps" ? turn.blocks[1].steps : [];
    expect(steps.map(step => [step.label, step.status])).toEqual([
      ["阅读《期中》的结构", "done"], ["修改《期中》的 2 道题", "error"], [expect.stringContaining("将“旧”移到"), "waiting"]
    ]);
    expect(turn.active).toBe(true);
  });

  it("marks stopped and failed turns once the run ends", () => {
    const stopped = assistantTurns([user("u1", "a"), reply("a1", [{ type: "toolCall", id: "c1", name: "workspace_list", arguments: {} }], { stopReason: "aborted" })], false, null, null);
    expect(stopped[0]).toMatchObject({ stopped: true, active: false });
    expect(stopped[0].blocks[0].kind === "steps" && stopped[0].blocks[0].steps[0].status).toBe("stopped");
    const failed = assistantTurns([user("u1", "a")], false, null, "401 无效的密钥");
    expect(failed[0].error).toBe("401 无效的密钥");
  });

  it("labels searches with their filters", () => {
    expect(assistantStepLabel("question_search", { query: "二次函数", grade: 9, difficulty: "hard", solution: "missing-answer" })).toBe("搜索题库“二次函数”（9 年级、较难、缺答案）");
    expect(assistantStepLabel("question_fill_answers", { path: "期中.chalklee", part: "analysis" })).toBe("给《期中》补解析");
    expect(assistantStepLabel("question_fill_answers", { questions: [{}, {}], part: "both" })).toBe("给 2 道题补答案与解析");
    expect(assistantStepLabel("question_basket", { action: "add", questions: [{}, {}, {}] })).toBe("将 3 道题加入选题篮");
  });

  it("distinguishes a finished question search from a reply that ran out of space", () => {
    const search = [user("u", "挑一道题"), reply("a", [{ type: "toolCall", id: "q", name: "question_search", arguments: { query: "函数" } }], { stopReason: "toolUse" })];
    const found: AssistantChatMessage = { role: "toolResult", id: "r", toolCallId: "q", toolName: "question_search", text: "{}", isError: false, timestamp: 1 };
    const cut = reply("cut", [], { stopReason: "length" });
    expect(afterQuestionSearch(assistantTurns(search, true, null, null)[0].blocks)).toBe(false);
    expect(afterQuestionSearch(assistantTurns([...search, found], true, null, null)[0].blocks)).toBe(true);
    const [failed] = assistantTurns([...search, found, cut], false, null, null);
    expect(failed.error).toContain("沿用搜索结果");
    expect(failed.error).not.toContain("思考");
    const [other] = assistantTurns([...search, { ...found, isError: true }, cut], false, null, null);
    expect(other.error).not.toContain("搜索已完成");
    const [partial] = assistantTurns([...search, found, reply("partial", [{ type: "text", text: "推荐" }], { stopReason: "length" })], false, null, null);
    expect(partial.error).toContain("截断");
  });

  it("names the skill a step reads, saves or changes, and does not call a note an original", () => {
    expect(assistantStepLabel("document_preview", { path: "技能/出单元巩固练习.md" })).toBe("按技能《出单元巩固练习》");
    expect(assistantStepLabel("document_preview", { path: "技能/unit-review/SKILL.md" })).toBe("按技能《unit-review》");
    expect(assistantStepLabel("document_preview", { path: "技能/按进度出题.chalklee" })).toBe("按技能《按进度出题》");
    // A sample kept in a SKILL.md folder is looked at, not followed as a skill of its own.
    expect(assistantStepLabel("document_preview", { path: "技能/unit-review/样板.chalklee" }, ["技能/unit-review"])).toBe("预览《样板》");
    expect(assistantStepLabel("document_create", { directory: "技能", name: "出默写单", markdown: "# 出默写单" })).toBe("存成技能《出默写单》");
    expect(assistantStepLabel("html_update", { path: "技能/出默写单.md", revision: "r", edits: [] })).toBe("修改技能《出默写单》");
    expect(assistantStepLabel("document_preview", { path: "备课/笔记.md" })).toBe("查看《笔记》");
    expect(assistantStepLabel("html_update", { path: "备课/笔记.md" })).toBe("修改《笔记》");
    expect(assistantStepLabel("html_update", { path: "演示.html" })).toBe("修改网页《演示》");
    expect(assistantStepLabel("document_preview", { path: "期中.pdf", pages: [1] })).toBe("查看原稿《期中》第 1 页");
    expect(assistantStepLabel("document_ocr", { path: "期中.pdf", pages: [1, 3] })).toBe("识别《期中》第 1、3 页的文字");
  });
});

describe("assistant markdown", () => {
  it("renders formulas, tables and safe links, and escapes HTML", () => {
    const html = renderAssistantMarkdown("已修改 $x^2$ 与\n\n$$\\frac{1}{2}$$\n\n| 题号 | 难度 |\n|---|---|\n| 1 | 容易 |\n\n[打开](chalklee:高一/期中.chalklee#q1) [坏](javascript:alert(1)) <img src=x onerror=alert(1)>");
    expect(html).toContain('class="assistant-math"');
    expect(html).toContain('assistant-math-block');
    expect(html).toContain("<table>");
    expect(html).toContain('href="chalklee:');
    expect(html).not.toContain("href=\"javascript");
    expect(html).not.toContain("<img");
  });

  it("keeps money amounts as text and closes an open code fence while streaming", () => {
    expect(renderAssistantMarkdown("价格 $5 和 $10")).not.toContain("assistant-math");
    expect(renderAssistantMarkdown("```js\nconst a = 1", true)).toContain("</code></pre>");
  });

  it("parses in-app document links", () => {
    expect(parseAssistantDocumentLink("chalklee:%E9%AB%98%E4%B8%80/%E6%9C%9F%E4%B8%AD.chalklee#q_1")).toEqual({ path: "高一/期中.chalklee", questionId: "q_1" });
    expect(parseAssistantDocumentLink("https://example.com")).toBeNull();
    const spaced = renderAssistantMarkdown("[第4题](chalklee:组卷 11月22日.chalklee#node_1)：已插入");
    expect(spaced).not.toContain("](chalklee:");
    const href = /href="([^"]+)"/.exec(spaced)?.[1] ?? "";
    expect(parseAssistantDocumentLink(href)).toEqual({ path: "组卷 11月22日.chalklee", questionId: "node_1" });
  });

  it("keeps spaces and nested parentheses in links from earlier conversations", () => {
    const file = "高一 数学/练习 (上册 (教师版)) 期中.chalklee";
    const html = renderAssistantMarkdown(`[第 3 题](chalklee:${file}#q3) 和 [解析](chalklee:资料/解析 (上).pdf)。`);
    expect([...html.matchAll(/href="([^"]+)"/g)].map(match => parseAssistantDocumentLink(match[1]))).toEqual([
      { path: file, questionId: "q3" }, { path: "资料/解析 (上).pdf" }
    ]);
  });
});

describe("assistant errors", async () => {
  const { assistantErrorView } = await import("./assistantErrors");
  it("tells a balance that ran out apart from requests coming too often", () => {
    for (const raw of ['402 {"error":{"message":"Insufficient Balance"}}', "429 You exceeded your current quota, please check your plan and billing details.", "账户余额不足，请充值"]) {
      expect(assistantErrorView(raw)).toMatchObject({ title: "模型余额或额度不足，充值后可重试。", balance: true, settings: false });
    }
    expect(assistantErrorView("429 Rate limit reached for requests")).toMatchObject({ title: "请求过于频繁或额度不足，请稍后重试。", settings: false });
    expect(assistantErrorView("429 Rate limit reached for requests").balance).toBeUndefined();
  });
  it("explains provider access errors and offers settings", () => {
    const view = assistantErrorView('403: {"message":"Access to model denied. Please make sure you are eligible for using the model.","code":"AccessDenied.Unpurchased"}');
    expect(view).toMatchObject({ title: expect.stringContaining("无权使用这个模型"), detail: expect.stringContaining("Access to model denied"), settings: true });
    expect(assistantErrorView("401 Incorrect API key provided").settings).toBe(true);
    // A command-line tool's own sign-in is not an API key; a missing tool is set up in settings.
    expect(assistantErrorView("Claude Code CLI 尚未登录或登录已过期。请在终端运行 claude 登录后再试。（401 Unauthorized）")).toMatchObject({ title: expect.stringContaining("尚未登录"), settings: false });
    expect(assistantErrorView("没有找到 Codex CLI。请先安装 Codex CLI，或在 ChalkLee AI 设置中填写它的程序位置。").settings).toBe(true);
    // A picture sent to a text-only model asks for another model rather than showing the raw error.
    for (const raw of ['400 {"error":{"message":"Invalid content type. image_url is only supported by certain models."}}', "400 Failed to deserialize the JSON body: unknown variant `image_url`, expected `text`", "This model does not support image input"]) {
      expect(assistantErrorView(raw)).toMatchObject({ title: expect.stringContaining("不支持图片"), settings: true });
    }
    expect(assistantErrorView("fetch failed").title).toContain("暂时不可用");
    expect(assistantErrorView("工作区已切换").title).toBe("工作区已切换");
  });
  it("says when the model itself cannot be used now, so another model or an outside app may go on", () => {
    for (const raw of ['402 {"error":{"message":"Insufficient Balance"}}', "401 Incorrect API key provided", "403 Access denied", "404 model not found",
      "429 Rate limit reached for requests", "503 Service Unavailable", "fetch failed", "Claude Code CLI 尚未登录或登录已过期。请在终端运行 claude 登录后再试。",
      "没有找到 Codex CLI。请先安装 Codex CLI，或在 ChalkLee AI 设置中填写它的程序位置。"]) {
      expect(assistantErrorView(raw).unavailable, raw).toBe(true);
    }
    // A picture for a text-only model, or a problem not of the model, is put right where it is.
    for (const raw of ["This model does not support image input", "工作区已切换", "Codex CLI 运行失败：退出码 1"]) {
      expect(assistantErrorView(raw).unavailable, raw).toBeUndefined();
    }
  });
});

describe("handing a request to an app outside ChalkLee", async () => {
  const { assistantHandOffText, externalRequestText } = await import("./assistantHandOff");
  const relative = (file: string) => file.replace(/^\/w\//, "");
  const base = { workspaceRoot: "/w", activeDocument: null, selectedQuestion: null, openDocuments: [], basketCount: 0 };
  it("writes the words and what went with them by path and id, as ChalkLee AI would have received them", () => {
    const text = externalRequestText("  给这道题写答案与解析，已有的先核对 ", {
      ...base, place: "documents",
      activeDocument: { path: "/w/数学/期中.chalklee", name: "期中.chalklee", kind: "chalklee", dirty: true },
      selectedQuestion: { id: "q3", label: "第 3 题" },
      openDocuments: [{ path: "/w/其他.chalklee", name: "其他.chalklee", kind: "chalklee" }],
      attachedFiles: [{ path: "/w/数学/单元练习", name: "单元练习", kind: "directory" }],
      pickedQuestions: [{ path: "/w/数学/期中.chalklee", questionId: "q5", label: "第 5 题", document: "期中" }]
    }, relative, 2);
    expect(text.split("\n")).toEqual([
      "请通过已连接的 ChalkLee MCP，在 ChalkLee 当前工作区中帮我做这件事：「给这道题写答案与解析，已有的先核对」",
      "我在 ChalkLee 中看的是（路径相对于工作区）：",
      "当前文档：数学/期中.chalklee（CHALKLEE，有未保存修改）",
      "选中题目：第 3 题，id q3",
      "已选题目：共 1 道（老师勾选的，“这些题”“选中的题”指它们）",
      "- 《期中》第 5 题，数学/期中.chalklee，id q5",
      "附带文件夹：数学/单元练习",
      "我还附了 2 张图片，复制不过来，需要的话我再发给你。"
    ]);
  });
  it("says nothing of a document when none is open", () => {
    expect(externalRequestText("整理一下目录", base, relative)).toBe("请通过已连接的 ChalkLee MCP，在 ChalkLee 当前工作区中帮我做这件事：「整理一下目录」");
  });
  it("names the selected skill by folder and exact path for both an initial and a resumed hand-off", () => {
    const path = "技能/数学/堂练/SKILL.md";
    const initial = externalRequestText("出题", { ...base, attachedFiles: [{ path: "/w/" + path, name: "SKILL.md", kind: "md", skill: "堂练" }] }, relative);
    const [turn] = assistantTurns([{ role: "user", id: "u1", text: "出题", timestamp: 0, context: { skills: [path] } }], false, null, null);
    for (const text of [initial, assistantHandOffText(turn)]) {
      expect(text).toContain(`《堂练》（${path}）`);
      expect(text).toContain("document_preview");
      expect(text).not.toContain("附带文件：");
    }
  });
  it("names why ChalkLee AI stopped", () => {
    const [turn] = assistantTurns([user("u1", "补答案"), reply("a1", [{ type: "text", text: "" }], { errorMessage: "401" })], false, null, null);
    expect(assistantHandOffText(turn)).toContain("它因模型余额或额度不足没做完：「补答案」");
    expect(assistantHandOffText(turn, "模型暂时用不了")).toContain("它因模型暂时用不了没做完");
  });
});

describe("folding the work before an answer", () => {
  const think = (text: string) => ({ type: "thinking", thinking: text });
  const call = (id: string, name = "document_outline", args: object = { path: "卷.chalklee" }) => ({ type: "toolCall", id, name, arguments: args });
  const say = (text: string) => ({ type: "text", text });
  // A thinking model: it thinks before every step and says something along the way.
  const work = [
    user("u1", "检查第 3 题"),
    reply("a1", [think("先看结构"), say("我先读一下文档。"), call("c1")]), result("c1"),
    reply("a2", [think("再读题"), call("c2", "document_questions")]), result("c2"),
    reply("a3", [think("改一下"), call("c3", "question_update", { path: "卷.chalklee", edits: [{}] })]), result("c3", true),
    reply("a4", [think("换个写法"), call("c4", "question_update", { path: "卷.chalklee", edits: [{}] })]), result("c4")
  ];
  const finished = (extra: object = {}) => assistantTurns([...work, reply("a5", [think("好了"), say("已改好第 3 题。")], extra)], false, null, null)[0];

  it("folds thinking, what was said along the way and every step into one line once the reply has answered", () => {
    const layout = assistantTurnLayout(finished({ stopReason: "stop" }));
    expect(layout.fold?.steps).toBe(4);
    expect(layout.blocks).toEqual([expect.objectContaining({ kind: "text", text: "已改好第 3 题。" })]);
    // Opened, the thinking between two things said is one line and the steps one list.
    expect(layout.fold?.blocks.map(block => block.kind)).toEqual(["thinking", "text", "thinking", "steps"]);
    const [, , thinking, steps] = layout.fold!.blocks;
    expect(thinking.kind === "thinking" && thinking.text).toBe("再读题\n\n改一下\n\n换个写法\n\n好了");
    expect(steps.kind === "steps" && steps.steps.map(step => step.id)).toEqual(["c1", "c2", "c3", "c4"]);
  });

  it("shows the work while the reply runs, and when it stopped, failed or ended without an answer", () => {
    expect(assistantTurnLayout(assistantTurns(work, true, null, null)[0]).fold).toBeNull();
    expect(assistantTurnLayout(finished({ stopReason: "aborted" })).fold).toBeNull();
    expect(assistantTurnLayout(finished({ stopReason: "error", errorMessage: "余额不足" })).fold).toBeNull();
    const unanswered = assistantTurnLayout(assistantTurns(work, false, null, null)[0]);
    expect(unanswered.fold).toBeNull();
    expect(unanswered.blocks.map(block => block.kind)).toEqual(["thinking", "text", "thinking", "steps"]);
  });

  it("leaves a single step as it is", () => {
    const [turn] = assistantTurns([user("u1", "看目录"), reply("a1", [call("c1", "workspace_list", {})]), result("c1"), reply("a2", [say("有 3 份文档。")])], false, null, null);
    expect(assistantTurnLayout(turn)).toEqual({ fold: null, blocks: turn.blocks });
  });

  it("keeps web sources and an organisation's card out of the fold", () => {
    const sources: AssistantChatMessage = { role: "toolResult", id: "r_w", toolCallId: "w", toolName: "web_search", text: "{}", isError: false, timestamp: 0,
      details: { webSearch: { sources: [{ title: "中考真题", url: "https://example.com/a" }] } } } as AssistantChatMessage;
    const [turn] = assistantTurns([
      user("u1", "找真题再整理目录"),
      reply("a1", [think("搜一下"), call("w", "web_search", { query: "中考真题" }), call("c1")]), sources, result("c1"),
      reply("a2", [call("o", "file_organize", {})]), result("o"),
      reply("a3", [say("找到了，目录也整理好了。")])
    ], false, null, null);
    const layout = assistantTurnLayout(turn);
    expect(layout.fold?.steps).toBe(1);
    expect(layout.blocks.map(block => block.kind === "steps" ? block.steps.map(step => step.id) : block.kind)).toEqual([["w"], "organize", "text"]);
  });
});

describe("stopped steps", () => {
  it("shows a step cut off by stopping as stopped, not failed", () => {
    const messages: AssistantChatMessage[] = [
      user("u1", "删除第 3 题"),
      reply("a1", [{ type: "toolCall", id: "c1", name: "delete_content", arguments: { path: "卷.chalklee", ids: ["q3"] } }], { stopReason: "toolUse" }),
      result("c1", true, "Operation aborted")
    ];
    const [turn] = assistantTurns(messages, false, null, null);
    expect(turn.blocks[0].kind === "steps" && turn.blocks[0].steps[0].status).toBe("stopped");
  });
});

describe("organisation cards", () => {
  it("gives each organisation its own card block, while its undo call stays a step", () => {
    const messages: AssistantChatMessage[] = [
      user("u1", "整理目录"),
      reply("a1", [{ type: "toolCall", id: "c1", name: "workspace_list", arguments: {} }, { type: "toolCall", id: "c2", name: "file_organize", arguments: { moves: [{}, {}] } }]),
      result("c1"),
      { role: "toolResult", id: "r_c2", toolCallId: "c2", toolName: "file_organize", isError: false, timestamp: 0, text: '{"organizeId":"organize_a","moved":2}',
        details: { summary: "已整理 2 项", organize: { id: "organize_a", moved: 2, folders: 1, lines: ["数学/（新建）：a.pdf、b.pdf"] } } },
      user("u2", "撤销"),
      reply("a2", [{ type: "toolCall", id: "c3", name: "file_organize", arguments: { undo: "organize_a" } }]),
      result("c3")
    ];
    const turns = assistantTurns(messages, false, null, null);
    expect(turns[0].blocks.map(block => block.kind)).toEqual(["steps", "organize"]);
    expect(turns[1].blocks.map(block => block.kind)).toEqual(["steps"]);
    expect(organizeIds(turns)).toEqual(["organize_a"]);
  });

  it("reads what an organisation did from its details, an interrupted run's error or an older result", () => {
    const step = (result: string, details?: object) => ({ id: "s", name: "file_organize", label: "", args: {}, status: "done" as const, result, ...(details ? { details } : {}) });
    expect(organizeSummary(step("", { organize: { id: "organize_a", moved: 3, folders: 0, lines: [] } }))).toMatchObject({ id: "organize_a", moved: 3 });
    expect(organizeSummary(step('整理在“c.pdf”处中断：文件正被占用。已完成 2 项，可用 undo:"organize_b" 撤销。'))).toMatchObject({ id: "organize_b", moved: 2 });
    expect(organizeSummary(step('{"organizeId":"organize_c","moved":4,"createdFolders":["数学"]}'))).toMatchObject({ id: "organize_c", moved: 4, folders: 1 });
    expect(organizeSummary(step("用户没有同意这项操作。"))).toBeNull();
  });
});

describe("assistant history", async () => {
  const { historyGroups, runUndoSummary } = await import("./AssistantPanel");
  it("groups conversations by calendar day, newest first", () => {
    const now = new Date(2026, 9, 23, 9, 0).getTime();
    const at = (day: number, hour: number) => ({ updatedAt: new Date(2026, 9, day, hour).getTime() });
    const groups = historyGroups([at(23, 8), at(23, 0), at(22, 23), at(22, 0), at(17, 0), at(16, 23)], now);
    expect(groups.map(group => [group.label, group.items.length])).toEqual([["今天", 2], ["昨天", 2], ["最近 7 天", 1], ["更早", 1]]);
  });

  it("summarises undo and restore outcomes concisely", () => {
    expect(runUndoSummary({ restored: ["讲义.chalklee"], skipped: [] }, "undo")).toBe("已撤销");
    expect(runUndoSummary({ restored: ["讲义.chalklee"], skipped: [] }, "redo")).toBe("已恢复");
    expect(runUndoSummary({ restored: ["讲义.chalklee"], skipped: [{ path: "练习.chalklee", reason: "之后又有修改，没有恢复" }] }, "redo"))
      .toBe("已恢复对《讲义》的修改；《练习》之后又有修改，没有恢复");
  });
});

describe("assistant tabs", async () => {
  const {
    MAX_SAVED_ASSISTANT_TABS,
    activeAssistantTab,
    bindAssistantTabConversation,
    closeAssistantTab,
    createInitialAssistantTabs,
    ensureAssistantTab,
    loadAssistantTabs,
    newAssistantTab,
    openAssistantTab,
    reconcileAssistantTabs,
    removeConversationTab,
    saveAssistantTabs,
    targetTabForExternalRequest
  } = await import("./assistantTabs");

  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const seq = () => { let i = 0; return () => `tab_${++i}`; };

  it("opens a new empty tab once and switches back to it instead of duplicating", () => {
    const id = seq();
    let state = createInitialAssistantTabs("/ws", id);
    state = bindAssistantTabConversation(state, state.activeTabId, uuid(1), "第三单元练习");
    state = newAssistantTab(state, id);
    expect(state.tabs).toHaveLength(2);
    expect(activeAssistantTab(state).conversationId).toBeNull();
    // Switch back to the first tab and click New again: reuses the existing empty tab.
    state = { ...state, activeTabId: state.tabs[0].tabId };
    const next = newAssistantTab(state, id);
    expect(next.tabs).toHaveLength(2);
    expect(activeAssistantTab(next).tabId).toBe(state.tabs[1].tabId);
  });

  it("opens history items in place when idle, in a new tab when busy, and focuses already-open tabs", () => {
    const id = seq();
    let state = createInitialAssistantTabs("/ws", id);
    state = openAssistantTab(state, uuid(1), "整理目录", () => false, id);
    expect(state.tabs).toHaveLength(1);
    expect(activeAssistantTab(state)).toMatchObject({ conversationId: uuid(1), title: "整理目录" });

    // Busy current tab: opening another conversation spawns a second tab without replacing it.
    state = openAssistantTab(state, uuid(2), "补答案解析", tab => tab.conversationId === uuid(1), id);
    expect(state.tabs.map(tab => tab.conversationId)).toEqual([uuid(1), uuid(2)]);
    expect(activeAssistantTab(state).conversationId).toBe(uuid(2));

    // Re-selecting an already-open conversation switches to it instead of duplicating.
    state = openAssistantTab(state, uuid(1), "整理目录（更新）", () => true, id);
    expect(state.tabs).toHaveLength(2);
    expect(activeAssistantTab(state)).toMatchObject({ conversationId: uuid(1), title: "整理目录（更新）" });

    // Idle current tab: opening a third conversation replaces it in place.
    state = openAssistantTab(state, uuid(3), "出相似题", () => false, id);
    expect(state.tabs.map(tab => tab.conversationId)).toEqual([uuid(3), uuid(2)]);
    expect(activeAssistantTab(state).conversationId).toBe(uuid(3));
  });

  it("closes tabs cleanly and returns to the greeting tab when the last tab closes", () => {
    const id = seq();
    let state = createInitialAssistantTabs("/ws", id);
    state = openAssistantTab(state, uuid(1), "对话 1", () => false, id);
    state = openAssistantTab(state, uuid(2), "对话 2", () => true, id);
    state = openAssistantTab(state, uuid(3), "对话 3", () => true, id);
    // Focus middle tab and close it: focus moves to its right neighbour.
    state = { ...state, activeTabId: state.tabs[1].tabId };
    state = closeAssistantTab(state, state.tabs[1].tabId, id);
    expect(state.tabs.map(tab => tab.conversationId)).toEqual([uuid(1), uuid(3)]);
    expect(activeAssistantTab(state).conversationId).toBe(uuid(3));

    // Deleting a conversation removes its tab; closing the final tab leaves an empty greeting tab.
    state = removeConversationTab(state, uuid(3), id);
    expect(state.tabs.map(tab => tab.conversationId)).toEqual([uuid(1)]);
    state = closeAssistantTab(state, state.tabs[0].tabId, id);
    expect(state.tabs).toHaveLength(1);
    expect(activeAssistantTab(state)).toMatchObject({ conversationId: null, title: "新对话" });
  });

  it("routes external requests into a fresh conversation without disturbing existing conversations or drafts", () => {
    const id = seq();
    let state = createInitialAssistantTabs("/ws", id);

    // Active tab is an untouched empty "新对话": reuses it in place.
    expect(targetTabForExternalRequest(state, () => false, id)).toBe(state);

    // Active empty tab already has a draft: opens a fresh tab instead of overwriting the draft.
    const fromEmptyWithDraft = targetTabForExternalRequest(state, tab => tab.tabId === state.activeTabId, id);
    expect(fromEmptyWithDraft.tabs).toHaveLength(2);
    expect(activeAssistantTab(fromEmptyWithDraft).tabId).toBe(fromEmptyWithDraft.tabs[1].tabId);

    // Existing conversation (even when idle): opens a new empty tab rather than appending to it.
    state = openAssistantTab(state, uuid(1), "长任务", () => false, id);
    const fromExisting = targetTabForExternalRequest(state, () => false, id);
    expect(fromExisting.tabs).toHaveLength(2);
    expect(activeAssistantTab(fromExisting).conversationId).toBeNull();

    // Switching back to the existing conversation while an untouched empty tab exists: reuses that empty tab.
    const backToExisting = { ...fromExisting, activeTabId: fromExisting.tabs[0].tabId };
    const reusedEmpty = targetTabForExternalRequest(backToExisting, () => false, id);
    expect(reusedEmpty.tabs).toHaveLength(2);
    expect(activeAssistantTab(reusedEmpty).tabId).toBe(fromExisting.tabs[1].tabId);

    // Existing empty tab has a draft: creates another fresh tab instead of overwriting the draft.
    const withDraft = targetTabForExternalRequest(
      backToExisting,
      tab => tab.tabId === fromExisting.tabs[1].tabId,
      id
    );
    expect(withDraft.tabs).toHaveLength(3);
    expect(activeAssistantTab(withDraft).tabId).toBe(withDraft.tabs[2].tabId);
  });

  it("reopens a closed conversation waiting for approval and reconciles titles and deletions", () => {
    const id = seq();
    let state = createInitialAssistantTabs("/ws", id);
    // Replaces sole untouched empty tab.
    state = ensureAssistantTab(state, uuid(9), "批量整理目录", id);
    expect(state.tabs).toHaveLength(1);
    expect(activeAssistantTab(state)).toMatchObject({ conversationId: uuid(9), title: "批量整理目录" });

    // Reconciles titles and prunes conversations missing from history unless still live.
    state = openAssistantTab(state, uuid(10), "已删除", () => true, id);
    state = openAssistantTab(state, uuid(11), "刚发送", () => true, id);
    state = reconcileAssistantTabs(
      state,
      [{ id: uuid(9), title: "整理高一试卷", createdAt: 1, updatedAt: 2 }],
      new Set([uuid(11)]),
      true,
      id
    );
    expect(state.tabs.map(tab => [tab.conversationId, tab.title])).toEqual([
      [uuid(9), "整理高一试卷"],
      [uuid(11), "刚发送"]
    ]);
  });

  it("persists up to 10 most recent tabs per workspace and keeps the active tab on reload", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key)
    });
    try {
      const id = seq();
      let state = createInitialAssistantTabs("/ws", id);
      for (let i = 1; i <= MAX_SAVED_ASSISTANT_TABS + 2; i++) {
        state = openAssistantTab(state, uuid(i), `对话 ${i}`, tab => Boolean(tab.conversationId), id);
      }
      // Make the very first tab active so saving must keep it within the 10-tab cap.
      state = { ...state, activeTabId: state.tabs[0].tabId };
      saveAssistantTabs(state);

      const restored = loadAssistantTabs("/ws", id);
      expect(restored.tabs).toHaveLength(MAX_SAVED_ASSISTANT_TABS);
      expect(activeAssistantTab(restored).conversationId).toBe(uuid(1));
      expect(restored.tabs.map(tab => tab.conversationId)).toContain(uuid(MAX_SAVED_ASSISTANT_TABS + 2));

      // Saving when an empty tab is active restores the empty tab as active too.
      const withEmpty = newAssistantTab(restored, id);
      saveAssistantTabs(withEmpty);
      const restoredEmpty = loadAssistantTabs("/ws", id);
      expect(activeAssistantTab(restoredEmpty).conversationId).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
