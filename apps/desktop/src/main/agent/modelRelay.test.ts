import { expect, it, vi } from "vitest";
import { streamSimple } from "@earendil-works/pi-ai/api/openai-completions";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { normalizeContext, type AssistantMessage } from "@earendil-works/pi-ai";
import { importModel, importStream } from "../conversion/model";
import { DesktopModels, type Choices, type Send } from "./desktopModels";
import { ModelRelays, modelSource } from "./modelRelay";
import { runCliTurn, type CliTurnOptions } from "./cli/run";

vi.mock("@earendil-works/pi-ai/api/openai-completions", () => ({ streamSimple: vi.fn() }));
vi.mock("./cli/run", () => ({ runCliTurn: vi.fn(), requestImages: () => [] }));

const message: AssistantMessage = {
  role: "assistant", content: [{ type: "text", text: "完成" }], api: "openai-completions", provider: "chalklee",
  model: "chat", stopReason: "stop", timestamp: Date.now(),
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
};
const local = { apiKey: "private-key", baseUrl: "https://private.invalid", model: "chat" };
const simulate = async (choices: Choices, invoke: (channel: string) => Promise<unknown>) => {
  const relays = new ModelRelays();
  const sent: string[] = [];
  const send: Send = async (channel, args) => {
    const json = JSON.stringify(args);
    sent.push(json);
    const reply = await relays.handle("/papers", "page", channel, JSON.parse(json), invoke);
    return reply && JSON.parse(JSON.stringify(reply));
  };
  const models = new DesktopModels(send, choices);
  expect(sent).toEqual([]);
  return { models, sent };
};

it("runs chat and conversion with the desktop's own provider without sharing secrets", async () => {
  const requests: string[] = [];
  vi.mocked(streamSimple).mockImplementation((model, _context, options) => {
    requests.push(model.id);
    expect(model.baseUrl).toBe(local.baseUrl);
    expect(options?.apiKey).toBe(local.apiKey);
    const stream = createAssistantMessageEventStream();
    stream.push({ type: "start", partial: message });
    stream.push({ type: "done", message, reason: "stop" }); stream.end();
    return stream;
  });
  const { models, sent } = await simulate({ assistant: local, conversion: { ...local, model: "paper" } }, async channel => {
    const credentials = modelSource.getStore()!.credentials(channel === "assistant:send" ? "assistant" : "conversion");
    expect(credentials.apiKey).not.toBe(local.apiKey);
    const stream = await importStream(credentials);
    return stream(importModel(credentials), normalizeContext({ messages: [] })).result();
  });
  try {
    expect(await models.run("assistant:send", [])).toEqual(message);
    expect(await models.run("conversion:start", [])).toEqual(message);
    expect(requests).toEqual(["chat", "paper"]);
    expect(sent.join("")).not.toMatch(/private-key|private\.invalid/);
    await expect(models.run("document:write", [])).rejects.toThrow();
  } finally { models.close(); }
});

it("returns CLI tool calls to the originating conversation and never sends the configured executable", async () => {
  vi.mocked(runCliTurn).mockImplementation(async options => {
    expect(options.command).toBe("/private/cli");
    expect(await options.callTool("workspace_list", {}, "step", options.signal)).toEqual({ output: { value: ["paper.md"] } });
    options.onMessage(message, true);
  });
  const onMessage = vi.fn(), callTool = vi.fn(async () => ({ output: { value: ["paper.md"] } }));
  const { models, sent } = await simulate({ assistant: { ...local, cli: { provider: "codex", command: "/private/cli" } } }, async () => {
    const credentials = modelSource.getStore()!.credentials("assistant");
    expect(credentials.cli?.command).toBeUndefined();
    await credentials.relay!.turn({ signal: new AbortController().signal, branch: [], systemPrompt: "test", onMessage, callTool } as unknown as CliTurnOptions);
  });
  try {
    await models.run("assistant:send", []);
    expect(onMessage).toHaveBeenCalledWith(message, true);
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(sent.join("")).not.toMatch(/private-key|private\.invalid|private\/cli/);
  } finally { models.close(); }
});

it("does not reroute a pending model call on disconnect or accept answers from another folder", async () => {
  const relays = new ModelRelays(), unused = vi.fn();
  const key = await relays.handle("one", "page", "remote-ai:connect", [null, { assistant: { model: "chat" } }], unused);
  await expect(relays.handle("other", "page", "remote-ai:poll", [key], unused)).rejects.toThrow("断开");
  await expect(relays.handle("one", "other", "remote-ai:run", [key, "assistant:send", []], unused)).rejects.toThrow("断开");
  const pending = relays.handle("one", "page", "remote-ai:run", [key, "assistant:send", []], async () => {
    const credentials = modelSource.getStore()!.credentials("assistant");
    const stream = await importStream(credentials);
    return stream(importModel(credentials), normalizeContext({ messages: [] })).result();
  });
  await relays.handle("one", "page", "remote-ai:poll", [key], unused);
  await relays.handle("one", "page", "remote-ai:close", [key], unused);
  expect(await pending).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("断开") });
  expect(unused).not.toHaveBeenCalled();
});
