import type { AssistantMessageEvent } from "@earendil-works/pi-ai";
import type { ImportCredentials } from "../conversion/model";
import type { AiPurpose } from "../settings/ai";
import type { Answer, Models, Work } from "./modelRelay";
import type { CliToolAnswer } from "./cli/runMcp";
import { localModelActions } from "../../shared/remoteAi";

export type Send = (channel: string, args: unknown[], signal?: AbortSignal) => Promise<any>;
export type Choices = Partial<Record<AiPurpose, ImportCredentials>>;

export function modelList(choices: Choices) {
  const models: Models = {};
  for (const purpose of ["assistant", "conversion"] as const) {
    const selected = choices[purpose];
    if (!selected) continue;
    const { model, api, provider, reasoningEffort, maxOutputTokens, contextWindow, structureModel, cli } = selected;
    models[purpose] = { model, api, provider, reasoningEffort, maxOutputTokens, contextWindow, structureModel, cliProvider: cli?.provider };
  }
  return models;
}

/** The model and its transport are fixed on the user's computer, including the executable for CLI tools. */
export class DesktopModels {
  private controller = new AbortController();
  private runs = new Map<string, AbortController>();
  private key?: string;
  private starting?: Promise<void>;
  constructor(private readonly send: Send, readonly choices: Choices) {
    if (!choices.assistant && !choices.conversion) throw new Error("请先在本机主窗口设置 ChalkLee AI 模型。");
  }
  get disconnected() { return this.controller.signal.aborted; }
  private async start() {
    this.key = await this.send("remote-ai:connect", [null, modelList(this.choices)], this.controller.signal);
    void this.poll().catch(() => this.close());
  }
  close() {
    if (this.controller.signal.aborted) return;
    this.controller.abort();
    if (this.key) void this.send("remote-ai:close", [this.key], AbortSignal.timeout(4000)).catch(() => {});
  }
  async run(channel: string, args: unknown[]) {
    if (!localModelActions.has(channel) || this.disconnected) throw new Error("本机模型连接已断开，请在设置中重新开启。");
    // Wait for the first submission. Opening settings alone must not start a worker on behalf of the host.
    await (this.starting ??= this.start().catch(error => { this.close(); throw error; }));
    return this.send("remote-ai:run", [this.key, channel, args], this.controller.signal);
  }
  private async poll() {
    const { signal } = this.controller;
    while (!signal.aborted) {
      const work: Work[] = await this.send("remote-ai:poll", [this.key], AbortSignal.any([signal, AbortSignal.timeout(35000)]));
      for (const { id, job } of work) {
        if (!job) { this.runs.get(id)?.abort(); continue; }
        if (this.runs.has(id)) continue;
        const run = new AbortController();
        this.runs.set(id, run);
        const stop = AbortSignal.any([signal, run.signal]);
        const answer = (reply: Answer) => this.send("remote-ai:answer", [this.key, id, reply], stop);
        void this.execute(id, job, stop, answer).catch(async error => {
          if (stop.aborted) return;
          let message = error instanceof Error ? error.message : "本机模型运行失败。";
          for (const choice of Object.values(this.choices)) if (choice.apiKey) message = message.split(choice.apiKey).join("[已隐藏]");
          await answer({ error: message.slice(0, 600) }).catch(() => this.close());
        }).finally(() => this.runs.delete(id));
      }
    }
  }
  private async execute(id: string, job: NonNullable<Work["job"]>, signal: AbortSignal, answer: (reply: Answer) => Promise<unknown>) {
    const chosen = this.choices[job.kind === "cli" ? "assistant" : job.purpose];
    if (!chosen?.model) throw new Error("请先在本机选择模型。");
    if (job.kind === "cli") {
      const { cli } = chosen;
      if (!cli) throw new Error("本机未选择命令行工具。");
      const [{ runCliTurn, requestImages }, { openCliRun }, { chalkLeeTools }] = await Promise.all([import("./cli/run"), import("./cli/runHost"), import("./tools/catalog")]);
      let sending = Promise.resolve<unknown>(undefined), lastUpdate = 0;
      await runCliTurn({
        provider: cli.provider, model: chosen.model, command: cli.command, reasoning: cli.reasoning,
        signal, branch: job.branch, systemPrompt: job.systemPrompt, images: requestImages(job.branch),
        tools: chalkLeeTools("assistant"), openRun: openCliRun,
        callTool: async (name, args, toolId, stop): Promise<CliToolAnswer> => {
          await sending;
          return this.send("remote-ai:call", [this.key, id, name, { args, id: toolId }], AbortSignal.any([signal, stop]));
        },
        onMessage: (message, finished) => {
          if (!finished && Date.now() - lastUpdate < 75) return;
          lastUpdate = Date.now();
          const snapshot = structuredClone(message);
          sending = sending.then(() => answer({ message: snapshot, finished }));
          void sending.catch(() => this.close());
        }
      });
      await sending;
      await answer({ done: true });
      return;
    }
    if (job.kind !== "stream" || job.purpose !== "assistant" && job.purpose !== "conversion") throw new Error("模型请求无效。");
    const { importModel, importStream } = await import("../conversion/model");
    const credentials = {
      ...chosen, model: job.structure && chosen.structureModel || chosen.model,
      reasoningEffort: job.reasoning, serviceThinking: job.serviceThinking ?? chosen.serviceThinking,
      maxOutputTokens: Math.min(job.maxTokens || 16000, chosen.maxOutputTokens ?? 16000),
      answerTimeoutMs: job.timeout
    };
    const stream = (await importStream(credentials, job.json))(importModel(credentials), job.context, { signal });
    let batch: AssistantMessageEvent[] = [], last = 0;
    for await (const event of stream) {
      signal.throwIfAborted();
      const end = event.type === "done" || event.type === "error";
      if (event.type === "error" && chosen.apiKey && event.error.errorMessage) {
        event.error.errorMessage = event.error.errorMessage.split(chosen.apiKey).join("[已隐藏]");
      }
      // Each delta contains the full reply so far. Combine consecutive text chunks before transmitting.
      const previous = batch.at(-1);
      if ("delta" in event && previous && "delta" in previous && previous.type === event.type && previous.contentIndex === event.contentIndex)
        batch[batch.length - 1] = { ...event, delta: previous.delta + event.delta };
      else batch.push(event);
      if (end || Date.now() - last >= 75 || batch.length >= 32) {
        await answer({ events: batch, done: end });
        batch = []; last = Date.now();
      }
      if (end) return;
    }
    throw new Error("本机模型没有返回完整的回答。");
  }
}
