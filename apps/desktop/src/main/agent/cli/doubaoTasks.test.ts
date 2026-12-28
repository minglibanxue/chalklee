import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BALANCE_PROBLEM, conversionServiceProblem } from "../../../shared/conversion/failure";
import { LocalAgentServer } from "../localServer";
import { doubaoSessionsForgotten } from "./doubao";
import { forgetDoubaoQuestions } from "./doubaoQuestions";
import { setDoubaoTaskTimings } from "./doubaoTasks";
import { cliRequestStream } from "./request";
import { setCliRunHost } from "./runHost";

vi.mock("electron", () => ({ nativeImage: {} }));

/**
 * Stands in for Doubao working through tasks: one question, then next_task and submit_answer through the run's stdio
 * relay, each call asked for first, as Doubao does. It answers what each task asks for; a JSON task first in words.
 */
const FAKE_DOUBAO = String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict");
const fs = require("node:fs");
const log = process.env.FAKE_CLI_LOG;
if (process.argv[2] === "delete") { fs.appendFileSync(log, "delete " + process.argv.slice(3).join(" ") + "\n"); process.exit(0); }
if (process.argv[2] === "--list") {
  const asked = fs.readFileSync(log, "utf8").split("\n").filter(line => line.startsWith("asked ")).map(line => line.slice(6));
  console.log(JSON.stringify({type:"result",result:{type:"session_list",sessions:asked.map((cwd, index) => ({session_id:String(900 + index),cwd}))}}));
  process.exit(0);
}
const { createInterface } = require("node:readline");
const { spawn } = require("node:child_process");
const send = value => console.log(JSON.stringify({jsonrpc:"2.0", ...value}));
const sessionId = "s";
const update = update => send({method:"session/update",params:{sessionId,update}});
const waiting = new Map();
let server, relay, replies, step = 100, called = 0;
const mcp = async (method, params) => {
  relay.stdin.write(JSON.stringify({jsonrpc:"2.0",id:++called,method,params}) + "\n");
  return JSON.parse((await replies.next()).value);
};
// Asks to use the tool, as Doubao does before each call, then calls it.
const use = async (name, args) => {
  const id = ++step;
  const title = name === "next_task" ? "正在领取任务" : "正在使用mcp__acp_ab12__" + name;
  update({sessionUpdate:"tool_call",toolCallId:"notice" + id,kind:"read",status:"in_progress",title});
  const answer = new Promise(resolve => waiting.set(id, resolve));
  send({id,method:"session/request_permission",params:{sessionId,toolCall:{kind:"other",toolCallId:"c" + id,title:server.name + " / " + name,rawInput:args},
    options:[{kind:"allow_once",optionId:"ok"},{kind:"reject_once",optionId:"no"}]}});
  assert.equal((await answer).outcome.optionId, "ok");
  const result = (await mcp("tools/call", {name, arguments: args})).result;
  update({sessionUpdate:"tool_call_update",toolCallId:"c" + id,status:result.isError ? "failed" : "completed",rawOutput:result});
  update({sessionUpdate:"tool_call_update",toolCallId:"notice" + id,kind:"read",status:"completed",locations:[{path:"mcp__acp_ab12__" + name}]});
  if (!result.isError) update({sessionUpdate:"tool_call",toolCallId:"progress" + id,kind:"read",status:"in_progress",title:"继续处理任务中"});
  return result;
};
const words = result => result.content.filter(part => part.type === "text").map(part => part.text).join("\n");
async function work(prompt) {
  assert.ok(prompt.includes("next_task") && prompt.includes("submit_answer"));
  update({sessionUpdate:"tool_call",toolCallId:"starting",kind:"read",status:"in_progress",title:"继续处理任务中"});
  update({sessionUpdate:"tool_call_update",toolCallId:"starting",status:"completed"});
  let result = await use("next_task", {});
  for (;;) {
    const task = words(result);
    if (task.includes("没有任务了")) break;
    if (task.includes("暂时没有新任务")) { result = await use("next_task", {}); continue; }
    fs.appendFileSync(log, "task " + JSON.stringify(task) + "\n");
    const pictures = result.content.filter(part => part.type === "image").map(part => part.data);
    if (pictures.length) {
      update({sessionUpdate:"tool_call",toolCallId:"picture",kind:"read",status:"in_progress",title:"读取图片文件"});
      update({sessionUpdate:"tool_call_update",toolCallId:"picture",status:"completed",locations:[{path:"page.png"}]});
    }
    if (task.includes("【这项任务可用的工具】")) {
      assert.ok(task.includes("read_page") && task.includes('"page"'));
      result = await use("submit_answer", {calls:[{name:"read_page",arguments:{page:2}}]});
    } else if (task.includes("JSON 对象填在 json")) {
      // An answer in words where JSON is asked for is sent back.
      const returned = await use("submit_answer", {text:"已看完两张图"});
      assert.equal(returned.isError, true);
      assert.ok(words(returned).includes("要求 JSON"));
      result = await use("submit_answer", {json:{pictures,order:task.indexOf("[图片 1]") < task.indexOf("下页")}});
    } else {
      result = await use("submit_answer", {text:"答：" + task.split("【内容】\n")[1].split("\n")[0]});
    }
  }
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"完成"}});
  send({id:3,result:{stopReason:"end_turn"}});
  relay.stdin.end();
}
createInterface({ input: process.stdin }).on("line", async line => {
  const {id,method,params,result} = JSON.parse(line);
  if (waiting.has(id)) { waiting.get(id)(result); waiting.delete(id); return; }
  if (method === "initialize") {
    assert.deepEqual(process.argv.slice(2), ["acp","serve","--permission-mode","default","--model","4","--effort","low"]);
    send({id,result:{protocolVersion:1}});
  } else if (method === "session/new") {
    if (process.env.FAKE_CLI_SCENARIO === "no-list") {
      return send({id,result:{sessionId,modes:{currentModeId:"default"}}});
    }
    [server] = params.mcpServers;
    relay = spawn(server.command,server.args,{env:Object.fromEntries(server.env.map(({name,value})=>[name,value]))});
    replies = createInterface({input:relay.stdout})[Symbol.asyncIterator]();
    assert.deepEqual((await mcp("tools/list",{})).result.tools.map(tool=>tool.name), ["next_task","submit_answer"]);
    fs.appendFileSync(log, "asked " + params.cwd + "\n");
    send({id,result:{sessionId,modes:{currentModeId:"default"},configOptions:[{id:"_permissions",currentValue:"ask_always"}]}});
  } else if (method === "session/prompt") {
    if (process.env.FAKE_CLI_SCENARIO === "no-list") {
      fs.appendFileSync(log, "unexpected prompt");
      return send({id,result:{stopReason:"end_turn"}});
    }
    if (process.env.FAKE_CLI_SCENARIO === "spent") {
      update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"近 7 天免费额度已用完，预计12月22日 15:54 恢复。开通订阅畅享更多额度。[开通豆包订阅](https://www.doubao.com/member/subscription)"}});
      relay.stdin.end();
      return send({id:3,result:{stopReason:"end_turn"}});
    }
    work(params.prompt[0].text).catch(error => { fs.appendFileSync(log, "failed " + error.message + "\n"); process.exit(1); });
  }
});
`;

describe.skipIf(process.platform === "win32")("Doubao answering a conversion's requests as tasks", () => {
  let state: string, log: string, command: string, server: LocalAgentServer;
  const selected = { id: "4", api: "openai-completions", provider: "chalklee" };

  beforeEach(async () => {
    state = await mkdtemp(path.join(tmpdir(), "chalklee-doubao-tasks-"));
    log = path.join(state, "doubao.log");
    await writeFile(log, "");
    command = path.join(state, "doubao");
    await writeFile(command, FAKE_DOUBAO, { mode: 0o700 });
    process.env.FAKE_CLI_LOG = log;
    setDoubaoTaskTimings({ waitMs: 200, idleMs: 600 });
    server = new LocalAgentServer({ port: 0, rendererDirectory: state, createMcp: () => { throw new Error("unused"); }, invoke: async () => undefined });
    await server.start();
    setCliRunHost(create => server.registerRun(create));
  });
  afterEach(async () => {
    setCliRunHost(undefined);
    await server.close();
    await doubaoSessionsForgotten();
    delete process.env.FAKE_CLI_LOG; delete process.env.FAKE_CLI_SCENARIO;
    setDoubaoTaskTimings({ waitMs: 25_000, idleMs: 60_000 });
    forgetDoubaoQuestions();
    await rm(state, { recursive: true, force: true });
  });

  it("answers one request after another in a single question, in each request's shape, then deletes the session", async () => {
    const ask = (json: boolean) => cliRequestStream({ provider: "doubao-cli", command, model: "4", levels: ["low", "medium", "high"], json, searchPath: path.dirname(process.execPath) });
    const pictures = await ask(true)(selected, { messages: [{
      role: "user", timestamp: 1, content: [
        { type: "text", text: "上页" }, { type: "image", data: "UEFHRQ==", mimeType: "image/png" },
        { type: "text", text: "下页" }, { type: "image", data: "Q1JPUA==", mimeType: "image/png" }
      ]
    }] }).result();
    expect(pictures.stopReason).toBe("stop");
    expect(JSON.parse((pictures.content[0] as { text: string }).text)).toEqual({ pictures: ["UEFHRQ==", "Q1JPUA=="], order: true });

    const tools = await ask(false)(selected, { messages: [
      { role: "system", content: "按页整理。", toolsAdded: [{ name: "read_page", description: "读一页原稿", parameters: { type: "object", properties: { page: { type: "number" } } } }] },
      { role: "user", timestamp: 2, content: "整理第二页" }
    ] as never }).result();
    expect(tools.stopReason).toBe("toolUse");
    expect(tools.content).toEqual([expect.objectContaining({ type: "toolCall", name: "read_page", arguments: { page: 2 } })]);

    const words = await ask(false)(selected, { messages: [{ role: "user", timestamp: 3, content: "第三项" }] }).result();
    expect(words.content).toEqual([{ type: "text", text: "答：第三项" }]);

    // All three in one question; once none comes for a while it ends, and its session is deleted from the account.
    await vi.waitFor(async () => expect(await readFile(log, "utf8")).toContain("delete 900 --yes"), { timeout: 5000 });
    const lines = (await readFile(log, "utf8")).split("\n");
    expect(lines.filter(line => line.startsWith("asked "))).toHaveLength(1);
    expect(lines.filter(line => line.startsWith("task "))).toHaveLength(3);
    expect(lines.some(line => line.startsWith("failed "))).toBe(false);
  });

  it("stops before sending a conversion prompt if the session did not read its tools", async () => {
    process.env.FAKE_CLI_SCENARIO = "no-list";
    const ask = cliRequestStream({ provider: "doubao-cli", command, model: "4", levels: ["low", "medium", "high"], searchPath: path.dirname(process.execPath) });
    const reply = await ask(selected, { messages: [{ role: "user", timestamp: 1, content: "整理试卷" }] }).result();
    expect(reply.stopReason).toBe("error");
    expect(reply.errorMessage).toContain("未能连接 ChalkLee AI 工具");
    expect(await readFile(log, "utf8")).not.toContain("unexpected prompt");
  });

  it("takes Doubao's answer that the account's allowance is spent for a spent allowance, so the conversion pauses", async () => {
    process.env.FAKE_CLI_SCENARIO = "spent";
    const ask = cliRequestStream({ provider: "doubao-cli", command, model: "4", levels: ["low", "medium", "high"], searchPath: path.dirname(process.execPath) });
    const reply = await ask(selected, { messages: [{ role: "user", timestamp: 1, content: "第一项" }] }).result();
    expect(reply.stopReason).toBe("error");
    expect(reply.errorMessage).toContain("额度已用完");
    expect(reply.errorMessage).toContain("12月22日 15:54 恢复");
    expect(reply.errorMessage).not.toContain("https://");
    expect(conversionServiceProblem(reply.errorMessage!)).toBe(BALANCE_PROBLEM);
    // Asked once: the request is not handed to another session that would be told the same.
    expect((await readFile(log, "utf8")).split("\n").filter(line => line.startsWith("asked "))).toHaveLength(1);
  });
});
