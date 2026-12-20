import { randomBytes } from "node:crypto";
import { mkdir, readFile, stat, symlink, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import { AI_CLI_DEFAULT_MODEL } from "../../../shared/settings/aiProviders";
import { appLog } from "../../diagnostics/log";
import type { CliRunInput } from "./agents";
import { cliResultText, type CliEvent } from "./events";
import { runCliProcess, type CliProcessOptions } from "./process";

const profile = () => path.join(os.homedir(), ".gemini", "antigravity-cli");

export async function antigravityModel(): Promise<string | undefined> {
  try {
    const { model } = JSON.parse(await readFile(path.join(profile(), "settings.json"), "utf8"));
    if (typeof model === "string" && model.trim()) return model.trim();
  } catch { /* The CLI can choose a model without a settings file. */ }
}

type Process = Pick<CliProcessOptions, "program" | "env" | "signal">;
type Input = Pick<CliRunInput, "model" | "reasoning" | "directory" | "systemPrompt" | "tools" | "mcp"> & {
  blocks: readonly (TextContent | ImageContent)[];
};
const rpc = (value: object) => JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n";

/**
 * agy discovers personal hooks, skills and MCP servers next to its application data. Give it a private home
 * with just its existing account directory linked in. Keep the run settings and logs outside that link.
 */
async function prepare(directory: string) {
  const cwd = path.join(directory, "work");
  const home = path.join(directory, "home");
  const data = path.join(home, ".gemini", "antigravity-cli");
  const settings = path.join(home, ".gemini", "run");
  await mkdir(cwd);
  await mkdir(settings, { recursive: true });
  await writeFile(path.join(settings, "settings.json"), JSON.stringify({
    model: await antigravityModel(), toolPermission: "strict", notifications: false,
    permissions: { deny: ["command(*)", "unsandboxed(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"] }
  }), { mode: 0o600 });
  if (await stat(profile()).then(info => info.isDirectory(), () => false)) await symlink(profile(), data, "junction");
  return { cwd, home, data, settings };
}

/** Only a full ID returned by session/new may be passed to clean. Without an ID the command targets other sessions. */
async function forgetSession(options: Process, cwd: string, session: string) {
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(session)) return;
  const exit = await runCliProcess({
    program: options.program, env: options.env, cwd, args: ["conversations", "clean", "--yes", session],
    stdin: "", signal: AbortSignal.timeout(10_000), onLine() {}
  }).catch(() => undefined);
  if (exit?.code !== 0) appLog.warn("[antigravity] 未能清理本次会话。");
}

/** A fresh ACP session, with the run's HTTP server and the pictures delivered over stdin. */
export async function runAntigravity(options: Process, input: Input, emit: (event: CliEvent) => void) {
  const { cwd, home, data, settings } = await prepare(input.directory);
  const server = "chalklee_" + randomBytes(6).toString("hex");
  const mcpServers = input.tools.length ? [{
    type: "http", name: server, url: input.mcp.url, headers: [{ name: "Authorization", value: "Bearer " + input.mcp.token }]
  }] : [];
  const instructions = input.tools.length
    ? `只使用本次会话的 ${server} 工具（${input.tools.join("、")}）。不要直接读写文件、执行命令或访问网络。`
    : "直接按要求作答，不使用任何工具。";
  const prompt = [
    { type: "text", text: [input.systemPrompt, instructions, "---"].join("\n\n") + "\n\n" },
    ...input.blocks.map(block => block.type === "image"
      ? { type: "image", mimeType: block.mimeType, data: block.data }
      : { type: "text", text: block.text })
  ];
  const stop = new AbortController();
  let session = "", pending = 1, method = "initialize", answered = false;
  const request = (params: object) => rpc({ id: pending, method, params });
  const started = new Set<string>(), granted = new Set<string>();
  try {
    const exit = await runCliProcess({
      program: options.program, cwd, env: { ...options.env, HOME: home, USERPROFILE: home },
      args: ["acp", "--disable-telemetry", "--include-default-customizations=false", "--cli_dir_name", path.relative(data, settings)],
      signal: AbortSignal.any([options.signal, stop.signal]), keepStdinOpen: true,
      stdin: request({ protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "ChalkLee", version: "1" } }),
      onLine(line, stdin) {
        if (!pending || options.signal.aborted) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg?.jsonrpc !== "2.0") return;
        const next = (name: string, params: object) => {
          method = name;
          pending++;
          stdin.write(request(params));
        };
        const finish = (error?: string) => {
          pending = 0;
          emit(error ? { type: "error", fatal: true, message: error } : { type: "done" });
          stdin.end();
          if (error) stop.abort();
        };
        const params = msg.params;
        const active = method === "session/prompt" && params?.sessionId === session;
        if (msg.method === "session/request_permission" && msg.id != null) {
          const call = params?.toolCall, id = call?.toolCallId;
          const raw = call?.rawInput;
          const allowed = active && call?.name === "call_mcp_tool" && raw?.ServerName === server && input.tools.includes(raw.ToolName)
            && typeof id === "string" && id && !granted.has(id);
          const kind = allowed ? "allow_once" : "reject_once";
          const choice = Array.isArray(params?.options) && params.options.find((o: { kind?: string }) => o?.kind === kind);
          if (allowed && choice) granted.add(id);
          const outcome = typeof choice?.optionId === "string" ? { outcome: "selected", optionId: choice.optionId } : { outcome: "cancelled" };
          stdin.write(rpc({ id: msg.id, result: { outcome } }));
          return;
        }
        if (msg.method) {
          if (msg.id != null) {
            stdin.write(rpc({ id: msg.id, error: { code: -32601, message: "Method not found" } }));
            return;
          }
          if (!active || msg.method !== "session/update") return;
          const update = params.update, type = update?.sessionUpdate;
          if ((type === "agent_message_chunk" || type === "agent_thought_chunk") && update.content?.type === "text" && typeof update.content.text === "string") {
            if (type === "agent_message_chunk" && update.content.text.trim()) answered = true;
            emit({ type: type === "agent_message_chunk" ? "text" : "thinking", text: update.content.text });
          }
          const id = update?.toolCallId, raw = update?.rawInput;
          if (typeof id !== "string" || !id) return;
          if (type === "tool_call" && update.name === "call_mcp_tool" && raw?.ServerName === server && input.tools.includes(raw.ToolName) && !started.has(id)) {
            started.add(id);
            emit({ type: "toolStart", id, name: raw.ToolName, args: raw.Arguments ?? {} });
          }
          if (type === "tool_call_update" && ["completed", "failed"].includes(update.status) && started.delete(id)) {
            emit({ type: "toolEnd", id, result: cliResultText(update.rawOutput), isError: update.status === "failed" });
          }
          return;
        }
        if (msg.id !== pending) return;
        if (msg.error) return finish(msg.error.code === -32000 ? "当前未登录。" : String(msg.error.message || "Antigravity 请求失败。"));
        const result = msg.result;
        if (method === "initialize") {
          const caps = result?.agentCapabilities;
          if (result?.protocolVersion !== 1 || (mcpServers.length && !caps?.mcpCapabilities?.http)) return finish("请更新 Antigravity CLI 后再试。");
          if (input.blocks.some(block => block.type === "image") && !caps?.promptCapabilities?.image) return finish("当前 Antigravity CLI 不支持图片，请更新后再试。");
          return next("session/new", { cwd, mcpServers });
        }
        if (method === "session/new") {
          if (typeof result?.sessionId !== "string" || !result.sessionId) return finish("未能创建 Antigravity 对话。");
          session = result.sessionId;
          if (result.modes?.currentModeId !== "default") return finish("无法启用 Antigravity 的默认权限模式。");
          if (input.model && input.model !== AI_CLI_DEFAULT_MODEL) return next("session/set_model", { sessionId: session, modelId: input.model });
        }
        if (method === "session/prompt") {
          if (result?.stopReason !== "end_turn") return finish("Antigravity 未完成本次回答。");
          if (result.usage) emit({ type: "usage", input: Number(result.usage.inputTokens) || 0, output: Number(result.usage.outputTokens) || 0 });
          return finish(answered ? undefined : "Antigravity 没有返回文字，请重试。");
        }
        if (input.reasoning && method !== "session/set_config_option") {
          return next("session/set_config_option", { sessionId: session, configId: "thought_level", value: input.reasoning === "off" ? "none" : input.reasoning });
        }
        next("session/prompt", { sessionId: session, prompt });
      }
    });
    if (pending && !exit.aborted && exit.code === 0) emit({ type: "error", fatal: true, message: "Antigravity 连接意外中断。" });
    return { ...exit, aborted: options.signal.aborted };
  } finally {
    await unlink(data).catch(() => undefined);
    if (session) await forgetSession(options, cwd, session);
  }
}
