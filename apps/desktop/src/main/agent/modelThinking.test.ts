import { describe, expect, it } from "vitest";
import { effectiveThinking, modelThinking } from "./modelThinking";

describe("thinking levels per model", () => {
  it("offers the levels each model accepts, from pi-ai's catalog", async () => {
    const claude = await modelThinking({ provider: "anthropic", baseUrl: "https://api.anthropic.com", api: "anthropic-messages" }, "claude-sonnet-5-5");
    expect(claude.levels).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(claude.model?.compat).toMatchObject({ forceAdaptiveThinking: true, supportsTemperature: false });
    const deepSeek = await modelThinking({ provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", api: "openai-completions" }, "deepseek-flash");
    expect(deepSeek.levels).toEqual(["off", "low", "high", "max"]);
    expect(deepSeek.model?.compat).toMatchObject({ thinkingFormat: "deepseek" });
    expect(deepSeek.limits).toMatchObject({ maxTokens: 384000, contextWindow: 1000000 });
    const kimi = await modelThinking({ provider: "moonshot", baseUrl: "https://api.moonshot.cn/v1", api: "openai-completions" }, "kimi-k3");
    expect(kimi.levels).toEqual(["low", "high", "max"]);
    // Gemini is reached through its OpenAI endpoint: the levels apply, the native request format does not.
    const gemini = await modelThinking({ provider: "gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", api: "openai-completions" }, "gemini-3.8-flash");
    expect(gemini.levels).toEqual(["low", "medium", "high"]);
    expect(gemini.model?.compat).toBeUndefined();
  });

  it.each(["https://api.moonshot.cn/v1", "https://api.moonshot.ai/v1"])("keeps Kimi K3.1 reasoning enabled on %s", async baseUrl => {
    for (const model of ["kimi-k3.1-pro", "kimi-k3.1-pro-highspeed"]) {
      const thinking = await modelThinking({ provider: "moonshot", baseUrl, api: "openai-completions" }, model);
      expect(thinking.levels).toEqual(["low", "high", "max"]);
      expect(effectiveThinking("off", thinking.levels)).toBe("low");
      expect(thinking.model?.compat).toMatchObject({ thinkingFormat: "openai", supportsReasoningEffort: true, requiresReasoningContentOnAssistantMessages: true });
    }
  });

  it("uses adaptive thinking for Fable 5.2", async () => {
    const thinking = await modelThinking({ provider: "anthropic", baseUrl: "https://api.anthropic.com", api: "anthropic-messages" }, "claude-fable-5-2");
    expect(thinking.levels).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(thinking.model?.compat).toMatchObject({ forceAdaptiveThinking: true });
  });

  it.each(["https://api.minimaxi.com/anthropic", "https://api.minimax.io/anthropic"])("offers mandatory adaptive thinking for MiniMax M3.1 Flash on %s", async baseUrl => {
    const thinking = await modelThinking({ provider: "minimax", baseUrl, api: "anthropic-messages" }, "MiniMax-M3.1-Flash");
    expect(thinking.limits).toEqual({ maxTokens: 524288, contextWindow: 1000000 });
    expect(thinking.levels).toEqual(["low", "medium", "high", "xhigh", "max"]);
    expect(effectiveThinking("off", thinking.levels)).toBe("low");
    expect(effectiveThinking("default", thinking.levels)).toBe("default");
    expect(thinking.model).toMatchObject({ reasoning: true, levelMap: { off: null, xhigh: "xhigh", max: "max" }, compat: { forceAdaptiveThinking: true, supportsTemperature: false } });
  });

  it.each(["qianwen", "qianwen-token-plan"] as const)("offers Qwen4-Max's final release levels and the Qwen3.8 catalog on %s", async provider => {
    const service = { provider, baseUrl: `https://${provider === "qianwen-token-plan" ? "token-plan." : ""}maas.qianwenaiapi.com/compatible-mode/v1`, api: "openai-completions" as const };
    const max = await modelThinking(service, "qwen4-max");
    expect(max.levels).toEqual(["off", "low", "high", "xhigh"]);
    expect(max.model?.compat).toMatchObject({ thinkingFormat: "qwen", supportsReasoningEffort: true });
    expect((await modelThinking(service, "qwen3.8-flash")).model?.compat).toMatchObject({ thinkingFormat: "qwen", supportsReasoningEffort: true });
  });

  it("falls back to the common levels for models the catalog does not describe", async () => {
    expect(await modelThinking({ provider: "volcengine", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", api: "openai-completions" }, "ep-20261201-abcde"))
      .toEqual({ levels: ["off", "low", "medium", "high"] });
    expect((await modelThinking({ provider: "deepseek", baseUrl: "https://api.deepseek.com/v1", api: "openai-completions" }, "deepseek-next")).model).toBeUndefined();
  });

  it("takes the levels of services without a catalog from their documentation", async () => {
    const ark = (model: string) => modelThinking({ provider: "volcengine", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", api: "openai-completions" }, model);
    expect((await ark("glm-5-3-flash-260828")).levels).toEqual(["low", "high", "max"]);
    expect(await ark("doubao-seed-2-1-lite-260915")).toMatchObject({ levels: ["off", "low", "medium", "high"], model: { compat: { thinkingFormat: "deepseek" } } });
    const hub = (api: "openai-completions" | "openai-responses") => modelThinking({ provider: "tokenhub", baseUrl: "https://tokenhub.tencentmaas.com/v1", api }, "deepseek/deepseek-flash");
    expect((await hub("openai-completions")).model?.compat).toMatchObject({ thinkingFormat: "deepseek" });
    // The documented switch is Chat Completions'.
    expect((await hub("openai-responses")).model).toBeUndefined();
  });

  it("uses the nearest accepted level, upwards first, and keeps the default", () => {
    expect(effectiveThinking("medium", ["off", "low", "high", "max"])).toBe("high");
    expect(effectiveThinking("off", ["low", "medium", "high"])).toBe("low");
    expect(effectiveThinking("max", ["off", "low", "medium", "high"])).toBe("high");
    expect(effectiveThinking("low", ["off", "low", "high"])).toBe("low");
    expect(effectiveThinking("default", [])).toBe("default");
  });
});
