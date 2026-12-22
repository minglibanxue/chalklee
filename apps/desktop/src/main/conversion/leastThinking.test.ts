import { describe, expect, it, vi } from "vitest";
import { normalizeContext } from "@earendil-works/pi-ai";
import { modelThinking } from "../agent/modelThinking";
import { AI_PROVIDER_PRESETS, isAiCliProvider, type AiProviderId } from "../../shared/settings/aiProviders";
import { importModel, importStream, type ImportCredentials } from "./model";
import { askBriefly } from "./briefAnswer";
import { leastThinking } from "./leastThinking";

vi.mock("./visionImage", () => ({ importVisionImage: vi.fn() }));

const credentialsFor = async (provider: AiProviderId, model: string, changes: Partial<ImportCredentials> = {}): Promise<ImportCredentials> => {
  const { baseUrl, apis: [api] } = AI_PROVIDER_PRESETS.find(preset => preset.id === provider)!;
  const { model: thinking } = await modelThinking({ provider, baseUrl, api }, model);
  return { provider, baseUrl, api, model, apiKey: "test-only", ...(thinking ? { thinking } : {}), ...changes };
};
/** The thinking settings of the request as it would leave this computer. */
const sent = async (credentials: ImportCredentials) => {
  let body: Record<string, any> = {};
  const fetch = (async (_url: unknown, init: RequestInit) => { body = JSON.parse(String(init.body)); throw new Error("not sent"); }) as unknown as typeof globalThis.fetch;
  const asked = { ...credentials, fetch }, stream = await importStream(asked, true);
  await stream(importModel(asked), normalizeContext({ systemPrompt: "核对", messages: [{ role: "user", content: "题", timestamp: 0 }] }), {}).result();
  const { thinking, enable_thinking, reasoning_effort, reasoning, output_config, temperature } = body;
  return JSON.parse(JSON.stringify({ thinking, enable_thinking, reasoning_effort, reasoning, output_config, temperature }));
};

describe("a step that asks for no thought", () => {
  it.each<[AiProviderId, string, Record<string, unknown>]>([
    ["moonshot", "kimi-k3.1-pro", { reasoning_effort: "low" }],
    ["zhipu", "glm-5.3-flash", { thinking: { type: "enabled" }, reasoning_effort: "low" }],
    ["minimax", "MiniMax-M3.1-Flash", { thinking: { type: "adaptive" }, output_config: { effort: "low" } }],
    ["anthropic", "claude-sonnet-5-5", { thinking: { type: "adaptive" }, output_config: { effort: "low" } }],
    ["openai", "gpt-6.2-sol", { reasoning: { effort: "low" } }],
    ["gemini", "gemini-4-neon", { reasoning_effort: "low" }],
    ["openrouter", "openai/gpt-6.2-sol", { reasoning: { effort: "low" } }],
    ["siliconflow", "zai-org/GLM-5.3-Flash", { thinking: { type: "enabled" }, reasoning_effort: "low" }],
    ["volcengine", "glm-5-3-flash-260828", { reasoning_effort: "low" }],
    ["tokenhub", "glm-5.3-flash", { reasoning_effort: "low" }],
    ["ollama", "glm-5.3-flash:cloud", { reasoning_effort: "low" }]
  ])("has %s's %s, which cannot go without, think as little as it can", async (provider, model, settings) => {
    const request = await sent(await credentialsFor(provider, model));
    expect(request).toMatchObject(settings);
    // A model that thinks takes no fixed temperature.
    expect(request).not.toHaveProperty("temperature");
  });

  it.each<[AiProviderId, string, Record<string, unknown>]>([
    ["deepseek", "deepseek-flash", { thinking: { type: "disabled" } }],
    ["qianwen", "qwen3.8-flash", { enable_thinking: false }],
    ["qianwen-token-plan", "deepseek-v4.1-flash", { enable_thinking: false }],
    ["siliconflow", "deepseek-ai/DeepSeek-V4.1-Flash", { enable_thinking: false }],
    ["volcengine", "deepseek-v4-1-flash-261017", { thinking: { type: "disabled" } }],
    ["volcengine", "doubao-seed-2-1-lite-260915", { thinking: { type: "disabled" } }],
    ["tokenhub", "deepseek/deepseek-flash", { thinking: { type: "disabled" } }],
    ["ollama", "deepseek-v4.1-flash:cloud", { reasoning_effort: "none" }]
  ])("switches %s's %s off", async (provider, model, settings) => {
    const credentials = await credentialsFor(provider, model), { temperature, ...switches } = await sent(credentials);
    expect(leastThinking(credentials)).toBeUndefined();
    expect(switches).toEqual(settings);
    expect(temperature).toBe(.1);
  });

  it("leaves a level asked for, a service's own default and a command-line tool as they are", async () => {
    expect(await sent(await credentialsFor("moonshot", "kimi-k3.1-pro", { reasoningEffort: "high" }))).toMatchObject({ reasoning_effort: "high" });
    expect(await sent(await credentialsFor("moonshot", "kimi-k3.1-pro", { thinking: undefined, serviceThinking: true }))).toEqual({});
    expect(leastThinking(await credentialsFor("anthropic", "claude-sonnet-5-5", { cli: { provider: "claude-code" } }))).toBeUndefined();
  });

  it("finds every suggested model a way to think little or not at all, or is known not to", async () => {
    const unsettled: string[] = [];
    for (const preset of AI_PROVIDER_PRESETS) for (const model of isAiCliProvider(preset.id) ? [] : preset.models) {
      const { temperature, ...switches } = await sent(await credentialsFor(preset.id, model));
      if (!Object.keys(switches).length) unsettled.push(`${preset.id} ${model}`);
    }
    // Their documentation does not say how thinking is switched.
    expect(unsettled).toEqual(["tokenhub hy4-flash", "dtmaas ling-3.2-flash", "dtmaas ling-3.2-air"]);
  });

  it("gives a short question to a model that cannot go without thinking the time and length to answer", async () => {
    const given = async (credentials: ImportCredentials) => {
      let limits: ImportCredentials | undefined;
      await askBriefly(credentials, async limited => { limits = limited; return "好"; }, raw => raw, new AbortController().signal, 500);
      return { time: limits!.answerTimeoutMs, length: limits!.maxOutputTokens };
    };
    expect(await given(await credentialsFor("deepseek", "deepseek-flash"))).toEqual({ time: 15000, length: 500 });
    expect(await given(await credentialsFor("moonshot", "kimi-k3.1-pro"))).toEqual({ time: 45000, length: undefined });
  });
});
