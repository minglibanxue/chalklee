import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ImageContent, Tool } from "@earendil-works/pi-ai";
import type { CallToolResult, Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import { appLog } from "../../diagnostics/log";
import {
  DOUBAO_INITIALIZE, DOUBAO_NATIVE_STOPPED, doubaoFailure, doubaoRequest, doubaoRpc, doubaoServeArgs, DoubaoToolCalls, forgetDoubaoSession, prepareDoubaoRelay
} from "./doubao";
import { askDoubao, isDoubaoPause } from "./doubaoQuestions";
import { runCliProcess } from "./process";
import { createCliMcp, openCliRun } from "./runHost";

/**
 * A conversion's model requests, answered by Doubao without asking it once for each. Doubao turns an account away after
 * about a hundred and fifty questions, however many model and tool calls each takes, and a conversion makes hundreds of
 * requests. A few standing sessions each take one question to work through requests one after another: a request is
 * handed over whole, in the result of a tool, and its answer comes back as the next call, which brings the next
 * request. Each request is what it would be as a question of its own, with its pictures; a session ends after a few so
 * that earlier ones do not crowd its context, or once no request has come for a while.
 */
type Block = { type: "text"; text: string } | ImageContent;

export interface DoubaoTask {
  systemPrompt: string;
  blocks: readonly Block[];
  /** The request's own tools, which Doubao asks for in its answer: the conversion runs them and asks again. */
  tools: readonly Tool[];
  /** The answer must be a JSON object. */
  json: boolean;
}
export interface DoubaoTaskReply { text: string; calls: { name: string; args: Record<string, unknown> }[] }
export interface DoubaoTaskSetup { program: string; env: NodeJS.ProcessEnv; model?: string; reasoning?: string }

/**
 * Doubao gives up on a tool call after 60 seconds (2.40.2), and then on the whole question, so a session waits for the
 * next request in shorter turns.
 */
const timings = { waitMs: 25_000, idleMs: 60_000 };
/** Standing conversations at once in the whole app. Free Doubao CLI accounts throttle when several run together, so a conversion keeps one conversation working through its requests in turn. */
const MOST_SESSIONS = 1;
/** Requests a session takes, and about how many tokens of them, before a fresh one goes on. */
const MOST_TASKS = 12;
const MOST_SIZE = 60_000;
/** A request is given to another session once if the one that had it ended without answering. */
const MOST_TRIES = 2;
/** An answer in the wrong shape is sent back this many times, then taken as it is: the conversion checks it as any reply. */
const MOST_RETURNS = 2;

const TOOLS: McpTool[] = [
  {
    name: "next_task", description: "领取下一项任务。暂时没有任务时会稍等片刻。无需参数。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "submit_answer", description: "交回当前任务的答案，并领取下一项任务。",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "回答的文字。任务要求 JSON 时不用这一项。" },
        json: { type: "object", description: "任务要求 JSON 时，把结果作为 JSON 对象填在这里。" },
        calls: {
          type: "array", description: "任务列出了可用工具、需要先调用它们时填写，按先后排列。",
          items: { type: "object", properties: { name: { type: "string" }, arguments: { type: "object" } }, required: ["name"] }
        }
      }
    }
  }
];
const TOOL_NAMES = TOOLS.map(tool => tool.name);

const question = (server: string) => [
  `你要连续处理一批任务。仅使用本次会话提供的 ${server} 工具：next_task 领取任务，submit_answer 交回当前任务的答案并领取下一项。先用工具搜索按名称查找它们，实际名称可能带有 mcp__acp_…__ 前缀。`,
  "先调用 next_task。每拿到一项任务，只按这项任务写的要求完成它：任务之间互不相关，不要沿用之前任务的内容、格式或结论。完成后调用 submit_answer 交回，它会返回下一项任务。一次只调用一个工具，等它返回再继续。",
  "任务需要的图片都附在任务里。不要读写文件、执行命令或联网，也不要使用其他任何工具。答案只通过 submit_answer 交回，不要在消息里写答案，也不要描述过程。",
  "工具返回“没有任务了”时，只回复：完成。"
].join("\n\n");
const WAIT_AGAIN = "暂时没有新任务。请立即再调用 next_task 等待，不要回复其他内容。";
const NO_MORE = "没有任务了。现在只回复：完成";

interface Pending {
  task: DoubaoTask;
  signal: AbortSignal;
  size: number;
  /** Arrival order across every pool, so the next conversation goes to the oldest waiting request. */
  number: number;
  tries: number;
  returned: number;
  settled: boolean;
  resolve(reply: DoubaoTaskReply): void;
  reject(error: Error): void;
  stopped(): void;
}

function settle(pending: Pending, outcome: { reply: DoubaoTaskReply } | { error: Error }) {
  if (pending.settled) return;
  pending.settled = true;
  pending.signal.removeEventListener("abort", pending.stopped);
  if ("reply" in outcome) pending.resolve(outcome.reply); else pending.reject(outcome.error);
}

/** About its tokens: words at two characters a token, pictures at 1 200. */
const sizeOf = (task: DoubaoTask) => Math.ceil(task.systemPrompt.length / 2)
  + task.blocks.reduce((sum, block) => sum + (block.type === "text" ? Math.ceil(block.text.length / 2) : 1200), 0)
  + task.tools.reduce((sum, tool) => sum + Math.ceil((tool.description.length + JSON.stringify(tool.parameters).length) / 2), 0);

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });

/** A request as Doubao is handed it: what it is asked to do, its words and pictures in order, its tools, and how to answer. */
function presented(task: DoubaoTask, number: number): CallToolResult {
  const content: CallToolResult["content"] = [{ type: "text", text: `【任务 ${number}】这是一项独立的任务，和之前的任务无关，只按这里写的要求完成。` }];
  if (task.systemPrompt.trim()) content.push({ type: "text", text: `【要求】\n${task.systemPrompt.trim()}` });
  content.push({ type: "text", text: "【内容】" });
  let pictures = 0;
  for (const block of task.blocks) {
    if (block.type === "text") content.push({ type: "text", text: block.text });
    else content.push({ type: "text", text: `[图片 ${++pictures}]` }, { type: "image", data: block.data, mimeType: block.mimeType });
  }
  const finished = task.json ? "把结果作为 JSON 对象填在 json 中，不要写成字符串，也不要加说明" : "把完整回答填在 text 中，只写回答本身";
  if (task.tools.length) {
    content.push({
      type: "text",
      text: "【这项任务可用的工具】它们不在你的工具列表里，不能直接调用：需要时在 submit_answer 的 calls 中写出工具名和参数，ChalkLee 执行后会把结果放进新的任务交给你。\n"
        + task.tools.map(tool => `- ${tool.name}：${tool.description}\n  参数（JSON Schema）：${JSON.stringify(tool.parameters)}`).join("\n")
    });
    content.push({ type: "text", text: `【交回】调用 submit_answer：需要先用上面的工具时填 calls，可以一次写几个，按先后排列；任务完成时${finished}。` });
  } else {
    content.push({ type: "text", text: `【交回】完成后调用 submit_answer，${finished}。` });
  }
  return { content };
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A JSON object written as text, perhaps in a code block. */
function jsonObject(value: string): Record<string, unknown> | undefined {
  const bare = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed: unknown = JSON.parse(bare);
    return isObject(parsed) ? parsed : undefined;
  } catch { return undefined; }
}

/** The answer in the request's shape, or what to put right. */
function answerOf(task: DoubaoTask, args: Record<string, unknown>): { reply: DoubaoTaskReply } | { problem: string } {
  const json = typeof args.json === "string" ? jsonObject(args.json) : isObject(args.json) ? args.json : undefined;
  const said = typeof args.text === "string" ? args.text : "";
  const calls = Array.isArray(args.calls) ? args.calls.filter(isObject).map(call => ({ name: String(call.name ?? ""), args: isObject(call.arguments) ? call.arguments : {} })) : [];
  if (calls.length) {
    const unknown = calls.find(call => !task.tools.some(tool => tool.name === call.name));
    if (unknown) {
      return { problem: task.tools.length ? `这项任务没有工具“${unknown.name}”，只能用任务里列出的：${task.tools.map(tool => tool.name).join("、")}。请改正后重新调用 submit_answer。` : "这项任务不用工具，请直接交回答案。" };
    }
    return { reply: { text: said, calls } };
  }
  if (task.json) {
    const answer = json ?? jsonObject(said);
    return answer ? { reply: { text: JSON.stringify(answer), calls: [] } } : { problem: "这项任务要求 JSON：请把结果作为 JSON 对象填在 json 中，重新调用 submit_answer。" };
  }
  const answer = said.trim() ? said : json ? JSON.stringify(json) : "";
  return answer ? { reply: { text: answer, calls: [] } } : { problem: "没有收到答案：请把完整回答填在 text 中，重新调用 submit_answer。" };
}

/** Doubao or the teacher's account will not take questions now: the requests waiting would fare the same. */
const turnedAway = (message: string) => isDoubaoPause(message) || /too many requests|710022004|未登录|login|额度/i.test(message);

const pools = new Map<string, Pool>();
/** Standing sessions running now, across every model and level of thought. */
const running = new Set<Session>();
let arrived = 0;

/** Starts conversations for the oldest waiting requests while the app has room for one. */
function growPools() {
  for (;;) {
    let chosen: Pool | undefined, oldest = Infinity;
    for (const pool of pools.values()) {
      pool.drop();
      if (pool.queue.length <= pool.starting) continue;
      const next = pool.queue[0]?.number ?? Infinity;
      if (next < oldest) { oldest = next; chosen = pool; }
    }
    if (!chosen) return;
    if (running.size >= MOST_SESSIONS) {
      // An idle conversation of another kind steps aside at once rather than hold the slot until it times out.
      for (const session of running) if (session.yieldTurn()) break;
      return;
    }
    if (!chosen.startOne()) return;
  }
}

class Pool {
  readonly queue: Pending[] = [];
  readonly sessions = new Set<Session>();
  /** Sessions waiting for a request, each handed the next that comes. */
  readonly waiting: ((pending: Pending) => void)[] = [];
  /** Sessions started that have not yet asked for a request: each will take one. */
  starting = 0;

  constructor(readonly key: string, readonly setup: DoubaoTaskSetup) {}

  add(pending: Pending) {
    const hand = this.waiting.shift();
    if (hand) return hand(pending);
    this.queue.push(pending);
    growPools();
  }

  /** The next request for a session, or none if none comes within the wait. */
  take(signal: AbortSignal): Promise<Pending | undefined> {
    if (signal.aborted) return Promise.resolve(undefined);
    this.drop();
    const next = this.queue.shift();
    if (next) return Promise.resolve(next);
    return new Promise(resolve => {
      const done = (pending?: Pending) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stop);
        const at = this.waiting.indexOf(hand);
        if (at >= 0) this.waiting.splice(at, 1);
        resolve(pending);
      };
      const hand = (pending: Pending) => done(pending);
      const stop = () => done();
      const timer = setTimeout(stop, timings.waitMs);
      signal.addEventListener("abort", stop, { once: true });
      this.waiting.push(hand);
      // A request of another kind may already be waiting for the slot this session can give up now.
      growPools();
    });
  }

  drop() {
    for (let at = this.queue.length - 1; at >= 0; at--) if (this.queue[at].settled) this.queue.splice(at, 1);
  }

  /** Starts one conversation for this pool, if Doubao is taking questions now. */
  startOne(): boolean {
    const paused = askDoubao();
    if (paused) {
      if (!this.sessions.size) this.fail(new Error(paused));
      return false;
    }
    const session = new Session(this);
    this.sessions.add(session);
    running.add(session);
    this.starting++;
    void session.run();
    return true;
  }

  fail(error: Error) {
    for (const pending of this.queue.splice(0)) settle(pending, { error });
  }

  ended(session: Session, error: Error | undefined) {
    this.sessions.delete(session);
    running.delete(session);
    if (session.fresh) this.starting--;
    const current = session.current;
    if (current && !current.settled) {
      if (++current.tries < MOST_TRIES && !(error && turnedAway(error.message))) this.queue.unshift(current);
      else settle(current, { error: error ?? new Error("豆包没有交回这项任务的答案。") });
    }
    // A session that could not start, or was turned away, says what the next would.
    if (error && (session.served === 0 || turnedAway(error.message))) this.fail(error);
    growPools();
    if (!this.sessions.size && !this.queue.length && pools.get(this.key) === this) pools.delete(this.key);
  }
}

class Session {
  current: Pending | undefined;
  /** Not yet asked for a request. */
  fresh = true;
  served = 0;
  /** Waiting for a request to come, with none being worked on. */
  private idle = false;
  private size = 0;
  private handedAt = 0;
  private busyMs = 0;
  private idleSince = Date.now();
  private ending = 0;
  private readonly stop = new AbortController();
  private readonly server = "chalklee_" + randomBytes(6).toString("hex");

  constructor(private readonly pool: Pool) {}

  async run() {
    let error: Error | undefined, directory: string | undefined, run: ReturnType<typeof openCliRun> | undefined;
    try {
      directory = await mkdtemp(path.join(os.tmpdir(), "chalklee-doubao-"));
      const cwd = path.join(directory, "work");
      await mkdir(cwd);
      run = openCliRun(() => createCliMcp(TOOLS.map(tool => ({ ...tool })), undefined, (name, args, signal) => this.call(name, args, signal)));
      const relay = await prepareDoubaoRelay(this.pool.setup, directory, this.server, run);
      const failure = await this.converse(cwd, relay);
      if (failure) error = new Error(failure);
    } catch (caught) {
      error = caught instanceof Error ? caught : new Error(String(caught));
    } finally {
      run?.dispose();
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
    const left = (this.served ? `，平均每项 ${Math.round(this.busyMs / this.served / 1000)} 秒` : "") + (this.current && !this.current.settled ? "，最后一项没有交回" : "");
    if (error) appLog.warn(`[conversion:doubao] 会话结束：${error.message}（领取 ${this.served} 项${left}）`);
    else appLog.info(`[conversion:doubao] 会话结束（领取 ${this.served} 项${left}）`);
    this.pool.ended(this, error);
  }

  private async call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<CallToolResult> {
    if (name === "submit_answer") {
      const pending = this.current;
      if (pending && !pending.settled) {
        const answer = answerOf(pending.task, args);
        if ("problem" in answer && ++pending.returned <= MOST_RETURNS) return { isError: true, content: [{ type: "text", text: answer.problem }] };
        this.size += Math.ceil(JSON.stringify(args).length / 2);
        this.busyMs += Date.now() - this.handedAt;
        settle(pending, { reply: "reply" in answer ? answer.reply : { text: typeof args.text === "string" ? args.text : JSON.stringify(args.json ?? ""), calls: [] } });
      }
    }
    return this.next(signal);
  }

  private async next(signal: AbortSignal): Promise<CallToolResult> {
    const current = this.current;
    if (current && !current.settled) return presented(current.task, this.served);
    if (current) {
      // Answered, or no longer wanted.
      this.current = undefined;
      this.idleSince = Date.now();
    }
    if (this.ending || this.served >= MOST_TASKS || this.size >= MOST_SIZE) return this.end();
    if (this.fresh) {
      this.fresh = false;
      this.pool.starting--;
    }
    this.idle = true;
    let pending: Pending | undefined;
    try { pending = await this.pool.take(AbortSignal.any([signal, this.stop.signal])); }
    finally { this.idle = false; }
    if (!pending) return Date.now() - this.idleSince >= timings.idleMs ? this.end() : text(WAIT_AGAIN);
    this.current = pending;
    this.handedAt = Date.now();
    this.served++;
    this.size += pending.size;
    return presented(pending.task, this.served);
  }

  /** Told there is nothing more; a session that keeps asking is stopped. */
  private end(): CallToolResult {
    if (++this.ending > 2) this.stop.abort();
    return text(NO_MORE);
  }

  /** While waiting for a task, ends the conversation so another kind of request can take the slot. */
  yieldTurn(): boolean {
    if (!this.idle) return false;
    this.idle = false;
    this.ending = Math.max(this.ending, 1);
    this.stop.abort();
    return true;
  }

  private async converse(cwd: string, relay: Awaited<ReturnType<typeof prepareDoubaoRelay>>): Promise<string | undefined> {
    const { program, env, model, reasoning } = this.pool.setup;
    const calls = new DoubaoToolCalls(this.server, TOOL_NAMES);
    let session = "", pending = 1, asked = false, failure: string | undefined, said = "";
    const exit = await runCliProcess({
      program, env, cwd, signal: this.stop.signal, args: doubaoServeArgs(model, reasoning),
      stdin: doubaoRequest(1, "initialize", DOUBAO_INITIALIZE), keepStdinOpen: true,
      onLine: (line, stdin) => {
        if (!pending) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg?.jsonrpc !== "2.0") return;
        const finish = (problem?: string) => {
          pending = 0;
          failure = problem;
          stdin.end();
        };
        if (msg.method === "session/request_permission") {
          const { outcome } = calls.permission(session, msg.params);
          stdin.write(doubaoRpc({ id: msg.id, result: { outcome } }));
          return;
        }
        if (msg.method) {
          if (msg.id != null) stdin.write(doubaoRpc({ id: msg.id, error: { code: -32601, message: "Method not found" } }));
          else if (msg.method === "session/update" && asked && msg.params?.sessionId === session) {
            const update = msg.params.update;
            if (calls.update(update) === "native") {
              finish(DOUBAO_NATIVE_STOPPED);
              this.stop.abort();
            } else if (update?.sessionUpdate === "agent_message_chunk" && typeof update.content?.text === "string" && said.length < 2000) said += update.content.text;
          }
          return;
        }
        if (msg.id !== pending) return;
        const openSession = () => stdin.write(doubaoRequest(++pending, "session/new", { cwd, mcpServers: relay.servers() }));
        if (msg.error) {
          if (pending > 1 && !asked && relay.retry(msg.error)) return openSession();
          return finish(doubaoFailure(msg.error));
        }
        if (pending === 1) {
          if (msg.result?.protocolVersion !== 1) return finish("请更新豆包 CLI 后再试。");
          openSession();
        } else if (!asked) {
          const problem = relay.problem(msg.result);
          if (problem) return finish(problem);
          session = msg.result.sessionId;
          asked = true;
          stdin.write(doubaoRequest(++pending, "session/prompt", { sessionId: session, prompt: [{ type: "text", text: question(this.server) }] }));
        } else {
          finish(msg.result?.stopReason === "end_turn" ? undefined : "豆包未完成本次回答。");
        }
      }
    });
    if (asked) forgetDoubaoSession(program, env, cwd);
    if (failure) return failure;
    // A spent allowance comes as Doubao's answer, "近 7 天免费额度已用完，预计12月22日 15:54 恢复。", with a link to subscribe.
    if (/额度已?用(?:完|尽)|quota/i.test(said)) return said.replace(/\[[^\]]*\]\([^)]*\)/g, "").trim();
    if (pending && !exit.aborted) return exit.code === 0 ? "豆包连接意外中断。" : exit.stderr.trim().split("\n").slice(-3).join(" ") || `程序意外退出（${exit.code}）`;
    return undefined;
  }
}

/** A request answered by one of the standing Doubao sessions for this model and level of thought. */
export function askDoubaoTask(setup: DoubaoTaskSetup, task: DoubaoTask, signal: AbortSignal): Promise<DoubaoTaskReply> {
  signal.throwIfAborted();
  const key = [setup.program, setup.model ?? "", setup.reasoning ?? ""].join("\n");
  let pool = pools.get(key);
  if (!pool) pools.set(key, pool = new Pool(key, setup));
  const own = pool;
  return new Promise((resolve, reject) => {
    const pending: Pending = {
      task, signal, size: sizeOf(task), number: ++arrived, tries: 0, returned: 0, settled: false, resolve, reject,
      stopped: () => settle(pending, { error: signal.reason instanceof Error ? signal.reason : new Error("已停止。") })
    };
    signal.addEventListener("abort", pending.stopped, { once: true });
    own.add(pending);
  });
}

/** Test seam: shorter waits. */
export function setDoubaoTaskTimings(next: Partial<typeof timings>) {
  Object.assign(timings, next);
}
