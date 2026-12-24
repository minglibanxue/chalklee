import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, renameSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appLog } from "../../diagnostics/log";
import { AI_CLI_DEFAULT_MODEL } from "../../../shared/settings/aiProviders";
import { commandLineSafe, windowsShortPath } from "../mcpLaunchPath";
import type { CliRunInput } from "./agents";
import { cliResultText, type CliEvent } from "./events";
import { resolveCliProgram, runCliProcess, type CliProcessOptions } from "./process";
import type { CliAttachments } from "./runHost";
import { askDoubao } from "./doubaoQuestions";
import type { LocalAgentRun } from "../localServer";
import bridge from "./doubaoMcp.cjs?raw";

/**
 * Doubao keeps every session it was asked something in, in the teacher's account, where every Doubao app lists it; a
 * conversion asks hundreds of times. Unlike the other tools it has no way not to keep one, so each run's session is
 * deleted once the run ends. Its account ID differs from the ACP one; the run's own folder finds it in the list.
 * Runs that end together share one look at the list.
 */
const leftovers = new Map<string, { program: string; env: NodeJS.ProcessEnv; looks: number }>();
const LOOKS = 3;
const LOOK_AGAIN_MS = 5000;
let sweeping: Promise<void> | undefined;

const samePlace = (folder: string) => folder.replace(/^\/private(?=\/)/, "");

export function forgetDoubaoSession(program: string, env: NodeJS.ProcessEnv, cwd: string) {
  leftovers.set(samePlace(cwd), { program, env, looks: 0 });
  sweeping ??= sweep().catch(error => {
    leftovers.clear();
    appLog.warn("[doubao-cli] 未能删除豆包会话", error);
  }).finally(() => { sweeping = undefined; });
}

/** Settles once the sessions of runs that have ended have been deleted, or given up on. */
export function doubaoSessionsForgotten(): Promise<void> {
  return sweeping ?? Promise.resolve();
}

async function doubao(program: string, env: NodeJS.ProcessEnv, args: string[]) {
  const lines: string[] = [];
  await runCliProcess({ program, env, args, cwd: os.tmpdir(), stdin: "", signal: AbortSignal.timeout(30_000), onLine: line => lines.push(line) });
  return lines;
}

async function sweep() {
  while (leftovers.size) {
    const sought = [...leftovers];
    const [[, { program, env }]] = sought;
    const sessions: { session_id?: unknown; cwd?: unknown }[] = [];
    for (const line of await doubao(program, env, ["--list", "--limit", "50", "--json"])) {
      try {
        const list = JSON.parse(line)?.result?.sessions;
        if (Array.isArray(list)) sessions.push(...list);
      } catch { /* Doubao also prints its own log lines. */ }
    }
    for (const session of sessions) {
      const cwd = typeof session.cwd === "string" ? samePlace(session.cwd) : "";
      const run = leftovers.get(cwd);
      if (!run || typeof session.session_id !== "string" || !/^\d+$/.test(session.session_id)) continue;
      leftovers.delete(cwd);
      await doubao(run.program, run.env, ["delete", session.session_id, "--yes"]);
    }
    // A run whose question was turned away keeps no session.
    for (const [cwd, run] of sought) if (leftovers.get(cwd) === run && ++run.looks >= LOOKS) leftovers.delete(cwd);
    if (leftovers.size) await delay(LOOK_AGAIN_MS, undefined, { ref: false });
  }
}

export const doubaoRpc = (value: object) => JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n";
export const doubaoRequest = (id: number, method: string, params: object) => doubaoRpc({ id, method, params });
const rpc = doubaoRpc, request = doubaoRequest;

/** ACP over stdio, asking before every tool, with the model and level of thought chosen. */
export const doubaoServeArgs = (model?: string, reasoning?: string) => ["acp", "serve", "--permission-mode", "default",
  ...(model && model !== AI_CLI_DEFAULT_MODEL ? ["--model", model] : []),
  ...(reasoning ? ["--effort", reasoning === "off" ? "none" : reasoning] : [])];

export const DOUBAO_INITIALIZE = { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "ChalkLee", version: "1" } };

export const DOUBAO_NATIVE_STOPPED = "豆包尝试直接操作本机文件或访问网络，已停止本次回答。";

interface DoubaoStep {
  sessionUpdate?: unknown; status?: unknown; kind?: unknown; title?: unknown; toolCallId?: unknown;
  locations?: unknown; rawInput?: unknown; rawOutput?: { isError?: unknown };
}

function resultLookup(title: string, tool: string) {
  const lookup = /^正在查找文件\s*"\*\*\/tool-results\/\*([a-z0-9_]+)\*"\s*(?:…|\.{3})?$/i.exec(title);
  return lookup?.[1] === tool;
}

function hasTarget(step: DoubaoStep) {
  return step.rawInput != null || (step.locations != null && (!Array.isArray(step.locations) || step.locations.length > 0));
}

/** Doubao reports task progress, result lookups and MCP descriptions as reads. None grants permission. */
export class DoubaoToolCalls {
  private readonly approved = new Map<string, string | undefined>();
  private readonly progress = new Set<string>();
  private lastResultTool?: string;

  constructor(private readonly server: string, private readonly tools: readonly string[]) {}

  permission(session: string, params: { sessionId?: unknown; toolCall?: DoubaoStep; options?: unknown } | undefined, required?: string) {
    const { sessionId, toolCall, options } = params ?? {};
    const id = toolCall?.toolCallId;
    const name = this.tools.find(tool => toolCall?.title === this.server + " / " + tool);
    const allowed = session && sessionId === session && toolCall?.kind === "other" && name && (!required || name === required)
      && typeof id === "string" && id && !this.approved.has(id) && !this.progress.has(id);
    const kind = allowed ? "allow_once" : "reject_once";
    const option = Array.isArray(options) && options.find(item => item?.kind === kind && typeof item.optionId === "string");
    const outcome = option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" };
    if (!allowed || !option) return { outcome };
    this.lastResultTool = undefined;
    this.approved.set(id, name);
    return { outcome, start: { id, name } };
  }

  update(step: DoubaoStep | undefined) {
    if (!step) return;
    const { sessionUpdate, status, toolCallId: id } = step;
    if (sessionUpdate === "agent_message_chunk") this.lastResultTool = undefined;
    if (sessionUpdate === "tool_call_update" && typeof id === "string") {
      const done = status === "completed" || status === "failed";
      // A later update can supply a target that was missing from the initial progress notification.
      if (this.progress.has(id)) {
        if (done) this.progress.delete(id);
        if (hasTarget(step) || (step.kind != null && step.kind !== "read")) return "native";
        return;
      }
      if (!done) return;
      const name = this.approved.get(id);
      if (!name) return;
      this.approved.set(id, undefined); // Keep the ID spent for the rest of the session.
      const isError = status === "failed" || step.rawOutput?.isError === true;
      this.lastResultTool = isError ? undefined : name;
      return { id, name, isError };
    }
    // Native reads can start without requesting permission. Stop as soon as the operation is reported.
    if (sessionUpdate !== "tool_call" || status !== "in_progress") return;
    if (step.kind === "read" && typeof step.title === "string" && step.rawInput == null) {
      // Task mode can start before the first permission request. Result lookups still need a matching success.
      const progress = step.title === "继续处理任务中"
        ? (this.tools.length > 0 && this.approved.size === 0) || this.lastResultTool !== undefined
        : this.lastResultTool !== undefined && resultLookup(step.title, this.lastResultTool);
      if (progress && typeof id === "string" && id && !this.approved.has(id) && !hasTarget(step)) {
        this.progress.add(id);
        return;
      }
      const mcp = /(?<![a-z0-9_.\\/-])mcp__acp_[a-z0-9]+__([a-z0-9_]+)(?![a-z0-9_.\\/-])/i.exec(step.title);
      const locations = step.locations ?? [];
      if (mcp && this.tools.includes(mcp[1]) && Array.isArray(locations) && locations.every(item => item?.path === mcp[0])) return;
    }
    this.lastResultTool = undefined;
    if (["read", "edit", "delete", "move", "execute", "fetch"].includes(String(step.kind))) return "native";
  }
}

/** Why a new session will not do: only "always ask" keeps every tool to the ones approved here. */
function doubaoSessionProblem(result: { sessionId?: unknown; modes?: { currentModeId?: unknown }; configOptions?: unknown } | undefined) {
  if (typeof result?.sessionId !== "string" || !result.sessionId) return "未能创建豆包对话。";
  const permissions = Array.isArray(result.configOptions) && result.configOptions.find((item: { id?: string }) => item?.id === "_permissions");
  if (result.modes?.currentModeId !== "default" || (permissions && permissions.currentValue !== "ask_always")) return "无法启用豆包的“始终询问”权限模式。";
  return undefined;
}

/** What a failed ACP request says, for the teacher. */
export function doubaoFailure(error: { code?: unknown; message?: unknown; data?: { reason?: unknown } }) {
  const reason = error.data?.reason;
  if (reason === "mcp_server_start_failed") return "未能连接 ChalkLee AI 工具。";
  if (reason === "login_required" || error.code === -32000 && /auth/i.test(String(error.message))) return "当前未登录。";
  return String(error.message || "豆包请求失败。");
}

/** Keep each launch separate. A late process from a failed session must not consume the next session's file. */
async function relayLaunches({ program, env }: Pick<CliProcessOptions, "program" | "env">, directory: string) {
  const executable = async (file: string) => commandLineSafe(file) ? file : await windowsShortPath(file) ?? file;
  const launch = async (command: string, electron: boolean) => {
    const name = electron ? "bridge.cjs" : "node.cjs";
    const script = path.join(directory, name);
    await writeFile(script, bridge, { mode: 0o600 });
    // Use a full path for Node even when the helper starts outside the requested working directory.
    const args = [electron ? "../" + name : await executable(script)];
    return { script, server: { command, args, env: electron ? [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }] : [] } };
  };
  if (process.platform !== "win32") return [await launch(process.execPath, true)];
  // Use the packaged runtime first. Some Windows installations never start Node from a helper process.
  const choices = [await launch(await executable(process.execPath), true)];
  if (/\.(cmd|bat)$/i.test(program)) {
    const dirs = [path.win32.dirname(program), ...(env.PATH ?? "").split(";")].filter(dir => path.win32.isAbsolute(dir));
    const node = await resolveCliProgram(["node.exe"], undefined, dirs.join(";"));
    if (node && node.toLowerCase() !== process.execPath.toLowerCase()) choices.push(await launch(await executable(node), false));
  }
  return choices;
}

async function relayConnection({ url, token, listenOnPipe }: Omit<LocalAgentRun, "dispose">) {
  // Doubao can launch a working stdio relay that cannot open a TCP connection to 127.0.0.1.
  if (process.platform === "win32" && listenOnPipe) {
    const socketPath = "\\\\.\\pipe\\chalklee-" + randomBytes(16).toString("hex");
    try {
      await listenOnPipe(socketPath);
      return { url, token, socketPath };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "";
      appLog.warn("[doubao-cli] 无法创建本机管道，改用本机端口", /^[A-Z_]{1,32}$/.test(code) ? code : "unknown");
    }
  }
  return { url, token };
}

/** Only known startup states may enter the log. Never include the tool server's messages or connection details. */
function relayStage(script: string) {
  try {
    const step = readFileSync(script + ".state", "utf8");
    if (/^(start|discover|initialize|list|credentials|request|ready|invalid|http-[1-5]\d\d|pipe-[A-Z_]{1,32}|(?:pipe-[A-Z_]{1,32}\/)?tcp-[A-Z_]{1,32})$/.test(step)) return step;
  } catch { /* The helper may have failed before the script ran. */ }
  return "unknown";
}

/** Chat and standing conversion sessions use the same one-use relay and startup checks. */
export async function prepareDoubaoRelay(
  options: Pick<CliProcessOptions, "program" | "env">, directory: string, name: string, run?: Omit<LocalAgentRun, "dispose">
) {
  const launches = run ? await relayLaunches(options, directory) : [];
  if (run) await writeFile(launches[0].script + ".json", JSON.stringify(await relayConnection(run)), { mode: 0o600 });
  let attempt = 0;
  return {
    servers() {
      const launch = launches[attempt];
      return launch ? [{ name, ...launch.server }] : [];
    },
    retry(error: { data?: { reason?: unknown; servers?: unknown } }) {
      if (error.data?.reason !== "mcp_server_start_failed" || !launches[attempt]) return false;
      const servers = error.data.servers;
      const code = Array.isArray(servers) ? servers.find(item => item?.name === name)?.errorCode : undefined;
      const { script, server } = launches[attempt];
      const connection = script + ".json";
      const unread = existsSync(connection);
      const runtime = server.env.length ? "Electron" : "Node";
      const errorCode = typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code) ? code : "unknown";
      appLog.warn(`[doubao-cli] 工具启动失败（${runtime}，阶段 ${relayStage(script)}，${unread ? "未读取连接文件" : "已读取连接文件"}，${errorCode}）`);
      // Only a failed session/new may move an unread credential to a second launch.
      if (!unread || !launches[attempt + 1]) return false;
      try { renameSync(connection, launches[attempt + 1].script + ".json"); }
      catch { return false; }
      attempt++;
      return true;
    },
    problem(result: Parameters<typeof doubaoSessionProblem>[0]) {
      const problem = doubaoSessionProblem(result);
      if (problem) return problem;
      // Never send a prompt while the relay credential is still on disk.
      const relay = launches[attempt];
      if (relay && existsSync(relay.script + ".json")) {
        appLog.warn(`[doubao-cli] 工具列表未读取（阶段 ${relayStage(relay.script)}）`);
        return "未能连接 ChalkLee AI 工具。";
      }
      return undefined;
    }
  };
}

/** A fresh ACP session per turn. Keep both the credentials and the relay outside Doubao's working folder. */
export async function runDoubao(
  processOptions: Pick<CliProcessOptions, "program" | "env" | "signal">,
  input: Pick<CliRunInput, "model" | "reasoning" | "directory" | "systemPrompt" | "prompt" | "tools"> & { mcp: Omit<LocalAgentRun, "dispose">; attachments: CliAttachments },
  emit: (event: CliEvent) => void
) {
  const paused = askDoubao();
  if (paused) {
    emit({ type: "error", fatal: true, message: paused });
    return { code: 0, stderr: "", aborted: processOptions.signal.aborted };
  }
  const cwd = path.join(input.directory, "work");
  await mkdir(cwd);
  const server = "chalklee_" + randomBytes(6).toString("hex");
  const { attachments } = input;
  const tools = attachments ? [attachments.name, ...input.tools] : input.tools;
  const relay = await prepareDoubaoRelay(processOptions, input.directory, server, tools.length ? input.mcp : undefined);
  const instructions = tools.length
    ? `仅使用本次会话提供的 ${server} 工具。先用工具搜索按名称查找，实际名称可能带有 mcp__acp_…__ 前缀。可用工具为 ${tools.join("、")}。直接使用工具返回的内容，不要在本机查找结果文件。读取结果过长时缩小范围分批读取。不可用时说明原因，不要改用其他工具。`
    : "直接按要求作答，不使用任何工具。";
  const pictures = attachments
    ? `必须先调用一次 ${attachments.name} 获取本次附带的 ${attachments.pictures.length} 张图片，再继续任务。图片按编号排列。不可直接读写文件，不要猜测图中内容。不要描述取图过程。`
    : "";
  const prompt = [input.systemPrompt, instructions, pictures, "---", input.prompt].filter(Boolean).join("\n\n");
  const calls = new DoubaoToolCalls(server, tools);
  let received = !attachments;
  const stop = new AbortController();
  let session = "", pending = 1, answered = false, asked = false;
  const exit = await runCliProcess({
    ...processOptions, cwd, signal: AbortSignal.any([processOptions.signal, stop.signal]),
    args: doubaoServeArgs(input.model, input.reasoning),
    stdin: request(1, "initialize", DOUBAO_INITIALIZE),
    keepStdinOpen: true,
    onLine(line, stdin) {
      if (!pending || processOptions.signal.aborted) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg?.jsonrpc !== "2.0") return;
      const finish = (error?: string) => {
        pending = 0;
        emit(error ? { type: "error", fatal: true, message: error } : { type: "done" });
        stdin.end();
      };
      if (msg.method === "session/request_permission") {
        const { outcome, start } = calls.permission(session, msg.params, received ? undefined : attachments?.name);
        if (start && start.name !== attachments?.name) emit({ type: "toolStart", ...start, args: msg.params.toolCall.rawInput ?? {} });
        stdin.write(rpc({ id: msg.id, result: { outcome } }));
        return;
      }
      if (msg.method) {
        if (msg.id != null) {
          stdin.write(rpc({ id: msg.id, error: { code: -32601, message: "Method not found" } }));
          return;
        }
        if (msg.method !== "session/update" || !asked || msg.params?.sessionId !== session) return;
        const update = msg.params.update;
        const type = update?.sessionUpdate;
        const completed = calls.update(update);
        if (completed === "native") {
          finish(DOUBAO_NATIVE_STOPPED);
          stop.abort();
          return;
        }
        if ((type === "agent_message_chunk" || type === "agent_thought_chunk") && update.content?.type === "text" && typeof update.content.text === "string") {
          if (!received && type === "agent_message_chunk") return;
          if (type === "agent_message_chunk" && update.content.text.trim()) answered = true;
          emit({ type: type === "agent_message_chunk" ? "text" : "thinking", text: update.content.text });
        }
        if (completed) {
          const { id, name, isError } = completed;
          if (attachments && name === attachments.name) {
            if (attachments.sent && !isError) received = true;
            return;
          }
          emit({ type: "toolEnd", id, result: cliResultText(update.rawOutput), isError });
        }
        return;
      }
      if (msg.id !== pending) return;
      const openSession = () => stdin.write(request(++pending, "session/new", { cwd, mcpServers: relay.servers() }));
      if (msg.error) {
        if (pending > 1 && !asked && relay.retry(msg.error)) return openSession();
        return finish(doubaoFailure(msg.error));
      }
      const result = msg.result;
      if (pending === 1) {
        if (result?.protocolVersion !== 1) return finish("请更新豆包 CLI 后再试。");
        openSession();
      } else if (!asked) {
        const problem = relay.problem(result);
        if (problem) return finish(problem);
        session = result.sessionId;
        asked = true;
        stdin.write(request(++pending, "session/prompt", { sessionId: session, prompt: [{ type: "text", text: prompt }] }));
      } else {
        if (result?.stopReason !== "end_turn") return finish("豆包未完成本次回答。");
        if (!received) return finish("豆包未能获取本次图片，请重试或换用支持图片的模型。");
        finish(answered ? undefined : "豆包没有返回文字，请重试。");
      }
    }
  });
  if (asked) forgetDoubaoSession(processOptions.program, processOptions.env, cwd);
  if (pending && !exit.aborted && exit.code === 0) emit({ type: "error", fatal: true, message: "豆包连接意外中断。" });
  return { ...exit, aborted: processOptions.signal.aborted };
}
