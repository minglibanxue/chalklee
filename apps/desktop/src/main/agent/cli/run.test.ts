import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssistantEvent, AssistantUiContext } from "../../../shared/agent/assistant";
import { AssistantMemory } from "../assistant/memory";
import { AssistantService } from "../assistant/service";
import { EditorReadTimeout } from "../editorBridge";
import { LocalAgentServer } from "../localServer";
import { AgentWorkspaceService } from "../workspace";
import { writeWorkspaceTagTree } from "../../questionBank/questionIndex";
import { doubaoSessionsForgotten } from "./doubao";
import { testCliConnection } from "./run";
import { setCliRunHost } from "./runHost";

vi.mock("electron", () => ({ nativeImage: {} }));

/**
 * Stands in for Claude Code: logs what it was given, asks to trash a file through the run's MCP address the way
 * Claude Code does, and prints Claude Code's stream output.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("fs");
let input = "";
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", async () => {
  fs.appendFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ args: process.argv.slice(2), input, system: fs.readFileSync("system.md", "utf8") }) + "\\n");
  if (process.env.FAKE_CLI_SCENARIO === "login") { process.stderr.write("Error: Not logged in · Please run /login\\n"); process.exit(1); }
  const out = value => process.stdout.write(JSON.stringify(value) + "\\n");
  if (process.env.FAKE_CLI_SCENARIO === "hang") {
    fs.writeFileSync(process.env.FAKE_CLI_LOG + ".pid", String(process.pid));
    out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "正在看" } } });
    setInterval(() => undefined, 1000);
    return;
  }
  // The connection test's reply, after which the tool would still take a while to end its turn.
  if (process.env.FAKE_CLI_SCENARIO === "connected") {
    fs.writeFileSync(process.env.FAKE_CLI_LOG + ".pid", String(process.pid));
    for (const text of ["连接", "成功"]) out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
    setInterval(() => undefined, 1000);
    return;
  }
  // As Claude Code says it is signed out: as a reply, then a failed result.
  if (process.env.FAKE_CLI_SCENARIO === "signed-out-reply") {
    out({ type: "assistant", message: { id: "m1", content: [{ type: "text", text: "Invalid API key · Please run /login" }] } });
    out({ type: "result", subtype: "success", is_error: true, result: "Invalid API key · Please run /login" });
    process.exit(1);
  }
  const ask = async (name, id) => {
    out({ type: "assistant", message: { id: "m" + id, content: [{ type: "tool_use", id: "t" + id, name: "mcp__chalklee__" + name, input: { path: "旧试卷.chalklee" } }] } });
    const server = JSON.parse(fs.readFileSync("mcp.json", "utf8")).mcpServers.chalklee;
    const response = await fetch(server.url, { method: "POST", headers: { ...server.headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: { path: "旧试卷.chalklee" } } }) });
    const { result } = await response.json();
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t" + id, content: result.content, is_error: Boolean(result.isError) }] } });
    return result;
  };
  if (process.env.FAKE_CLI_SCENARIO === "cite") {
    const result = await ask("document_questions", 1);
    const { fileRef } = JSON.parse(result.content[0].text);
    out({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "请看 " + fileRef }] } });
    out({ type: "result", subtype: "success" });
    return;
  }
  if (process.env.FAKE_CLI_SCENARIO === "trash") await ask("file_trash", 1);
  if (process.env.FAKE_CLI_SCENARIO === "questions") await ask("document_questions", 1);
  if (process.env.FAKE_CLI_SCENARIO === "silent-editor") {
    for (let id = 1; id <= 4; id++) await ask("document_questions", id);
  }
  for (const text of ["已移到", "废纸篓。"]) out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  out({ type: "assistant", message: { id: "m2", content: [{ type: "text", text: "已移到废纸篓。" }] } });
  out({ type: "result", subtype: "success", usage: { input_tokens: 10, output_tokens: 5 } });
});
`;

// ACP sends notifications, permission requests and responses on the same pipe. Exercise the actual
// stdio relay against the run's private MCP server, including the confirmation that holds up the call.
const FAKE_DOUBAO = String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict");
// The account's session list and deletion, as the CLI offers them; every session asked something is listed.
const sessions = process.env.FAKE_CLI_LOG + ".doubao";
if (process.argv[2] === "delete") {
  require("node:fs").appendFileSync(sessions, "delete " + process.argv.slice(3).join(" ") + "\n");
  process.exit(0);
}
// A signed-in account can still be out of requests.
if (process.argv[2] === "auth") {
  assert.deepEqual(process.argv.slice(3), ["status", "--verify"]);
  if (process.env.FAKE_CLI_SCENARIO === "login") { console.log("login_required: 当前未登录"); process.exit(1); }
  console.log("登录成功，账号已通过验证\n用户 ID：1\n设备 ID：2");
  process.exit(0);
}
if (process.argv[2] === "--list") {
  const asked = require("node:fs").readFileSync(sessions, "utf8").split("\n").filter(line => line.startsWith("asked ")).map(line => line.slice(6));
  console.log("[cli-chat] {}");
  console.log(JSON.stringify({type:"result",is_error:false,result:{type:"session_list",sessions:[
    {session_id:"123",cwd:"/Users/teacher/notes"}, ...asked.map((cwd, index) => ({session_id:String(900 + index),cwd}))
  ]}}));
  process.exit(0);
}
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");
const send = value => console.log(JSON.stringify({jsonrpc:"2.0", ...value}));
const sessionId = "test";
const update = update => send({method:"session/update",params:{sessionId,update}});
const scenario = process.env.FAKE_CLI_SCENARIO;
const connection = scenario === "connected" || scenario === "quota";
const images = scenario === "picture" || scenario === "skipped";
const modern = scenario !== "picture";
const metadata = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "doubao", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
let args = images ? {} : {path:"旧试卷.chalklee"};
let server, relay, replies, folder;
const permission = (id, title) => send({id,method:"session/request_permission",params:{sessionId,
  toolCall:{kind:"other",toolCallId:"step" + id,title,rawInput:args}, options:[{kind:"allow_once",optionId:"ok"},{kind:"reject_once",optionId:"no"}]}});
const call = async (id,method,params) => {
  if (modern) params._meta = metadata;
  relay.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params}) + "\n");
  const reply = JSON.parse((await replies.next()).value);
  assert.equal(reply.id,id);
  if (modern && reply.result) assert.equal(reply.result.resultType,"complete");
  return reply;
};
createInterface({ input: process.stdin }).on("line", async line => {
  const {id,method,params,result} = JSON.parse(line);
  if (method === "initialize") {
    if (scenario === "login") return send({id,error:{code:-32000,message:"login_required: 当前未登录"}});
    assert.deepEqual(process.argv.slice(2), ["acp","serve","--permission-mode","default",...(connection ? ["--model","4"] : [])]);
    send({id,result:{protocolVersion:1}});
  } else if (method === "session/new") {
    assert.deepEqual(require("node:fs").readdirSync(params.cwd), []);
    folder = params.cwd;
    if (connection) {
      assert.deepEqual(params.mcpServers, []);
      return send({id,result:{sessionId,modes:{currentModeId:"default"}}});
    }
    [server] = params.mcpServers;
    relay = spawn(server.command,server.args,{env:Object.fromEntries(server.env.map(({name,value})=>[name,value]))});
    replies = createInterface({input:relay.stdout})[Symbol.asyncIterator]();
    const file = require("node:path").resolve(folder,server.args[0]) + ".json";
    if (modern) {
      const discovery = (await call("discover","server/discover",{})).result;
      assert.ok(discovery.supportedVersions.includes("2026-07-28") && discovery.capabilities.tools);
      assert.equal(discovery.cacheScope,"private");
      assert.equal(discovery.ttlMs,0);
      assert.equal((await call(0,"subscriptions/listen",{})).error.code,-32601);
    } else {
      const init = (await call("init","initialize",{protocolVersion:"2025-11-25"})).result;
      assert.ok(init.capabilities.tools && init.serverInfo.name === "chalklee");
      assert.equal(init.protocolVersion,"2025-11-25");
    }
    assert.ok(require("node:fs").existsSync(file));
    const catalog = (await call(1,"tools/list",{})).result;
    assert.ok(!require("node:fs").existsSync(file));
    if (modern) assert.equal(catalog.cacheScope,"private");
    const listed = catalog.tools.map(tool=>tool.name);
    assert.equal(listed.includes("view_attachments"), images);
    assert.ok(listed.includes("file_trash") && !listed.includes("conversion_open"));
    send({id,result:{sessionId,modes:{currentModeId:"default"},configOptions:[{id:"_permissions",currentValue:"ask_always"}]}});
  } else if (method === "session/prompt") {
    require("node:fs").appendFileSync(sessions, "asked " + folder + "\n");
    if (connection) {
      assert.ok(params.prompt[0].text.includes("请只回复：连接成功"));
      if (scenario === "quota") return send({id,error:{code:-32001,message:"Too many requests"}});
      for (const text of ["连接","成功"]) update({sessionUpdate:"agent_message_chunk",content:{type:"text",text}});
      return;
    }
    if (images) {
      if (scenario === "skipped") {
        relay.stdin.end();
        update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"猜测的结果"}});
        return send({id:3,result:{stopReason:"end_turn"}});
      }
      update({sessionUpdate:"tool_call",kind:"read",status:"in_progress",title:"正在使用mcp__acp_ab12__view_attachments"});
      return permission(4, server.name + " / view_attachments");
    }
    assert.ok(params.prompt[0].text.includes("旧试卷"));
    if (scenario === "tags") {
      update({sessionUpdate:"tool_call",toolCallId:"starting",kind:"read",status:"in_progress",title:"继续处理任务中"});
      update({sessionUpdate:"tool_call_update",toolCallId:"starting",status:"completed"});
    }
    if (scenario === "questions" || scenario === "tags" || scenario === "late-execute") {
      const title = scenario === "questions" ? "正在使用mcp__acp_ab12__document_questions读取题目" : "正在使用" + server.name + "读取文档题目及相关信息";
      update({sessionUpdate:"tool_call",toolCallId:"description",kind:"read",status:"in_progress",locations:[],title});
      if (scenario === "late-execute") {
        update({sessionUpdate:"tool_call_update",toolCallId:"description",kind:"execute",status:"in_progress"});
        return;
      }
      return permission(5, server.name + " / document_questions");
    }
    if (scenario === "read") {
      update({sessionUpdate:"tool_call",kind:"read",status:"in_progress",title:"读取文件内容"});
      update({sessionUpdate:"tool_call",toolCallId:"image",kind:"read",status:"in_progress",title:"读取图片文件",rawInput:{path:"figure.png"}});
      update({sessionUpdate:"tool_call_update",toolCallId:"image",locations:[{path:"figure.png"}]});
      update({sessionUpdate:"tool_call_update",toolCallId:"image",status:"completed",rawOutput:{text:"图片内容"}});
      relay.stdin.end();
      update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"已核对题图。"}});
      return send({id:3,result:{stopReason:"end_turn"}});
    }
    if (scenario === "write") {
      update({sessionUpdate:"tool_call",kind:"edit",status:"in_progress",title:"写入文件"});
      return;
    }
    update({sessionUpdate:"tool_call",kind:"read",status:"in_progress",title:"正在使用mcp__acp_abc123__file_trash"});
    permission(1, "other / file_trash");
  } else if (id === 5) {
    assert.equal(result.outcome.optionId, "ok");
    const response = await call(2,"tools/call",{name:"document_questions",arguments:args});
    update({sessionUpdate:"tool_call_update",toolCallId:"step5",status:"completed",rawOutput:response.result});
    update({sessionUpdate:"tool_call_update",toolCallId:"description",kind:"read",status:"completed",locations:[{path:"mcp__acp_ab12__document_questions"}]});
    if (scenario === "tags") {
      const {questions,revision} = JSON.parse(response.result.content[0].text);
      const edits = questions.filter(q => !q.attrs.tags?.length).map(q => ({questionId:q.id,patch:{attrs:{tags:["三角形内角和"]}}}));
      args = {path:args.path,expectedRevision:revision,edits};
      return permission(6, server.name + " / question_update");
    }
    relay.stdin.end();
    assert.ok(response.result.content[0].text.includes("q1"));
    update({sessionUpdate:"tool_call",toolCallId:"lookup",kind:"read",status:"in_progress",locations:[],title:'正在查找文件 "**/tool-results/*document_questions*" …'});
    update({sessionUpdate:"tool_call",toolCallId:"progress",kind:"read",status:"in_progress",locations:[],title:"继续处理任务中"});
    update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"共一道题。"}});
    send({id:3,result:{stopReason:"end_turn"}});
  } else if (id === 6) {
    assert.equal(result.outcome.optionId, "ok");
    const response = await call(3,"tools/call",{name:"question_update",arguments:args});
    relay.stdin.end();
    update({sessionUpdate:"tool_call_update",toolCallId:"step6",status:"completed",rawOutput:response.result});
    update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"已补上标签。"}});
    send({id:3,result:{stopReason:"end_turn"}});
  } else if (id === 4) {
    assert.equal(result.outcome.optionId, "ok");
    const response = await call(2,"tools/call",{name:"view_attachments",arguments:{}});
    relay.stdin.end();
    const content = response.result.content;
    assert.deepEqual(content.filter(part=>part.type==="image").map(part=>part.data),["UEFHRQ=="]);
    update({sessionUpdate:"tool_call_update",toolCallId:"step4",status:"completed",rawOutput:response.result});
    update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"已看图"}});
    send({id:3,result:{stopReason:"end_turn"}});
  } else if (id === 1) {
    assert.equal(result.outcome.optionId, "no");
    permission(2, server.name + " / shell");
  } else if (id === 2) {
    assert.equal(result.outcome.optionId, "no");
    permission(3, server.name + " / file_trash");
  } else if (id === 3) {
    assert.equal(result.outcome.optionId, "ok");
    const response = await call(2,"tools/call",{name:"file_trash",arguments:args});
    relay.stdin.end();
    assert.equal(response.result.isError,true);
    update({sessionUpdate:"tool_call_update",toolCallId:"step3",status:"completed",rawOutput:response.result});
    update({sessionUpdate:"tool_call_update",toolCallId:"duplicate",status:"completed",rawOutput:response.result});
    for (const text of ["已","取消。"]) update({sessionUpdate:"agent_message_chunk",content:{type:"text",text}});
    send({id:3,result:{stopReason:"end_turn"}});
  }
});
`;

describe.skipIf(process.platform === "win32")("ChalkLee AI through a command-line tool", () => {
  let root: string, state: string, bin: string, log: string, events: AssistantEvent[], server: LocalAgentServer, service: AssistantService, ui: ReturnType<typeof vi.fn>;
  /** The program location set in the configuration, if any. */
  let command: string | undefined;
  let documents: AgentWorkspaceService | undefined;
  let provider: "claude-code" | "doubao-cli";
  let limitAssistantUsage: boolean;
  const context = (): AssistantUiContext => ({ workspaceRoot: root, activeDocument: { path: path.join(root, "期中试卷.chalklee"), name: "期中试卷.chalklee", kind: "chalklee", dirty: false }, selectedQuestion: null, openDocuments: [], basketCount: 0 });
  const settled = (conversationId: string, after = 0) => vi.waitFor(() => {
    const done = events.slice(after).find(event => event.type === "conversation" && event.conversation.id === conversationId && !event.conversation.running);
    if (!done || done.type !== "conversation") throw new Error("still running");
    return done.conversation;
  }, { timeout: 10_000 });
  const runs = async () => (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line) as { args: string[]; input: string; system: string });

  beforeEach(async () => {
    root = await realpath(await mkdtemp(path.join(tmpdir(), "chalklee-cli-")));
    state = await mkdtemp(path.join(tmpdir(), "chalklee-cli-state-"));
    bin = await mkdtemp(path.join(tmpdir(), "chalklee-cli-bin-"));
    log = path.join(state, "runs.jsonl");
    await writeFile(path.join(bin, "claude"), FAKE_CLAUDE);
    await chmod(path.join(bin, "claude"), 0o755);
    process.env.FAKE_CLI_LOG = log;
    events = [];
    command = undefined;
    documents = undefined;
    provider = "claude-code";
    limitAssistantUsage = false;
    ui = vi.fn(async () => ({}));
    server = new LocalAgentServer({ port: 0, rendererDirectory: state, createMcp: () => { throw new Error("unused"); }, invoke: async () => undefined });
    await server.start();
    service = new AssistantService({
      root: () => root, memory: new AssistantMemory(path.join(state, "memory.json")), stateDirectory: state, emit: event => events.push(event),
      runSettings: async () => ({ limitAssistantUsage, credentials: { baseUrl: "", model: "default", apiKey: "", cli: { provider, ...(command ? { command } : {}) } } }),
      budget: { requests: 1 },
      toolContext: () => ({
        documents: documents ?? {
          info: async (candidate: string) => ({ path: path.resolve(root, candidate), kind: "chalklee", relativePath: candidate }),
          readQuestions: async (candidate: string) => {
            if (process.env.FAKE_CLI_SCENARIO === "silent-editor") throw new EditorReadTimeout("文档未响应，请保存后重试。", "editor");
            return { path: path.resolve(root, candidate), questions: [{ id: "q1", number: "1" }] };
          },
          editedDocuments: () => [], undoneDocuments: () => []
        } as any,
        app: { searchQuestions: () => { throw new Error("unused"); }, ui: ui as any, startConversion: async () => { throw new Error("unused"); }, conversions: () => [], conversionAction: async () => undefined, tags: {} as never }
      }),
      openCliRun: createMcp => server.registerRun(createMcp),
      // The fake tool is a Node script, so `node` must be found beside it.
      cliSearchPath: [bin, path.dirname(process.execPath)].join(path.delimiter)
    });
  });
  afterEach(async () => {
    delete process.env.FAKE_CLI_LOG; delete process.env.FAKE_CLI_SCENARIO;
    await service.shutdown(); await server.close();
    // A run's Doubao session is deleted after it ends, with the fake tool and its log, which go next.
    await doubaoSessionsForgotten();
    await Promise.all([root, state, bin].map(directory => rm(directory, { recursive: true, force: true })));
  });

  it("includes the selected skill in the current CLI request only", async () => {
    documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn() });
    await mkdir(path.join(root, "技能"));
    const file = path.join(root, "技能", "出题.md");
    await writeFile(file, "# 基础练习\n按先易后难顺序列出八题");
    const attachedFiles = [{ path: file, name: "出题.md", kind: "md" as const, skill: "出题" }];
    const { conversationId } = await service.send({ text: "出一份练习", context: { ...context(), attachedFiles } });
    await settled(conversationId);
    const after = events.length;
    await service.send({ conversationId, text: "谢谢", context: context() });
    await settled(conversationId, after);
    const [first, second] = await runs();
    expect(first.input).toContain("按先易后难顺序列出八题");
    expect(second.input).not.toContain("按先易后难顺序列出八题");
  });

  it("runs the assistant's tools with their confirmation, and keeps the conversation for the next request", async () => {
    process.env.FAKE_CLI_SCENARIO = "trash";
    await mkdir(path.join(root, "技能"));
    await writeFile(path.join(root, "技能", "出单元巩固练习.md"), "---\nname: unit-practice\ndescription: 学完一个单元后出巩固练习\n---\n");
    const { conversationId } = await service.send({ text: "把旧试卷删掉", context: context() });
    // The card belongs to the step the tool reported, which the panel already shows.
    const approval = await vi.waitFor(() => {
      const event = events.find(item => item.type === "approval" && item.approval);
      if (event?.type !== "approval" || !event.approval) throw new Error("no approval yet");
      return event.approval;
    });
    expect(approval.title).toContain("旧试卷.chalklee");
    await vi.waitFor(() => {
      const shown = events.filter(event => event.type === "message" && event.message.role === "assistant").at(-1);
      expect(shown?.type === "message" && shown.message.role === "assistant" && shown.message.content).toEqual([expect.objectContaining({ type: "toolCall", id: approval.toolCallId, name: "file_trash" })]);
    });
    expect(ui).not.toHaveBeenCalled();
    service.approve(conversationId, approval.id, true);
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(ui).toHaveBeenCalledExactlyOnceWith({
      action: "file", operation: "trash", path: path.join(root, "旧试卷.chalklee"), keepQuestions: true
    });
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant", "toolResult", "assistant"]);
    expect(conversation.messages[2]).toMatchObject({ role: "toolResult", toolName: "file_trash", isError: false, text: expect.stringContaining("旧试卷.chalklee") });
    // Streamed text and the full message that repeats it show once.
    expect(conversation.messages[3]).toMatchObject({ role: "assistant", content: [{ type: "text", text: "已移到废纸篓。" }] });

    const [first] = await runs();
    expect(first.system).toContain("你是 ChalkLee AI");
    expect(first.system).toContain("只能使用 chalklee 提供的工具");
    expect(first.system).toContain("- 《出单元巩固练习》技能/出单元巩固练习.md：学完一个单元后出巩固练习");
    expect(first.args).toEqual(expect.arrayContaining(["--strict-mcp-config", "mcp__chalklee__file_trash"]));
    expect(first.args).not.toContain("mcp__chalklee__conversion_open");
    expect(JSON.parse(first.input).message.content[0].text).toContain("当前文档：期中试卷.chalklee");

    // The tool keeps no conversation of its own: the next run is given what came before.
    delete process.env.FAKE_CLI_SCENARIO;
    const after = events.length;
    await service.send({ conversationId, text: "谢谢", context: context() });
    expect((await settled(conversationId, after)).messages.map(message => message.role)).toEqual(["user", "assistant", "toolResult", "assistant", "user", "assistant"]);
    const second = JSON.parse((await runs())[1].input).message.content[0].text as string;
    expect(second).toMatch(/## 老师\n把旧试卷删掉[\s\S]*\[步骤 file_trash[\s\S]*已移到废纸篓。[\s\S]*现在需要你回应的消息：[\s\S]*谢谢/);
    // Earlier messages leave out the interface state they carried.
    expect(second.indexOf("当前文档")).toBeGreaterThan(second.indexOf("现在需要你回应的消息"));
  });

  it("routes only the current Doubao session's tools to the assistant and respects a declined action", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    const { conversationId } = await service.send({ text: "把旧试卷删掉", context: context() });
    const approval = await vi.waitFor(() => {
      const event = events.find(item => item.type === "approval" && item.approval);
      if (event?.type !== "approval" || !event.approval) throw new Error("no approval yet");
      return event.approval;
    }, { timeout: 4000 });
    expect(approval.title).toContain("旧试卷.chalklee");
    service.approve(conversationId, approval.id, false);
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(ui).not.toHaveBeenCalled();
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant", "toolResult", "assistant"]);
    expect(conversation.messages[1]).toMatchObject({ content: [{ type: "toolCall", id: approval.toolCallId, name: "file_trash" }] });
    expect(conversation.messages[2]).toMatchObject({ isError: true, toolName: "file_trash" });
    expect(conversation.messages[3]).toMatchObject({ content: [{ type: "text", text: "已取消。" }] });
  });

  it("lets Doubao announce task progress before the first tool and tag only untagged questions", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = "tags";
    documents = new AgentWorkspaceService({ workspace: async () => root, editorUrl: () => "", changed: vi.fn(), editGroup: "tags" });
    await writeWorkspaceTagTree(root, { groups: [{ id: "topic", name: "专题", children: ["三角形内角和"] }], tags: [] });
    const file = await documents.createDocument(".", "旧试卷", [
      { type: "question", stem: ["三角形的内角和是多少？"] },
      { type: "question", stem: ["计算正方形的面积。"], tags: ["面积"] }
    ]);
    const { conversationId } = await service.send({ text: "给旧试卷还没有标签的题补上标签", context: context() });
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    const results = conversation.messages.filter(message => message.role === "toolResult");
    expect(results.map(step => [step.toolName, step.isError])).toEqual([["document_questions", false], ["question_update", false]]);
    const tags = async () => (await documents!.readQuestions(file.path)).questions.map(q => q.attrs.tags ?? []);
    expect(await tags()).toEqual([["三角形内角和"], ["面积"]]);
    await service.undoRun(conversationId);
    expect(await tags()).toEqual([[], ["面积"]]);
  });

  it("keeps Doubao's answer after result lookup and progress notifications, recording only the approved call", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = "questions";
    const { conversationId } = await service.send({ text: "旧试卷有几道题？", context: context() });
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant", "toolResult", "assistant"]);
    expect(conversation.messages[2]).toMatchObject({ toolName: "document_questions", isError: false, text: expect.stringContaining("q1") });
    expect(conversation.messages[3]).toMatchObject({ content: [{ type: "text", text: "共一道题。" }] });
  });

  it("delivers a picture to Doubao without adding an attachment lookup to the chat history", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = "picture";
    const { conversationId } = await service.send({ text: "看这张图", context: context(), images: [{ data: "UEFHRQ==", mimeType: "image/png" }] });
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant"]);
    expect(conversation.messages[1]).toMatchObject({ role: "assistant", content: [{ type: "text", text: "已看图" }] });
  });

  it("does not take Doubao's answer about a picture it did not fetch, and deletes its session", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = "skipped";
    const { conversationId } = await service.send({ text: "看这张图", context: context(), images: [{ data: "UEFHRQ==", mimeType: "image/png" }] });
    const conversation = await settled(conversationId);
    expect(conversation.error).toContain("未能获取本次图片");
    // The session Doubao kept for this run is deleted from the teacher's account, and no other.
    await vi.waitFor(async () => expect(await readFile(`${log}.doubao`, "utf8")).toContain("delete 900 --yes"));
    expect(await readFile(`${log}.doubao`, "utf8")).not.toContain("delete 123");
  });

  it("keeps Doubao's answer after reading a file and a picture without putting their contents in the chat", async () => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = "read";
    const { conversationId } = await service.send({ text: "核对旧试卷的题图", context: context() });
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(conversation.messages).toMatchObject([{ role: "user" }, { role: "assistant", content: [{ type: "text", text: "已核对题图。" }] }]);
    expect(JSON.stringify(events)).not.toMatch(/figure\.png|图片内容/);
  });

  it.each([["login", "doubao login"], ["write", "已停止本次回答"], ["late-execute", "已停止本次回答"]])("handles Doubao %s without authorizing other operations", async (scenario, reason) => {
    provider = "doubao-cli";
    command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_SCENARIO = scenario;
    const { conversationId } = await service.send({ text: "看看旧试卷", context: context() });
    expect((await settled(conversationId)).error).toContain(reason);
    expect(ui).not.toHaveBeenCalled();
  });

  it("resolves the CLI tool's file reference in the panel and preserves its target for follow-ups", async () => {
    process.env.FAKE_CLI_SCENARIO = "cite";
    const { conversationId } = await service.send({ text: "找一下旧试卷", context: context() });
    const first = await settled(conversationId);
    expect(first.messages.at(-1)).toMatchObject({ content: [{ text: expect.stringContaining("[《旧试卷》](chalklee:") }] });
    delete process.env.FAKE_CLI_SCENARIO;
    const after = events.length;
    await service.send({ conversationId, text: "这份有几题？", context: context() });
    await settled(conversationId, after);
    expect(JSON.parse((await runs())[1].input).message.content[0].text).toContain("请看 [[F2]]（旧试卷.chalklee）");
  });

  it("counts CLI tool calls only while the global limit is enabled", async () => {
    process.env.FAKE_CLI_SCENARIO = "questions";
    limitAssistantUsage = true;
    const { conversationId } = await service.send({ text: "看看旧试卷", context: context() });
    const limited = await settled(conversationId);
    expect(limited.messages.find(message => message.role === "toolResult")).toMatchObject({ isError: true, text: expect.stringContaining("调用工具") });
    const after = events.length;
    limitAssistantUsage = false;
    await service.send({ conversationId, text: "继续", context: context() });
    const next = await settled(conversationId, after);
    expect(next.messages.findLast(message => message.role === "toolResult")).toMatchObject({ isError: false, text: expect.stringContaining("q1") });
  });

  it("ends a command-line run when it keeps trying to read a silent editor", async () => {
    process.env.FAKE_CLI_SCENARIO = "silent-editor";
    const { conversationId } = await service.send({ text: "读一下这份试卷", context: context() });
    const conversation = await settled(conversationId);
    expect(conversation.error).toBe("文档未响应，请保存后重试。");
    expect(conversation.messages.filter(message => message.role === "toolResult")).toHaveLength(2);
  });

  it("stops the tool when the teacher stops the reply", async () => {
    process.env.FAKE_CLI_SCENARIO = "hang";
    const { conversationId } = await service.send({ text: "看看这份试卷", context: context() });
    await vi.waitFor(() => expect(events.some(event => event.type === "message" && event.message.role === "assistant")).toBe(true));
    const pid = Number(await readFile(`${log}.pid`, "utf8"));
    service.abort(conversationId);
    const conversation = await settled(conversationId);
    expect(conversation.error).toBeNull();
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant"]);
    expect(conversation.messages[1]).toMatchObject({ stopReason: "aborted", content: [{ type: "text", text: "正在看" }] });
    expect(() => process.kill(pid, 0)).toThrow();
  });

  it("says when the tool is not signed in", async () => {
    process.env.FAKE_CLI_SCENARIO = "login";
    const { conversationId } = await service.send({ text: "你好", context: context() });
    const conversation = await settled(conversationId);
    expect(conversation.error).toContain("Claude Code CLI 尚未登录");
    expect(conversation.messages.map(message => message.role)).toEqual(["user", "assistant"]);
  });

  it("passes the connection test as soon as the tool replies, and fails it on any other reply", async () => {
    const test = (scenario: string) => {
      process.env.FAKE_CLI_SCENARIO = scenario;
      return testCliConnection({ provider: "claude-code", model: "default", openRun: createMcp => server.registerRun(createMcp), signal: AbortSignal.timeout(10_000), searchPath: [bin, path.dirname(process.execPath)].join(path.delimiter) });
    };
    await expect(test("connected")).resolves.toBe("连接成功");
    const pid = Number(await readFile(`${log}.pid`, "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    await expect(test("signed-out-reply")).rejects.toThrow("Claude Code CLI 尚未登录");
  });

  it("tests the selected Doubao model with a message and cleans up the test session", async () => {
    const command = path.join(bin, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    const test = (scenario: string) => {
      process.env.FAKE_CLI_SCENARIO = scenario;
      return testCliConnection({ provider: "doubao-cli", command, model: "4", openRun: createMcp => server.registerRun(createMcp), signal: AbortSignal.timeout(10_000), searchPath: path.dirname(process.execPath) });
    };
    await expect(test("connected")).resolves.toBe("连接成功");
    await vi.waitFor(async () => expect(await readFile(`${log}.doubao`, "utf8")).toContain("delete 900 --yes"));
    await expect(test("quota")).rejects.toThrow("请求过于频繁");
    await expect(test("login")).rejects.toThrow("doubao login");
  });

  it("says when the tool is not installed where the configuration says", async () => {
    command = path.join(bin, "missing", "claude");
    const { conversationId } = await service.send({ text: "你好", context: context() });
    expect((await settled(conversationId)).error).toContain("没有找到 Claude Code CLI");
  });
});
