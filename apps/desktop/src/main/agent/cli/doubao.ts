import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { appLog } from "../../diagnostics/log";
import { AI_CLI_DEFAULT_MODEL } from "../../../shared/settings/aiProviders";
import type { CliRunInput } from "./agents";
import { cliResultText, type CliEvent } from "./events";
import { runCliProcess, type CliProcessOptions } from "./process";
import type { CliAttachments } from "./runHost";
import { askDoubao } from "./doubaoQuestions";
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

function forgetSession(program: string, env: NodeJS.ProcessEnv, cwd: string) {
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

/**
 * Whether Doubao says it is signed in, found without asking it anything: asking would keep a session in the teacher's
 * account and count against the requests it allows. Signed in, 2.40.2 prints the account's user ID; anything else is
 * left to a question, which says what is wrong.
 */
export async function doubaoSignedIn(program: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<boolean> {
  const lines: string[] = [];
  const exit = await runCliProcess({ program, env, args: ["auth", "status", "--verify"], cwd: os.tmpdir(), stdin: "", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), onLine: line => lines.push(line) });
  return !exit.aborted && exit.code === 0 && lines.some(line => /用户\s*ID/i.test(line));
}

const rpc = (value: object) => JSON.stringify({ jsonrpc: "2.0", ...value }) + "\n";
const request = (id: number, method: string, params: object) => rpc({ id, method, params });

/** A fresh ACP session per turn. Keep both the credentials and the relay outside Doubao's working folder. */
export async function runDoubao(
  processOptions: Pick<CliProcessOptions, "program" | "env" | "signal">,
  input: Pick<CliRunInput, "model" | "reasoning" | "directory" | "systemPrompt" | "prompt" | "tools" | "mcp"> & { attachments: CliAttachments },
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
  const relay = path.join(input.directory, "bridge.cjs");
  const { attachments } = input;
  const tools = attachments ? [attachments.name, ...input.tools] : input.tools;
  if (tools.length) {
    await writeFile(relay, bridge, { mode: 0o600 });
    await writeFile(path.join(input.directory, "connection.json"), JSON.stringify(input.mcp), { mode: 0o600 });
  }
  const instructions = tools.length
    ? `仅使用本次会话提供的 ${server} 工具。先用工具搜索按名称查找，实际名称可能带有 mcp__acp_…__ 前缀。可用工具为 ${tools.join("、")}。不可用时说明原因，不要改用其他工具。`
    : "直接按要求作答，不使用任何工具。";
  const pictures = attachments
    ? `必须先调用一次 ${attachments.name} 获取本次附带的 ${attachments.pictures.length} 张图片，再继续任务。图片按编号排列。不可直接读写文件，不要猜测图中内容。不要描述取图过程。`
    : "";
  const prompt = [input.systemPrompt, instructions, pictures, "---", input.prompt].filter(Boolean).join("\n\n");
  const approved = new Map<string, string>();
  let received = !attachments;
  const stop = new AbortController();
  let session = "", pending = 1, answered = false, asked = false;
  const exit = await runCliProcess({
    ...processOptions, cwd, signal: AbortSignal.any([processOptions.signal, stop.signal]),
    args: ["acp", "serve", "--permission-mode", "default",
      ...(input.model && input.model !== AI_CLI_DEFAULT_MODEL ? ["--model", input.model] : []),
      ...(input.reasoning ? ["--effort", input.reasoning === "off" ? "none" : input.reasoning] : [])],
    stdin: request(1, "initialize", { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: "ChalkLee", version: "1" } }),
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
        const { sessionId, toolCall, options } = msg.params ?? {};
        // Approve only this run's exact server/tool pair, once. The MCP handler performs the teacher's confirmation.
        const name = tools.find(tool => toolCall?.title === server + " / " + tool);
        const id = toolCall?.toolCallId;
        const allowed = pending === 3 && sessionId === session && toolCall?.kind === "other" && name && (received || name === attachments?.name) && typeof id === "string" && id && !approved.has(id);
        const kind = allowed ? "allow_once" : "reject_once";
        const option = Array.isArray(options) && options.find(item => item?.kind === kind && typeof item.optionId === "string");
        if (allowed && option) {
          approved.set(id, name);
          if (name !== attachments?.name) emit({ type: "toolStart", id, name, args: toolCall.rawInput ?? {} });
        }
        const outcome = option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" };
        stdin.write(rpc({ id: msg.id, result: { outcome } }));
        return;
      }
      if (msg.method) {
        if (msg.id != null) {
          stdin.write(rpc({ id: msg.id, error: { code: -32601, message: "Method not found" } }));
          return;
        }
        if (msg.method !== "session/update" || pending !== 3 || msg.params?.sessionId !== session) return;
        const update = msg.params.update;
        const type = update?.sessionUpdate;
        // Some native operations, especially reads, can start without an ACP permission request.
        // Stop on sight. The CLI may already have accessed the file by the time the notification arrives.
        if (type === "tool_call" && update.status === "in_progress" && ["read", "edit", "delete", "move", "execute", "fetch"].includes(update.kind)) {
          const tool = /mcp__acp_[a-z0-9]+__([a-z0-9_]+)/i.exec(String(update.title))?.[1];
          if (tool && tools.includes(tool)) return;
          finish("豆包尝试直接操作本机文件或访问网络，已停止本次回答。");
          stop.abort();
          return;
        }
        if ((type === "agent_message_chunk" || type === "agent_thought_chunk") && update.content?.type === "text" && typeof update.content.text === "string") {
          if (!received && type === "agent_message_chunk") return;
          if (type === "agent_message_chunk" && update.content.text.trim()) answered = true;
          emit({ type: type === "agent_message_chunk" ? "text" : "thinking", text: update.content.text });
        }
        // Doubao also reports a second, descriptive step for the same call, with a different ID.
        if (type === "tool_call_update" && ["completed", "failed"].includes(update.status)) {
          const name = approved.get(update.toolCallId);
          if (!name) return;
          approved.delete(update.toolCallId);
          const isError = update.status === "failed" || update.rawOutput?.isError === true;
          if (attachments && name === attachments.name) {
            if (attachments.sent && !isError) received = true;
            return;
          }
          emit({ type: "toolEnd", id: update.toolCallId, result: cliResultText(update.rawOutput), isError });
        }
        return;
      }
      if (msg.id !== pending) return;
      if (msg.error) {
        const reason = msg.error.data?.reason;
        if (reason === "mcp_server_start_failed") return finish("未能连接 ChalkLee AI 工具。");
        if (reason === "login_required" || msg.error.code === -32000 && /auth/i.test(msg.error.message)) return finish("当前未登录。");
        return finish(String(msg.error.message || "豆包请求失败。"));
      }
      const result = msg.result;
      if (pending === 1) {
        if (result?.protocolVersion !== 1) return finish("请更新豆包 CLI 后再试。");
        const mcpServers = tools.length ? [{
          name: server, command: process.execPath, args: [relay], env: [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }]
        }] : [];
        stdin.write(request(++pending, "session/new", { cwd, mcpServers }));
      } else if (pending === 2) {
        if (typeof result?.sessionId !== "string" || !result.sessionId) return finish("未能创建豆包对话。");
        const permissions = Array.isArray(result.configOptions) && result.configOptions.find((item: { id?: string }) => item?.id === "_permissions");
        if (result.modes?.currentModeId !== "default" || (permissions && permissions.currentValue !== "ask_always")) {
          return finish("无法启用豆包的“始终询问”权限模式。");
        }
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
  if (asked) forgetSession(processOptions.program, processOptions.env, cwd);
  if (pending && !exit.aborted && exit.code === 0) emit({ type: "error", fatal: true, message: "豆包连接意外中断。" });
  return { ...exit, aborted: processOptions.signal.aborted };
}
