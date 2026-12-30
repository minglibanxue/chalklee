import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AssistantMessage, Message } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BALANCE_PROBLEM, conversionServiceProblem, conversionServiceReason, isRateLimitFailure } from "../../../shared/conversion/failure";
import { conversionHeldText } from "../../../shared/conversion/tasks";
import { LocalAgentServer } from "../localServer";
import { cliErrorMessage, numberedBlocks } from "./agents";
import { cliReasoning, cliRequest, cliRequestStream } from "./request";
import { setCliRunHost } from "./runHost";

vi.mock("electron", () => ({ nativeImage: {} }));

const picture = (data: string) => ({ type: "image" as const, data, mimeType: "image/png" });
const at = 1;

describe("a conversion's request as one message to a command-line tool", () => {
  it("sends a single question as it is, with the system prompt, its sections and the tools offered", () => {
    const request = cliRequest([
      { role: "system", timestamp: at, content: "你是教学文档转录员。", sections: { format: "<format>只输出 JSON</format>" }, toolsAdded: [{ name: "finish", description: "完成", parameters: { type: "object" } }] },
      { role: "user", content: [{ type: "text", text: "转录这一页" }, { type: "text", text: "下方图片 ID：p1" }, picture("AAA")], timestamp: at }
    ]);
    expect(request.systemPrompt).toBe("你是教学文档转录员。\n\n<format>只输出 JSON</format>");
    expect(request.tools.map(tool => tool.name)).toEqual(["finish"]);
    expect(request.blocks).toEqual([{ type: "text", text: "转录这一页" }, { type: "text", text: "下方图片 ID：p1" }, picture("AAA")]);
  });

  it("tells a step that uses tools what was asked, said, called and returned, pictures in place, and where to go on", () => {
    const reply: AssistantMessage = {
      role: "assistant", content: [{ type: "thinking", thinking: "先看图" }, { type: "text", text: "先看题图。" }, { type: "toolCall", id: "c1", name: "inspect_figures", arguments: { ids: ["f1"] } }],
      api: "anthropic-messages", provider: "chalklee", model: "default", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "toolUse", timestamp: at
    };
    const messages: Message[] = [
      { role: "system", timestamp: at, content: "校对题图。", toolsAdded: [{ name: "inspect_figures", description: "看题图", parameters: { type: "object" } }, { name: "split_figure", description: "拆图", parameters: { type: "object" } }] },
      { role: "user", content: [{ type: "text", text: "整页如下" }, picture("PAGE")], timestamp: at },
      reply,
      { role: "toolResult", toolCallId: "c1", toolName: "inspect_figures", content: [{ type: "text", text: "f1 的裁片" }, picture("CROP")], isError: false, timestamp: at },
      { role: "system", timestamp: at, content: "", toolsRemoved: [{ name: "split_figure" }] }
    ];
    const request = cliRequest(messages);
    expect(request.tools.map(tool => tool.name)).toEqual(["inspect_figures"]);
    const shown = request.blocks.map(block => block.type === "text" ? block.text : `<${block.data}>`);
    expect(shown.slice(1)).toEqual([
      "【任务】", "整页如下", "<PAGE>", "【你的回复】\n先看题图。", '【你调用了工具 inspect_figures，已执行】\n参数：{"ids":["f1"]}',
      "【工具 inspect_figures 返回的结果】", "f1 的裁片", "<CROP>", expect.stringContaining("接着做")
    ]);
    // The thought is the tool's own and is not sent back.
    expect(shown.join("")).not.toContain("先看图");
  });

  it("numbers pictures for a tool that takes them as files ahead of the words", () => {
    const image = (name: string) => ({ path: `/tmp/${name}.png`, mimeType: "image/png", data: name });
    const { prompt, images } = numberedBlocks([{ type: "text", text: "下方图片 ID：p1" }, { type: "image", image: image("a") }, { type: "text", text: "下方图片 ID：p2" }, { type: "image", image: image("b") }]);
    expect(images.map(item => item.data)).toEqual(["a", "b"]);
    expect(prompt).toContain("下方图片 ID：p1\n[图片 1]\n下方图片 ID：p2\n[图片 2]");
  });

  it("matches effort to the conversion step and avoids forcing high effort for simple checks", () => {
    const levels = ["low", "medium", "high", "xhigh"] as const;
    expect(cliReasoning(undefined, levels)).toBe("low");
    expect(cliReasoning("off", levels)).toBe("low");
    expect(cliReasoning("high", levels)).toBe("high");
    expect(cliReasoning("max", levels)).toBe("xhigh");
    expect(cliReasoning("high")).toBeUndefined();
    expect(cliReasoning(undefined, ["high"])).toBeUndefined();
    expect(cliReasoning("high", ["high"])).toBe("high");
    expect(cliReasoning("off", ["low", "high", "max"])).toBe("low");
    expect(cliReasoning("medium", ["low", "high", "max"])).toBe("high");
    expect(cliReasoning("medium", ["low", "medium", "high"])).toBe("medium");
  });

  it("switches thought off for a step that asks for none where the tool can, and keeps the least level asked for", () => {
    const levels = ["off", "low", "high", "max"] as const;
    expect(cliReasoning(undefined, levels)).toBe("off");
    expect(cliReasoning("off", levels)).toBe("off");
    expect(cliReasoning("minimal", levels)).toBe("low");
    expect(cliReasoning("low", levels)).toBe("low");
    expect(cliReasoning("high", levels)).toBe("high");
  });

  it("says a plan's allowance is used up in the words a conversion knows a spent balance by, and not a rate limit", () => {
    const spent = cliErrorMessage("claude-code", "Claude AI usage limit reached · resets 3pm");
    expect(spent).toContain("额度已用完");
    expect(conversionServiceProblem(spent)).toBe(BALANCE_PROBLEM);
    expect(conversionServiceProblem(cliErrorMessage("codex", "You've hit your usage limit. Try again in 2 hours."))).toBe(BALANCE_PROBLEM);
    expect(conversionServiceProblem(cliErrorMessage("codebuddy", "429 额度已用尽，请访问以下链接，购买加量包以获取更多额度：https://www.codebuddy.cn/profile/usage"))).toBe(BALANCE_PROBLEM);
    expect(conversionServiceProblem(cliErrorMessage("doubao-cli", "429 近 7 天免费额度已用完"))).toBe(BALANCE_PROBLEM);
    const limited = cliErrorMessage("claude-code", "API Error: 429 rate_limit_error: Number of requests has exceeded your rate limit");
    expect(conversionServiceProblem(limited)).toBeUndefined();
    expect(isRateLimitFailure(limited)).toBe(true);
  });
  it("pauses a Doubao burst without suggesting a top-up, switching for balance or retrying immediately", () => {
    for (const raw of ["Too many requests. Please try again later.", "error code 710022004", "429 rate limit", "请求过于频繁"]) {
      const message = cliErrorMessage("doubao-cli", raw);
      expect(message).toContain("请求过于频繁");
      expect(conversionServiceProblem(message)).not.toBe(BALANCE_PROBLEM);
      expect(isRateLimitFailure(message)).toBe(false);
      expect(conversionHeldText(conversionServiceReason(message)!)).toBe("豆包 CLI 请求过于频繁，还没开始转换；稍后继续");
    }
    expect(cliErrorMessage("doubao-cli", "第 429 页的图片读取失败")).not.toContain("请求过于频繁");
  });

  it("asks for a Doubao sign-in only when the tool reports a login problem", () => {
    expect(conversionServiceReason(cliErrorMessage("doubao-cli", "auth_unavailable"))).toBe("豆包 CLI 没有返回转换结果");
    expect(conversionServiceReason(cliErrorMessage("doubao-cli", "login_required"))).toBe("豆包 CLI 尚未登录或登录已过期");
  });
});

/**
 * Stands in for Claude Code: logs what it was given, and either answers in its stream output or asks for a tool at the
 * run's MCP address and waits for the result, as Claude Code does.
 */
const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require("fs");
let input = "";
process.stdin.on("data", chunk => { input += chunk; });
process.stdin.on("end", async () => {
  fs.writeFileSync(process.env.FAKE_CLI_LOG, JSON.stringify({ args: process.argv.slice(2), input: JSON.parse(input), system: fs.readFileSync("system.md", "utf8") }));
  const out = value => process.stdout.write(JSON.stringify(value) + "\\n");
  if (process.env.FAKE_CLI_SCENARIO === "limit") { out({ type: "result", subtype: "error_during_execution", is_error: true, result: "Claude AI usage limit reached" }); process.exit(1); }
  if (process.env.FAKE_CLI_SCENARIO === "hang") {
    out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "正在看" } } });
    setInterval(() => undefined, 1000);
    return;
  }
  if (process.env.FAKE_CLI_SCENARIO === "tool") {
    fs.writeFileSync(process.env.FAKE_CLI_LOG + ".pid", String(process.pid));
    out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "先看题图。" } } });
    out({ type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "t1", name: "mcp__chalklee__inspect_figures", input: { ids: ["f1"] } }], usage: { input_tokens: 30, cache_read_input_tokens: 900, output_tokens: 12 } } });
    const server = JSON.parse(fs.readFileSync("mcp.json", "utf8")).mcpServers.chalklee;
    const call = (id, method, params) => fetch(server.url, { method: "POST", headers: { ...server.headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) });
    const listed = await (await call(1, "tools/list", {})).json();
    fs.writeFileSync(process.env.FAKE_CLI_LOG + ".tools", JSON.stringify(listed.result.tools.map(tool => tool.name)));
    // The result never comes: the run is stopped first.
    await call(2, "tools/call", { name: "inspect_figures", arguments: { ids: ["f1"] } });
    out({ type: "result", subtype: "success", usage: { input_tokens: 1, output_tokens: 1 } });
    return;
  }
  for (const text of ["{\\"questions\\":", "[]}"]) out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  out({ type: "result", subtype: "success", usage: { input_tokens: 40, cache_read_input_tokens: 100, cache_creation_input_tokens: 5, output_tokens: 7 } });
});
`;

describe.skipIf(process.platform === "win32")("a conversion's request answered by a command-line tool", () => {
  let state: string, bin: string, log: string, server: LocalAgentServer;
  const selected = { id: "default", api: "anthropic-messages", provider: "chalklee" };
  const ask = (messages: Message[], json = false) => cliRequestStream({
    provider: "claude-code", model: "default", levels: ["low", "medium", "high"], json, command: path.join(bin, "claude"),
    // The fake tool is a Node script, so `node` must be found beside it.
    searchPath: [bin, path.dirname(process.execPath)].join(path.delimiter)
  })(selected, { messages });

  beforeEach(async () => {
    state = await mkdtemp(path.join(tmpdir(), "chalklee-cli-request-"));
    bin = await mkdtemp(path.join(tmpdir(), "chalklee-cli-request-bin-"));
    log = path.join(state, "run.json");
    await writeFile(path.join(bin, "claude"), FAKE_CLAUDE);
    await chmod(path.join(bin, "claude"), 0o755);
    process.env.FAKE_CLI_LOG = log;
    server = new LocalAgentServer({ port: 0, rendererDirectory: state, createMcp: () => { throw new Error("unused"); }, invoke: async () => undefined });
    await server.start();
    setCliRunHost(createMcp => server.registerRun(createMcp));
  });
  afterEach(async () => {
    delete process.env.FAKE_CLI_LOG; delete process.env.FAKE_CLI_SCENARIO;
    setCliRunHost(undefined);
    await server.close();
    await Promise.all([state, bin].map(directory => rm(directory, { recursive: true, force: true })));
  });

  it("answers with no tools of its own, the words and pictures in order, and reports what it used", async () => {
    const reply = await ask([
      { role: "system", timestamp: at, content: "你是教学文档转录员。" },
      { role: "user", content: [{ type: "text", text: "下方图片 ID：p1" }, picture("UEFHRQ==")], timestamp: at }
    ], true).result();
    expect(reply.stopReason).toBe("stop");
    expect(reply.content).toEqual([{ type: "text", text: '{"questions":[]}' }]);
    expect(reply.usage).toMatchObject({ input: 40, cacheRead: 100, cacheWrite: 5, output: 7 });
    const run = JSON.parse(await readFile(log, "utf8")) as { args: string[]; input: { message: { content: unknown[] } }; system: string };
    expect(run.system).toBe("你是教学文档转录员。\n\n只输出一个 JSON 对象，不加代码块标记，前后也不加任何说明。");
    expect(run.input.message.content).toEqual([{ type: "text", text: "下方图片 ID：p1" }, { type: "image", source: { type: "base64", media_type: "image/png", data: "UEFHRQ==" } }]);
    // None of its own tools, and the least thought when the request asks for none.
    expect(run.args.slice(run.args.indexOf("--tools"), run.args.indexOf("--tools") + 2)).toEqual(["--tools", ""]);
    expect(run.args.slice(run.args.indexOf("--effort"), run.args.indexOf("--effort") + 2)).toEqual(["--effort", "low"]);
  });

  it("stops the run once it asks for a tool, and hands the call back as a model would", async () => {
    process.env.FAKE_CLI_SCENARIO = "tool";
    const started = Date.now();
    const reply = await ask([
      { role: "system", timestamp: at, content: "校对题图。", toolsAdded: [{ name: "inspect_figures", description: "看题图", parameters: { type: "object", properties: { ids: { type: "array" } } } }] },
      { role: "user", content: "整页如下", timestamp: at }
    ]).result();
    expect(Date.now() - started).toBeLessThan(8000);
    expect(reply.stopReason).toBe("toolUse");
    expect(reply.content[0]).toEqual({ type: "text", text: "先看题图。" });
    expect(reply.content[1]).toMatchObject({ type: "toolCall", name: "inspect_figures", arguments: { ids: ["f1"] } });
    // Stopped before it said how much it used in all: what it said with the call counts.
    expect(reply.usage).toMatchObject({ input: 30, cacheRead: 900, output: 12 });
    expect(JSON.parse(await readFile(`${log}.tools`, "utf8"))).toEqual(["inspect_figures"]);
    const pid = Number(await readFile(`${log}.pid`, "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), { timeout: 5000 });
  });

  it("says a used-up allowance as a spent balance", async () => {
    process.env.FAKE_CLI_SCENARIO = "limit";
    const reply = await ask([{ role: "user", content: "转录", timestamp: at }]).result();
    expect(reply.stopReason).toBe("error");
    expect(conversionServiceProblem(reply.errorMessage ?? "")).toBe(BALANCE_PROBLEM);
  });

  it("stops a reply that takes longer than its step allows, as a service's is stopped", async () => {
    process.env.FAKE_CLI_SCENARIO = "hang";
    const started = Date.now();
    const reply = await cliRequestStream({
      provider: "claude-code", model: "default", answerTimeoutMs: 1500, command: path.join(bin, "claude"), searchPath: [bin, path.dirname(process.execPath)].join(path.delimiter)
    })(selected, { messages: [{ role: "user", content: "转录", timestamp: at }] }).result();
    expect(reply.stopReason).toBe("error");
    expect(reply.errorMessage).toBe("模型请求超时，请重试。");
    expect(Date.now() - started).toBeLessThan(8000);
  });

  it("is stopped with the conversion", async () => {
    process.env.FAKE_CLI_SCENARIO = "hang";
    const stop = new AbortController();
    const reply = cliRequestStream({ provider: "claude-code", model: "default", command: path.join(bin, "claude"), searchPath: [bin, path.dirname(process.execPath)].join(path.delimiter) })(
      selected, { messages: [{ role: "user", content: "转录", timestamp: at }] }, { signal: stop.signal });
    await vi.waitFor(() => readFile(log, "utf8"));
    stop.abort();
    expect((await reply.result()).stopReason).toBe("aborted");
  });
});
