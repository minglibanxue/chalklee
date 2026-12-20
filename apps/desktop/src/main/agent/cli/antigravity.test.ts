import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAntigravity } from "./antigravity";
import type { CliEvent } from "./events";
import { cliModelThinking, listCliModels } from "./models";
import { cliRequestStream } from "./request";
import { testCliConnection } from "./run";
import { setCliRunHost } from "./runHost";

vi.mock("electron", () => ({ nativeImage: {} }));

const session = "11111111-2222-4333-8444-555555555555";
const fake = String.raw`#!/usr/bin/env node
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const log = process.env.AGY_TEST_LOG, scenario = process.env.AGY_TEST_CASE;
const sessionId = "${session}";
const args = process.argv.slice(2);
if (args[0] === "conversations") {
  fs.writeFileSync(log + ".clean", JSON.stringify(args));
  process.exit(0);
}
if (args[0] === "models") {
  console.log("Fetching available models...\ndemo-high\tDemo (High)\ndemo-low\tDemo (Low)\nother\tOther");
  process.exit(0);
}
assert.equal(args[0],"acp");
const base = path.join(process.env.HOME,".gemini","antigravity-cli");
const config = JSON.parse(fs.readFileSync(path.resolve(base,args[args.indexOf("--cli_dir_name")+1],"settings.json")));
assert.equal(config.toolPermission,"strict");
assert.ok(config.permissions.deny.includes("command(*)") && config.permissions.deny.includes("read_file(*)"));
assert.equal(config.model,"Demo (High)");
assert.ok(!fs.existsSync(path.join(process.env.HOME,".gemini","config","hooks.json")));
const send = o => console.log(JSON.stringify({jsonrpc:"2.0",...o}));
const update = update => send({method:"session/update",params:{sessionId,update}});
let server, model, effort;
const tool = (id, name, ServerName, ToolName) => ({toolCallId:String(id),name,rawInput:{ServerName,ToolName,Arguments:{page:1}}});
const ask = (id,call,sid=sessionId) => send({id,method:"session/request_permission",params:{sessionId:sid,toolCall:call,
  options:[{kind:"allow_once",optionId:"yes"},{kind:"reject_once",optionId:"no"}]}});
require("node:readline").createInterface({input:process.stdin}).on("line",line=>{
  const {id,method,params,result}=JSON.parse(line);
  if(method==="initialize") return send({id,result:{protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true},promptCapabilities:{image:true}}}});
  if(method==="session/new"){
    if(scenario==="login") return send({id,error:{code:-32000,message:"Authentication required"}});
    if(scenario==="unsafe") return send({id,result:{sessionId:"--older-than=1d",modes:{currentModeId:"auto"}}});
    [server]=params.mcpServers;
    return send({id,result:{sessionId,modes:{currentModeId:"default"}}});
  }
  if(method==="session/set_model"){model=params.modelId;return send({id,result:{}});}
  if(method==="session/set_config_option"){effort=params.value;return send({id,result:{}});}
  if(method==="session/prompt"){
    fs.writeFileSync(log,JSON.stringify({model,effort,prompt:params.prompt,tools:!!server}));
    if(scenario==="hang") return;
    if(server){
      assert.deepEqual(server.headers,[{name:"Authorization",value:"Bearer temporary"}]);
      return ask(10,tool(10,"run_command",server.name,"inspect"));
    }
    if(scenario==="connect"){
      for(const text of ["连接","成功"])update({sessionUpdate:"agent_message_chunk",content:{type:"text",text}});
      return;
    }
    update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:'{"page":1}'}});
    return send({id,result:{stopReason:"end_turn",usage:{inputTokens:30,outputTokens:5}}});
  }
  assert.equal(result.outcome.optionId,id===14?"yes":"no");
  if(id===10) return ask(11,tool(11,"call_mcp_tool","outside","inspect"));
  if(id===11) return ask(12,tool(12,"call_mcp_tool",server.name,"other"));
  const call=tool(14,"call_mcp_tool",server.name,"inspect");
  if(id===12) return ask(13,call,"other-session");
  if(id===13){update({...call,sessionUpdate:"tool_call"});return ask(14,call);}
  if(id===14) return ask(15,call);
  update({sessionUpdate:"tool_call_update",toolCallId:"14",status:"completed",rawOutput:"ok"});
  update({sessionUpdate:"agent_message_chunk",content:{type:"text",text:"已检查。"}});
  send({id:3,result:{stopReason:"end_turn"}});
});
`;

describe.skipIf(process.platform === "win32")("Antigravity CLI", () => {
  let directory: string, command: string, log: string, profile: string;
  const provider = "antigravity", model = "demo-high", searchPath = path.dirname(process.execPath);
  const openRun = () => ({ url: "http://127.0.0.1/mcp/run", token: "temporary", dispose() {} });
  const test = (signal = AbortSignal.timeout(5000)) => testCliConnection({ provider, model, command, signal, openRun, searchPath });
  const cleaned = () => vi.waitFor(async () => {
    expect(JSON.parse(await readFile(log + ".clean", "utf8"))).toEqual(["conversations", "clean", "--yes", session]);
  }, { timeout: 3000 });

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "chalklee-agy-"));
    const home = path.join(directory, "account");
    vi.spyOn(os, "homedir").mockReturnValue(home);
    profile = path.join(home, ".gemini", "antigravity-cli");
    await mkdir(profile, { recursive: true });
    await mkdir(path.join(home, ".gemini", "config"));
    await writeFile(path.join(home, ".gemini", "config", "hooks.json"), "{}");
    await writeFile(path.join(profile, "settings.json"), JSON.stringify({ model: "Demo (High)", toolPermission: "always-proceed" }));
    command = path.join(directory, "local agy");
    await writeFile(command, fake, { mode: 0o700 });
    log = path.join(directory, "run");
    vi.stubEnv("AGY_TEST_LOG", log);
    setCliRunHost(openRun);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    setCliRunHost(undefined);
    await rm(directory, { recursive: true, force: true });
  });

  it("lists account models without a prompt and follows the selected label and available effort variants", async () => {
    expect(await listCliModels(provider, command)).toEqual(["demo-high", "demo-low", "other"]);
    expect(await cliModelThinking(provider, "default", command)).toEqual({ levels: ["low", "high"], modelByLevel: { low: "demo-low", high: "demo-high" } });
    await expect(readFile(log)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("tests the selected model without tools and cleans up only the newly created session", async () => {
    vi.stubEnv("AGY_TEST_CASE", "connect");
    await expect(test()).resolves.toBe("连接成功");
    await cleaned();
    expect(JSON.parse(await readFile(log, "utf8"))).toMatchObject({ model, tools: false, prompt: [{}, { text: "请只回复：连接成功" }] });
    expect(JSON.parse(await readFile(path.join(profile, "settings.json"), "utf8")).toolPermission).toBe("always-proceed");
  });

  it("reports sign-in failures without starting a conversation or running clean", async () => {
    vi.stubEnv("AGY_TEST_CASE", "login");
    await expect(test()).rejects.toThrow("agy login");
    await expect(readFile(log + ".clean")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("stops before sending a prompt in auto mode and never passes an invalid session ID to clean", async () => {
    vi.stubEnv("AGY_TEST_CASE", "unsafe");
    await expect(test()).rejects.toThrow("默认权限模式");
    await expect(readFile(log)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(log + ".clean")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("allows only a single use of the current session's offered tool", async () => {
    const events: CliEvent[] = [];
    const exit = await runAntigravity({ program: command, env: process.env, signal: AbortSignal.timeout(5000) }, {
      directory, model: "default", systemPrompt: "", mcp: openRun(), tools: ["inspect"], blocks: [{ type: "text", text: "检查" }]
    }, event => events.push(event));
    expect(exit.code).toBe(0);
    expect(events).toEqual([
      { type: "toolStart", id: "14", name: "inspect", args: { page: 1 } },
      { type: "toolEnd", id: "14", isError: false, result: "ok" },
      { type: "text", text: "已检查。" }, { type: "done" }
    ]);
  });

  it("passes conversion pages in order with the step's own effort level", async () => {
    const blocks = [{ type: "text" as const, text: "第一页" }, { type: "image" as const, data: "AQ==", mimeType: "image/png" }, { type: "text" as const, text: "结束" }];
    const reply = await cliRequestStream({ provider, model, command, levels: ["low", "high"], searchPath, json: true })(
      { provider, api: "anthropic-messages", id: model }, { messages: [{ role: "user", content: blocks, timestamp: 1 }] }).result();
    expect(reply).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: '{"page":1}' }], usage: { input: 30, output: 5 } });
    expect(JSON.parse(await readFile(log, "utf8"))).toMatchObject({ model, effort: "low", prompt: [{ text: expect.stringContaining("JSON") }, ...blocks] });
  });

  it("cleans up after cancellation", async () => {
    vi.stubEnv("AGY_TEST_CASE", "hang");
    const stop = new AbortController();
    const result = test(stop.signal);
    await vi.waitFor(() => readFile(log), { timeout: 3000 });
    stop.abort();
    await expect(result).rejects.toThrow("超时");
    await cleaned();
  });
});
