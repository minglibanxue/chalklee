import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/** Several agent apps give up on a tool call after a minute, so one still going is answered before that. */
export const ANSWER_WITHIN_MS = 40_000;
/** How long a result nobody was there to take waits for the call to be made again: a reading, which may go out of date, less long. */
const KEEP_MS = 10 * 60_000, KEEP_READING_MS = 3 * 60_000;

export interface LongCall {
  name: string;
  /** The same for calls that ask for the same thing. */
  key: string;
  /** What the call works on, as it is now: once that has changed, the same call asks for something new. */
  state(): Promise<string>;
  /** The caller's own file: changed while a call works on it, that call is no longer what is asked for. */
  callerFile?: boolean;
  reading?: boolean;
  /** Aborted when this caller stops waiting. The work goes on. */
  signal: AbortSignal;
  start(): Promise<CallToolResult>;
  /** What it is doing now, for the answer given meanwhile. */
  doing?(): string | undefined;
  /** This caller waits for work an earlier call began. */
  joined?(signal: AbortSignal): void;
}

interface Work {
  done: Promise<CallToolResult>;
  began: number;
  /** As it was when the work began and, as the work itself may save the document, when it ended. */
  states: Set<string>;
  finished: boolean;
  reading: boolean;
  first: LongCall;
}

/**
 * Tool calls that may take minutes, such as opening a long scan. An app that gives up on one used to lose its result and,
 * asking again, began it anew: it never got there. The work now goes on by itself. A caller is told in time that it is
 * still going and asks again with the same arguments, which waits for that work or takes the result it left.
 */
export class LongCalls {
  private works = new Map<string, Work>();
  constructor(private readonly answerWithinMs = ANSWER_WITHIN_MS) {}

  async answer(call: LongCall): Promise<CallToolResult> {
    const state = await call.state();
    let work = this.works.get(call.key);
    if (work && !work.states.has(state) && (work.finished || call.callerFile)) work = undefined;
    if (work) call.joined?.(call.signal);
    else work = this.begin(call, state);
    const outcome = await this.wait(work, call.signal);
    if (outcome === "left") { call.signal.throwIfAborted(); throw new Error("调用方已停止等待。"); }
    if (outcome === "working") return this.working(call, work);
    if (this.works.get(call.key) === work) this.works.delete(call.key);
    return work.done;
  }
  /** The workspace is about to change: what was read of it before no longer answers a new call. */
  forgetReadings() {
    for (const [key, work] of this.works) if (work.reading) this.works.delete(key);
  }

  private begin(call: LongCall, state: string): Work {
    const work: Work = { done: call.start(), began: Date.now(), states: new Set([state]), finished: false, reading: call.reading === true, first: call };
    this.works.set(call.key, work);
    const ended = async () => {
      work.states.add(await call.state().catch(() => state));
      work.finished = true;
      setTimeout(() => { if (this.works.get(call.key) === work) this.works.delete(call.key); }, work.reading ? KEEP_READING_MS : KEEP_MS).unref();
    };
    void work.done.then(ended, ended);
    return work;
  }
  private wait(work: Work, signal: AbortSignal): Promise<"done" | "working" | "left"> {
    return new Promise(resolve => {
      const settle = (outcome: "done" | "working" | "left") => { clearTimeout(timer); signal.removeEventListener("abort", left); resolve(signal.aborted ? "left" : outcome); };
      const left = () => settle("left");
      const timer = setTimeout(() => settle("working"), this.answerWithinMs);
      signal.addEventListener("abort", left, { once: true });
      if (signal.aborted) left();
      const done = () => settle("done");
      void work.done.then(done, done);
    });
  }
  private working(call: LongCall, work: Work): CallToolResult {
    const doing = work.first.doing?.();
    return { content: [{ type: "text", text: JSON.stringify({
      working: true, seconds: Math.round((Date.now() - work.began) / 1000), ...(doing ? { doing } : {}),
      next: `还没做完，ChalkLee 在接着做，不是出错。现在就用完全相同的参数再调用一次 ${call.name}，会接着等这一次的结果，不会重新开始；再返回 working 就再调用，直到拿到结果。${call.callerFile ? "拿到结果之前不要改正在交付的文件。" : ""}`
    }, null, 2) }] };
  }
}

/** A file or folder as last written, to tell whether it has changed. */
export async function writtenState(file: string): Promise<string> {
  const info = await stat(file).catch(() => null);
  if (!info) return "";
  if (!info.isDirectory()) return `${info.size}:${info.mtimeMs}`;
  const names = (await readdir(file, { recursive: true }).catch(() => [] as string[])).sort().slice(0, 5000);
  const states = await Promise.all(names.map(async name => { const entry = await stat(path.join(file, name)).catch(() => null); return `${name}:${entry?.size}:${entry?.mtimeMs}`; }));
  return states.join("\n");
}
