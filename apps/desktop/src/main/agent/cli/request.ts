import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AssistantMessage, ImageContent, Message, TextContent, Tool, ToolCall } from "@earendil-works/pi-ai";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { conversionServiceProblem } from "../../../shared/conversion/failure";
import { AI_THINKING_ORDER, aiProviderPreset, type AiCliProviderId, type AiThinkingLevel } from "../../../shared/settings/aiProviders";
import { effectiveThinking } from "../modelThinking";
import { serviceTurns } from "../../conversion/serviceTurns";
import { appLog } from "../../diagnostics/log";
import { cliErrorMessage, cliLaunch, readCodexServers, type CliBlock, type CliImage } from "./agents";
import { runAntigravity } from "./antigravity";
import { askDoubaoTask, DOUBAO_CONCURRENCY } from "./doubaoTasks";
import { createCliParser, type CliEvent } from "./events";
import { cliSearchPath, resolveCliProgram, runCliProcess } from "./process";
import { createCliMcp, openCliRun } from "./runHost";

/**
 * A command-line tool answering a model request of a conversion, as a model service would: one run of the tool for
 * each request, with none of its own tools. The request's system prompt, words and pictures go to it whole; a request
 * that offers tools gets them over the run's MCP address, and the run is stopped as soon as the tool asks for one, so
 * the conversion runs the tool itself and asks again with the result, as with any model. Doubao, which allows an
 * account only so many questions, answers each request as a task of a standing session instead (doubaoTasks).
 */
export interface CliRequestSetup {
  provider: AiCliProviderId;
  /** The configured program, when it is not found on its own. */
  command?: string;
  model: string;
  /** The level of thought the conversion asks for; none switches it off where the tool can, else takes the least. */
  reasoning?: string;
  /** Per-model levels read once for this conversion. */
  levels?: readonly AiThinkingLevel[];
  /** How long the reply may take once its program has started, as a service's is timed; waiting for a turn does not count. */
  answerTimeoutMs?: number;
  /** The reply must be a JSON object, which a tool cannot be held to as a service can: it is told so. */
  json?: boolean;
  /** Test seam: where programs are looked up. */
  searchPath?: string;
}

type Block = { type: "text"; text: string } | ImageContent;
type Request = { systemPrompt: string; tools: Tool[]; blocks: Block[] };
type Options = { signal?: AbortSignal; reasoning?: string } | undefined;
type Selected = { id: string; api: string; provider: string };

/**
 * Runs at once of one tool: each is a program on this computer, of a few hundred MB as it starts, and a page waits here
 * rather than in the tool. A conversion asks for about ten at a time; with four, requests of a few seconds each waited
 * three times as long as they ran.
 */
const AT_ONCE = 6;
/** Calls asked for together arrive one after another; the run stops once none has come for this long. */
const CALLS_SETTLE_MS = 150;
/** A run that prints nothing for this long is waiting for something no one will do, such as a sign-in. */
const SILENT_MS = 10 * 60_000;
const turnAt = serviceTurns(AT_ONCE);
// Across models and levels of thought, before starting the answer timeout.
const doubaoTurn = serviceTurns(DOUBAO_CONCURRENCY, error => !!conversionServiceProblem(error.message));

/**
 * Match each step to the model as for API calls: a step that asks for no thought, as most checks do, goes without it
 * where the tool can switch it off, and simple checks never force high effort.
 */
export function cliReasoning(asked: string | undefined, levels?: readonly AiThinkingLevel[]): AiThinkingLevel | undefined {
  if (!levels?.length) return undefined;
  if ((!asked || asked === "off") && levels.includes("off")) return "off";
  if (!asked || asked === "off" || asked === "minimal" || asked === "low") return levels.includes("low") ? "low" : undefined;
  const target = AI_THINKING_ORDER.find(level => level === asked);
  const chosen = target && effectiveThinking(target, levels);
  return chosen === "default" ? undefined : chosen;
}

const textOf = (content: string | TextContent[] | (TextContent | ImageContent)[]): string =>
  typeof content === "string" ? content : content.flatMap(part => part.type === "text" ? [part.text] : []).join("\n");
const blocksOf = (content: string | (TextContent | ImageContent)[]): Block[] =>
  typeof content === "string" ? [{ type: "text", text: content }] : content.map(part => part.type === "text" ? { type: "text", text: part.text } : part);

/**
 * The request as one message: a single question as it is; a longer exchange (a step that uses tools) as an account
 * of what was asked, said, called and returned, pictures in place, ending where the tool goes on from.
 */
export function cliRequest(messages: readonly Message[]): Request {
  const instructions: string[] = [], sections = new Map<string, string>(), tools = new Map<string, Tool>();
  const rest: Exclude<Message, { role: "system" }>[] = [];
  for (const message of messages) {
    if (message.role !== "system") { rest.push(message); continue; }
    const text = textOf(message.content).trim();
    if (text) instructions.push(text);
    for (const [name, value] of Object.entries(message.sections ?? {})) value === null ? sections.delete(name) : sections.set(name, value);
    for (const tool of message.toolsAdded ?? []) tools.set(tool.name, tool);
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name);
  }
  const systemPrompt = [...instructions, ...sections.values()].join("\n\n");
  if (rest.length === 1 && rest[0].role === "user") return { systemPrompt, tools: [...tools.values()], blocks: blocksOf(rest[0].content) };
  const blocks: Block[] = [{ type: "text", text: "下面是这次任务到目前为止的经过，按先后排列。其中你调用过的工具都已经执行完毕，结果就在调用后面。" }];
  const say = (text: string) => blocks.push({ type: "text", text });
  let asked = false;
  for (const message of rest) {
    if (message.role === "user") {
      say(asked ? "【新的消息】" : "【任务】");
      blocks.push(...blocksOf(message.content));
      asked = true;
    } else if (message.role === "assistant") {
      const words = message.content.flatMap(part => part.type === "text" && part.text.trim() ? [part.text.trim()] : []).join("\n\n");
      if (words) say(`【你的回复】\n${words}`);
      for (const part of message.content) if (part.type === "toolCall") say(`【你调用了工具 ${part.name}，已执行】\n参数：${JSON.stringify(part.arguments ?? {})}`);
    } else {
      say(`【工具 ${message.toolName} 返回的结果${message.isError ? "（出错）" : ""}】`);
      blocks.push(...message.content.map((part): Block => part.type === "text" ? { type: "text", text: part.text } : part));
    }
  }
  if (rest.at(-1)?.role !== "user") say("以上调用都已执行，结果已经给出，不要再做同样的调用。请根据这些结果接着做：还需要新的信息或操作时才调用工具，任务完成时直接按要求作答。");
  return { systemPrompt: `${systemPrompt}\n\n这次的消息写明了任务到目前为止的经过：其中的工具调用都已执行，结果已附上。从经过的最后接着做，不要重做已经做过的调用。`, tools: [...tools.values()], blocks };
}

/** The request's tools over MCP; a call is only taken down, never run here: the conversion runs it once this run ends. */
function relayMcp(tools: readonly Tool[], take: (name: string, args: Record<string, unknown>) => void) {
  return createCliMcp(tools.map(tool => ({
    name: tool.name, description: tool.description, inputSchema: JSON.parse(JSON.stringify(tool.parameters))
  })), undefined, (name, args, signal) => {
    take(name, args);
    // The run is stopped before this is answered.
    return new Promise<CallToolResult>(resolve => {
      signal.addEventListener("abort", () => resolve({ isError: true, content: [{ type: "text", text: "已停止。" }] }), { once: true });
    });
  });
}

const emptyUsage = (): AssistantMessage["usage"] => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;

/** Usage as the tool reports it: Claude-style messages and results, Codex's finished turn. */
function reportedUsage(line: string): AssistantMessage["usage"] | undefined {
  let value: Record<string, unknown>;
  try { value = JSON.parse(line) as Record<string, unknown>; } catch { return undefined; }
  const raw = (value.type === "result" || value.type === "turn.completed" ? value.usage : value.type === "assistant" ? (value.message as Record<string, unknown> | undefined)?.usage : undefined) as Record<string, unknown> | undefined;
  if (!raw || typeof raw !== "object") return undefined;
  const cacheRead = number(raw.cache_read_input_tokens) || number(raw.cached_input_tokens);
  const cacheWrite = number(raw.cache_creation_input_tokens);
  // Codex counts the cached part within its input; Claude-style tools count it apart.
  const input = Math.max(0, number(raw.input_tokens) - (raw.cached_input_tokens !== undefined ? cacheRead : 0));
  const output = number(raw.output_tokens);
  if (!input && !output && !cacheRead) return undefined;
  return { ...emptyUsage(), input, output, cacheRead, cacheWrite, totalTokens: input + output + cacheRead + cacheWrite };
}

/** About what a run took when the tool was stopped before it said: words at two characters a token, pictures at 1 200. */
function estimatedUsage(request: Request, reply: string): AssistantMessage["usage"] {
  const input = Math.ceil(request.systemPrompt.length / 2) + request.blocks.reduce((sum, block) => sum + (block.type === "text" ? Math.ceil(block.text.length / 2) : 1200), 0);
  const output = Math.ceil(reply.length / 2);
  return { ...emptyUsage(), input, output, totalTokens: input + output };
}

const EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const JSON_ONLY = "只输出一个 JSON 对象，不加代码块标记，前后也不加任何说明。";

/** A stream function in the shape of a model service's, answered by the tool. */
export function cliRequestStream(setup: CliRequestSetup) {
  return (selected: Selected, context: { messages: Message[] }, options?: Options) => {
    const stream = createAssistantMessageEventStream();
    void answer(setup, selected, context.messages, options, stream);
    return stream;
  };
}

async function answer(setup: CliRequestSetup, selected: Selected, messages: readonly Message[], options: Options, stream: ReturnType<typeof createAssistantMessageEventStream>) {
  const outer = options?.signal ?? new AbortController().signal;
  const partial: AssistantMessage = {
    role: "assistant", content: [], api: selected.api, provider: selected.provider, model: selected.id, usage: emptyUsage(), stopReason: "stop", timestamp: Date.now()
  };
  const fail = (reason: "aborted" | "error", errorMessage: string) => {
    closeOpen();
    stream.push({ type: "error", reason, error: { ...partial, stopReason: reason, errorMessage } });
  };
  /** The block that is growing: words or thought, each ended before another begins. */
  let open: { index: number; kind: "text" | "thinking" } | undefined;
  const closeOpen = () => {
    if (!open) return;
    const part = partial.content[open.index];
    if (open.kind === "text" && part.type === "text") stream.push({ type: "text_end", contentIndex: open.index, content: part.text, partial });
    if (open.kind === "thinking" && part.type === "thinking") stream.push({ type: "thinking_end", contentIndex: open.index, content: part.thinking, partial });
    open = undefined;
  };
  const grow = (kind: "text" | "thinking", delta: string) => {
    if (open?.kind !== kind) {
      closeOpen();
      // Codex sends what it says in whole messages, one after another: they are kept apart.
      const earlier = kind === "text" && partial.content.some(part => part.type === "text");
      partial.content.push(kind === "text" ? { type: "text", text: "" } : { type: "thinking", thinking: "" });
      open = { index: partial.content.length - 1, kind };
      stream.push({ type: kind === "text" ? "text_start" : "thinking_start", contentIndex: open.index, partial });
      if (earlier) delta = `\n\n${delta}`;
    }
    const part = partial.content[open!.index];
    if (part.type === "text") part.text += delta;
    else if (part.type === "thinking") part.thinking += delta;
    stream.push({ type: kind === "text" ? "text_delta" : "thinking_delta", contentIndex: open!.index, delta, partial });
  };

  let directory: string | undefined, run: ReturnType<typeof openCliRun> | undefined;
  try {
    const takeTurn = setup.provider === "doubao-cli" ? doubaoTurn : turnAt;
    await takeTurn(setup.provider, outer, async () => {
      const late = setup.answerTimeoutMs ? AbortSignal.timeout(setup.answerTimeoutMs) : undefined;
      stream.push({ type: "start", partial });
      const request = cliRequest(messages);
      const searchPath = setup.searchPath ?? await cliSearchPath();
      const program = await resolveCliProgram(aiProviderPreset(setup.provider).cli?.programs ?? [], setup.command, searchPath);
      if (!program) throw new Error(cliErrorMessage(setup.provider, "", true));
      outer.throwIfAborted();
      const tasked = setup.provider === "doubao-cli";
      if (!tasked) directory = await mkdtemp(path.join(os.tmpdir(), "chalklee-convert-"));

      const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
      const stopper = new AbortController();
      let settle: ReturnType<typeof setTimeout> | undefined;
      if (!tasked) run = openCliRun(() => relayMcp(request.tools, (name, args) => {
        calls.push({ name, args });
        clearTimeout(settle);
        settle = setTimeout(() => stopper.abort(), CALLS_SETTLE_MS);
      }));

      const input = {
        model: setup.model, reasoning: cliReasoning(setup.reasoning ?? options?.reasoning, setup.levels),
        systemPrompt: setup.json ? `${request.systemPrompt}\n\n${JSON_ONLY}` : request.systemPrompt,
        mcp: run ?? { url: "", token: "" }, tools: request.tools.map(tool => tool.name), directory: directory ?? ""
      };
      let fatal: string | undefined, usage: AssistantMessage["usage"] | undefined;
      let silent: ReturnType<typeof setTimeout> | undefined;
      const quiet = new AbortController();
      const heard = () => { clearTimeout(silent); silent = setTimeout(() => quiet.abort(), SILENT_MS); };
      heard();
      const handle = (event: CliEvent) => {
        if (stopper.signal.aborted) return;
        if (event.type === "text" || event.type === "thinking") grow(event.type, event.text);
        else if (event.type === "error" && event.fatal) fatal ??= event.message;
      };
      const execute = async () => {
        const env: NodeJS.ProcessEnv = { ...process.env, PATH: searchPath };
        const signal = AbortSignal.any([outer, stopper.signal, quiet.signal, ...late ? [late] : []]);
        if (setup.provider === "antigravity") {
          return runAntigravity({ program, env, signal }, { ...input, blocks: request.blocks }, event => {
            heard();
            if (event.type === "usage") usage = { ...emptyUsage(), input: event.input, output: event.output, totalTokens: event.input + event.output };
            handle(event);
          });
        }
        if (setup.provider === "doubao-cli") {
          try {
            const reply = await askDoubaoTask({ program, env, model: setup.model, reasoning: input.reasoning }, {
              systemPrompt: request.systemPrompt, blocks: request.blocks, tools: request.tools, json: !!setup.json
            }, signal);
            heard();
            if (reply.text) handle({ type: "text", text: reply.text });
            calls.push(...reply.calls);
          } catch (error) {
            if (signal.aborted) return { code: null, stderr: "", aborted: true };
            fatal ??= error instanceof Error ? error.message : String(error);
          }
          return { code: 0, stderr: "", aborted: false };
        }
        const blocks: CliBlock[] = [];
        for (const block of request.blocks) {
          if (block.type === "text") { blocks.push(block); continue; }
          const file = path.join(input.directory, `picture-${blocks.length + 1}.${EXTENSIONS[block.mimeType] ?? "png"}`);
          await writeFile(file, Buffer.from(block.data, "base64"));
          blocks.push({ type: "image", image: { path: file, mimeType: block.mimeType, data: block.data } satisfies CliImage });
        }
        const launch = cliLaunch({
          ...input, provider: setup.provider, prompt: "", images: [], blocks,
          ...(setup.provider === "codex" ? { codexServers: await readCodexServers() } : {})
        });
        for (const [name, content] of Object.entries(launch.files)) {
          const file = path.join(input.directory, name);
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file, content, { mode: 0o600 });
        }
        Object.assign(env, launch.env);
        for (const name of launch.removeEnv ?? []) delete env[name];

        const parse = createCliParser(launch.dialect);
        return runCliProcess({
          program, args: launch.args, cwd: input.directory, env, stdin: launch.stdin, signal,
          onLine: line => { heard(); usage = reportedUsage(line) ?? usage; parse(line).forEach(handle); }
        });
      };
      let exit: Awaited<ReturnType<typeof runCliProcess>>;
      try {
        exit = await execute();
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        throw new Error(cliErrorMessage(setup.provider, error instanceof Error ? error.message : "", code === "ENOENT" || code === "EACCES"));
      } finally {
        clearTimeout(silent);
        clearTimeout(settle);
      }
      outer.throwIfAborted();
      const said = partial.content.flatMap(part => part.type === "text" ? [part.text] : []).join("");
      partial.usage = usage ?? estimatedUsage(request, said);
      if (calls.length) {
        closeOpen();
        for (const call of calls) {
          const toolCall: ToolCall = { type: "toolCall", id: `cli_${randomBytes(6).toString("hex")}`, name: call.name, arguments: call.args as ToolCall["arguments"] };
          partial.content.push(toolCall);
          const index = partial.content.length - 1;
          stream.push({ type: "toolcall_start", contentIndex: index, partial });
          stream.push({ type: "toolcall_end", contentIndex: index, toolCall, partial });
        }
        partial.stopReason = "toolUse";
        stream.push({ type: "done", reason: "toolUse", message: partial });
        return;
      }
      if (quiet.signal.aborted) throw new Error(`${aiProviderPreset(setup.provider).label} 长时间没有回应，已停止。请在终端中确认它可以正常使用。`);
      if (late?.aborted) throw new Error("模型请求超时，请重试。");
      if (fatal !== undefined || exit.code !== 0) {
        appLog.warn(`[conversion:cli] ${setup.provider} 退出码 ${exit.code}${fatal ? `：${fatal}` : ""}\n${exit.stderr.slice(-4000)}`);
        throw new Error(cliErrorMessage(setup.provider, fatal ?? (exit.stderr.trim() || `程序意外退出（${exit.code}）`)));
      }
      closeOpen();
      stream.push({ type: "done", reason: "stop", message: partial });
    });
  } catch (error) {
    if (outer.aborted) fail("aborted", "已停止。");
    else fail("error", error instanceof Error ? error.message : String(error));
  } finally {
    run?.dispose();
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
