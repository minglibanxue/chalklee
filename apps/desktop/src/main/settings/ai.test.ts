import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiProviderPreset } from "../../shared/settings/aiProviders";

const electron = vi.hoisted(() => ({ userData: "", proxyFetch: vi.fn(), setProxy: vi.fn(async () => {}) }));
vi.mock("electron", () => ({
  app: { getPath: () => electron.userData },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "keychain",
    encryptString: (value: string) => Buffer.from(`sealed:${value}`),
    decryptString: (value: Buffer) => value.toString().replace(/^sealed:/, "")
  },
  session: { fromPartition: () => ({ setProxy: electron.setProxy, fetch: electron.proxyFetch }) }
}));

const {
  deleteAiService, draftAiCredentials, getAiCredentials, getAiSettings, getAssistantRunSettings, setAssistantUsageLimit, listAiModels, listAiServices,
  parseAiSettings, normalizeAiBaseUrl, normalizeProxyUrl, revealAiKey, saveAiService, selectAiModel, setAiReasoning,
  conversionModelInUse, redrawRequirements, redrawWithConversionModel, setConversionFallback, setConversionRequirements, setRedrawRequirements, switchConversionForBalance, withLegacyTagPreference
} = await import("./ai");
const { getOcrSettings } = await import("./ocr");

const sealed = (value: string) => Buffer.from(`sealed:${value}`).toString("base64");
const draft = (patch: Record<string, unknown> = {}) => ({
  provider: "deepseek" as const, name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", api: "openai-completions" as const,
  models: ["deepseek-v4-flash"], proxy: "direct" as const, ...patch
});
const stored = async () => JSON.parse(await readFile(path.join(electron.userData, "ai-settings.json"), "utf8"));

beforeEach(async () => { electron.userData = await mkdtemp(path.join(tmpdir(), "chalklee-ai-settings-")); vi.clearAllMocks(); });
afterEach(async () => { await rm(electron.userData, { recursive: true, force: true }); vi.unstubAllGlobals(); });

describe("AI service settings", () => {
  it("opts into chat limits across models without changing conversion settings", async () => {
    expect((await listAiServices()).limitAssistantUsage).toBe(false);
    const chat = await saveAiService(draft({ apiKey: "sk-one", models: ["deepseek-v4-flash", "deepseek-v4-pro"] }));
    expect((await getAssistantRunSettings()).limitAssistantUsage).toBe(false);
    await setConversionFallback(true);
    expect((await setAssistantUsageLimit(true)).limitAssistantUsage).toBe(true);
    await selectAiModel(chat.savedId, "deepseek-v4-pro");
    expect(await getAssistantRunSettings()).toMatchObject({ limitAssistantUsage: true, credentials: { model: "deepseek-v4-pro" } });
    expect(await setAssistantUsageLimit(false)).toMatchObject({ limitAssistantUsage: false, conversionFallback: true });
    expect((await getAssistantRunSettings()).limitAssistantUsage).toBe(false);
    expect(await getAiCredentials("conversion")).toMatchObject({ model: "deepseek-v4-flash", apiKey: "sk-one" });
  });

  it("uses the former opt-out only as a fallback for the workspace's knowledge choice", async () => {
    const preferences = { onlyExisting: false, presets: [] };
    await saveAiService(draft({ apiKey: "sk-one" }));
    expect(await withLegacyTagPreference(preferences)).toEqual(preferences);
    await writeFile(path.join(electron.userData, "ai-settings.json"), JSON.stringify({ ...await stored(), conversionTags: false }));
    expect(await withLegacyTagPreference(preferences)).toEqual({ ...preferences, supplementKnowledge: false });
    expect(await withLegacyTagPreference({ ...preferences, supplementKnowledge: true })).toMatchObject({ supplementKnowledge: true });
    expect(await getAiCredentials("conversion")).not.toHaveProperty("tagQuestions");
  });

  it("starts empty, makes the first saved service current and switches models chosen in the AI panel", async () => {
    expect(await getAiSettings()).toMatchObject({ ready: false, hasApiKey: false });
    await expect(getAiCredentials()).rejects.toThrow("添加模型服务");
    await expect(saveAiService(draft())).rejects.toThrow("请输入 API Key");
    await expect(saveAiService(draft({ apiKey: "sk", models: [" ", ""] }))).rejects.toThrow("请选择一个模型");
    const first = await saveAiService(draft({ apiKey: " sk-one ", models: ["deepseek-v4-flash", " deepseek-v4-pro ", "deepseek-v4-flash"] }));
    expect(first.current).toEqual({ serviceId: first.savedId, model: "deepseek-v4-flash" });
    expect(first.services[0].models).toEqual(["deepseek-v4-flash", "deepseek-v4-pro"]);
    // Claude only speaks Anthropic Messages, whatever the form sends.
    await expect(saveAiService(draft({ name: " deepseek ", apiKey: "sk" }))).rejects.toThrow("已有名为");
    const second = await saveAiService(draft({ provider: "anthropic", name: "Claude", baseUrl: "https://api.anthropic.com/v1/messages", api: "openai-completions", models: ["claude-sonnet-5"], apiKey: "sk-two" }));
    expect(second.current?.serviceId).toBe(first.savedId);
    expect(second.services[1]).toMatchObject({ baseUrl: "https://api.anthropic.com", api: "anthropic-messages", hasApiKey: true });
    expect(JSON.stringify(await stored())).not.toContain("sk-two");
    await selectAiModel(first.savedId, "deepseek-v4-pro");
    expect(await getAiCredentials()).toMatchObject({ model: "deepseek-v4-pro", apiKey: "sk-one" });
    await expect(selectAiModel(first.savedId, "gone")).rejects.toThrow("已从服务中移除");
    await selectAiModel(second.savedId, "claude-sonnet-5");
    expect(await getAiCredentials()).toMatchObject({ api: "anthropic-messages", apiKey: "sk-two", model: "claude-sonnet-5" });
    expect(await getAiSettings()).toMatchObject({ ready: true, model: "claude-sonnet-5", serviceName: "Claude" });
    const remaining = await deleteAiService(second.savedId);
    expect(remaining.current).toEqual({ serviceId: first.savedId, model: "deepseek-v4-flash" });
  });

  it("stores Qianwen billing plans separately and never reuses a key at the other endpoint", async () => {
    const pay = { provider: "qianwen", name: "qwen3.8-flash", baseUrl: "https://maas.qianwenaiapi.com/compatible-mode/v1", models: ["qwen3.8-flash"] };
    const token = { provider: "qianwen-token-plan", name: "千问AI平台 qwen4-max", baseUrl: "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1", models: ["qwen4-max"] };
    const first = await saveAiService(draft({ ...pay, apiKey: "sk-ws-test" }));
    await expect(saveAiService(draft({ ...token, id: first.savedId }))).rejects.toThrow("更换服务地址后，请重新输入该服务的 API Key");
    const second = await saveAiService(draft({ ...token, apiKey: "sk-sp-test" }));
    await selectAiModel(second.savedId, "qwen4-max");
    expect(await getAiCredentials()).toMatchObject({ provider: token.provider, baseUrl: token.baseUrl, model: "qwen4-max", apiKey: "sk-sp-test" });
    expect(await getAiCredentials("conversion")).toMatchObject({ provider: pay.provider, baseUrl: pay.baseUrl, model: "qwen3.8-flash", apiKey: "sk-ws-test" });
  });

  it("keeps a Kimi Code subscription in chat and its key separate from the open platform and other regions", async () => {
    const subscription = draft({ provider: "kimi-code", name: "", baseUrl: "https://api.kimi.com/coding/v1", models: ["k3.2-flash"], apiKey: "sk-kimi-test" });
    const chat = await saveAiService(subscription);
    expect(chat.current).toEqual({ serviceId: chat.savedId, model: "k3.2-flash" });
    expect(chat.reasoningLevels).toEqual(["default", "low", "high", "max"]);
    expect(chat.conversion).toBeNull();
    expect(JSON.stringify(await stored())).not.toContain("sk-kimi-test");
    expect(await getAiCredentials()).toMatchObject({ provider: "kimi-code", apiKey: "sk-kimi-test", serviceThinking: true });
    for (const job of ["conversion", "redraw"] as const) {
      await expect(getAiCredentials(job)).rejects.toThrow("Kimi Code 订阅");
      await expect(selectAiModel(chat.savedId, "k3.2-flash", job)).rejects.toThrow("Kimi Code 订阅");
    }
    const pay = draft({ provider: "moonshot", name: "", baseUrl: "https://api.moonshot.cn/v1", models: ["kimi-k3.1-pro"] });
    await expect(saveAiService({ ...pay, id: chat.savedId })).rejects.toThrow("重新输入");
    await expect(draftAiCredentials({ ...subscription, apiKey: undefined, id: chat.savedId, baseUrl: "https://api.kimi.ai/coding/v1" }, true)).rejects.toThrow("重新输入");
    const other = await saveAiService({ ...pay, apiKey: "sk-platform" });
    expect(other.conversion?.serviceId).toBe(other.savedId);
    expect(other.current).toEqual(chat.current);
    await setConversionFallback(true);
    expect(await switchConversionForBalance(other.savedId, [])).toBeUndefined();
    expect(await getAiCredentials("conversion")).toMatchObject({ provider: "moonshot", apiKey: "sk-platform" });
    await setAiReasoning("off");
    expect(await getAiCredentials()).toMatchObject({ model: "k3.2-flash", reasoningEffort: "low" });
  });

  it("keeps the conversion model apart from the AI panel's model", async () => {
    const chat = await saveAiService(draft({ apiKey: "sk-chat" }));
    const vision = await saveAiService(draft({ provider: "bailian", name: "百炼", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", models: ["qwen3-vl-plus"], apiKey: "sk-vision" }));
    // The first usable service serves both until the teacher chooses otherwise.
    expect((await listAiServices()).conversion).toEqual({ serviceId: chat.savedId, model: "deepseek-v4-flash" });
    expect(await getAiCredentials("conversion")).toMatchObject({ model: "deepseek-v4-flash", apiKey: "sk-chat" });
    await selectAiModel(vision.savedId, "qwen3-vl-plus", "conversion");
    expect(await getAiCredentials("conversion")).toMatchObject({ model: "qwen3-vl-plus", apiKey: "sk-vision" });
    expect(await getAiSettings("conversion")).toMatchObject({ ready: true, model: "qwen3-vl-plus", serviceName: "百炼" });
    expect(await getAiCredentials()).toMatchObject({ model: "deepseek-v4-flash", apiKey: "sk-chat" });
    // Switching in the AI panel leaves conversion alone.
    await selectAiModel(vision.savedId, "qwen3-vl-plus");
    await selectAiModel(chat.savedId, "deepseek-v4-flash");
    expect(await getAiCredentials("conversion")).toMatchObject({ model: "qwen3-vl-plus", apiKey: "sk-vision" });
    // Deleting the conversion service falls back to the first usable one.
    expect((await deleteAiService(vision.savedId)).conversion).toEqual({ serviceId: chat.savedId, model: "deepseek-v4-flash" });
  });

  it("redraws pictures with the conversion model, unless one is chosen for them", async () => {
    const first = await saveAiService(draft({ apiKey: "sk-one" }));
    const vision = await saveAiService(draft({ provider: "bailian", name: "百炼", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", models: ["qwen3-vl-plus", "qwen4-max"], apiKey: "sk-vision" }));
    const claude = await saveAiService(draft({ provider: "anthropic", name: "Claude", baseUrl: "https://api.anthropic.com", api: "anthropic-messages", models: ["claude-sonnet-5"], apiKey: "sk-claude" }));
    expect((await listAiServices()).redraw).toBeNull();
    expect(await getAiCredentials("redraw")).toMatchObject({ model: "deepseek-v4-flash", apiKey: "sk-one" });
    // It follows the conversion model wherever that goes.
    await selectAiModel(claude.savedId, "claude-sonnet-5", "conversion");
    expect(await getAiCredentials("redraw")).toMatchObject({ model: "claude-sonnet-5", apiKey: "sk-claude" });

    expect((await selectAiModel(vision.savedId, "qwen4-max", "redraw")).redraw).toEqual({ serviceId: vision.savedId, model: "qwen4-max" });
    await selectAiModel(first.savedId, "deepseek-v4-flash", "conversion");
    expect(await getAiCredentials("redraw")).toMatchObject({ model: "qwen4-max", apiKey: "sk-vision" });
    expect(await getAiCredentials("conversion")).toMatchObject({ model: "deepseek-v4-flash" });
    expect(await getAiCredentials()).toMatchObject({ model: "deepseek-v4-flash" });

    // Gone, it gives way to the conversion model rather than to another service.
    expect((await deleteAiService(vision.savedId)).redraw).toBeNull();
    expect(await getAiCredentials("redraw")).toMatchObject({ model: "deepseek-v4-flash", apiKey: "sk-one" });
    await selectAiModel(claude.savedId, "claude-sonnet-5", "redraw");
    expect((await redrawWithConversionModel()).redraw).toBeNull();
    expect(await stored()).not.toHaveProperty("redrawId");
    expect(await getAiCredentials("redraw")).toMatchObject({ model: "deepseek-v4-flash" });
  });

  it("keeps the 重画要求 apart from the 转换要求, which redrawing does not get", async () => {
    await saveAiService(draft({ apiKey: "sk-one" }));
    await setConversionRequirements("全角标点");
    expect((await setRedrawRequirements(" 只用黑色 \n")).redrawRequirements).toBe("只用黑色");
    expect(await redrawRequirements()).toBe("只用黑色");
    expect(await getAiCredentials("redraw")).not.toHaveProperty("requirements");
    expect(await getAiCredentials("conversion")).toMatchObject({ requirements: "全角标点" });
    expect(await setRedrawRequirements("  ")).toMatchObject({ redrawRequirements: "", conversionRequirements: "全角标点" });
    expect(await stored()).not.toHaveProperty("redrawRequirements");
  });

  it("goes on converting with another service's model when the balance runs out, only when the teacher allows it", async () => {
    const deepseek = await saveAiService(draft({ apiKey: "sk-deepseek" }));
    const claude = await saveAiService(draft({ provider: "anthropic", name: "Claude", baseUrl: "https://api.anthropic.com", api: "anthropic-messages", models: ["claude-haiku-5", "claude-sonnet-5"], apiKey: "sk-claude" }));
    const qwen = await saveAiService(draft({ provider: "bailian", name: "百炼", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions", models: ["qwen3-vl-plus"], apiKey: "sk-qwen" }));
    expect(await conversionModelInUse()).toEqual({ serviceId: deepseek.savedId, name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-v4-flash" });
    // Off until chosen: the conversion stops as before.
    expect((await listAiServices()).conversionFallback).toBe(false);
    expect(await switchConversionForBalance(deepseek.savedId, [])).toBeUndefined();
    expect((await setConversionFallback(true)).conversionFallback).toBe(true);
    // The AI panel's model comes first, when it is another service's.
    await selectAiModel(qwen.savedId, "qwen3-vl-plus");
    expect(await switchConversionForBalance(deepseek.savedId, [])).toEqual({ serviceId: qwen.savedId, name: "百炼", model: "qwen3-vl-plus" });
    expect((await listAiServices()).conversion).toEqual({ serviceId: qwen.savedId, model: "qwen3-vl-plus" });
    // Another conversion that ran out on DeepSeek goes on with the model now chosen, without switching again.
    expect(await switchConversionForBalance(deepseek.savedId, [])).toEqual({ serviceId: qwen.savedId, name: "百炼", model: "qwen3-vl-plus" });
    // Out on 百炼 too: the next service, never one already out of balance.
    expect(await switchConversionForBalance(qwen.savedId, [deepseek.savedId])).toEqual({ serviceId: claude.savedId, name: "Claude", model: "claude-haiku-5" });
    expect(await switchConversionForBalance(claude.savedId, [deepseek.savedId, qwen.savedId])).toBeUndefined();
    expect((await listAiServices()).conversion).toEqual({ serviceId: claude.savedId, model: "claude-haiku-5" });
    expect((await setConversionFallback(false)).conversionFallback).toBe(false);
    expect(await stored()).not.toHaveProperty("conversionFallback");
  });

  it("switches to DeepSeek OCR only for DeepSeek conversion and otherwise lets the model recognize pages", async () => {
    const { conversionOcr, getOcrSettings, chooseOcr, saveOcrConfig, deleteOcrConfig } = await import("./ocr");
    const { getSearchSettings } = await import("./search");
    const deepseek = await saveAiService(draft({ apiKey: "sk-deepseek" }));
    const zhipu = await saveAiService(draft({ provider: "zhipu", name: "GLM", baseUrl: "https://open.bigmodel.cn/api/paas/v4", models: ["glm-5.3-flash"], apiKey: "sk-glm" }));
    const qwen = await saveAiService(draft({ provider: "qianwen-token-plan", name: "Qwen", baseUrl: "https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1", models: ["qwen4-max"], apiKey: "sk-plan" }));
    const other = await saveAiService(draft({ provider: "openai-compatible", name: "Other", baseUrl: "https://example.org/v1", apiKey: "sk-other" }));
    const { configs } = await saveOcrConfig({ provider: "qwen-ocr", apiKey: "sk-ocr", workspaceId: "llm-test" });
    const [deepseekOcr, glmOcr, qwenOcr] = configs;
    await chooseOcr(deepseekOcr.id);
    const search = await getSearchSettings();

    await selectAiModel(zhipu.savedId, "glm-5.3-flash");
    expect((await getOcrSettings()).choice).toBe(deepseekOcr.id);
    await selectAiModel(zhipu.savedId, "glm-5.3-flash", "conversion");
    expect(await conversionOcr()).toBeUndefined();
    await chooseOcr(glmOcr.id);
    await selectAiModel(qwen.savedId, "qwen4-max", "conversion");
    expect(await conversionOcr()).toBeUndefined();
    await chooseOcr(qwenOcr.id);
    // A reseller offering a DeepSeek model is not DeepSeek's own service.
    await selectAiModel(other.savedId, "deepseek-v4-flash", "conversion");
    expect(await conversionOcr()).toBeUndefined();
    await selectAiModel(deepseek.savedId, "deepseek-v4-flash", "conversion");
    expect(await conversionOcr()).toEqual({ provider: "deepseek", connection: { apiKey: "sk-deepseek" } });
    expect((await listAiServices()).current?.serviceId).toBe(zhipu.savedId);
    expect(await getSearchSettings()).toEqual(search);
    expect((await getOcrSettings()).configs).toEqual(configs);

    // The OCR can still be chosen independently, and reselecting the same model leaves it alone.
    await chooseOcr(glmOcr.id);
    await selectAiModel(deepseek.savedId, "deepseek-v4-flash", "conversion");
    expect((await getOcrSettings()).choice).toBe(glmOcr.id);
    // Without configured DeepSeek OCR, the conversion model reads pages itself.
    await deleteOcrConfig(deepseekOcr.id);
    await selectAiModel(zhipu.savedId, "glm-5.3-flash", "conversion");
    await chooseOcr(qwenOcr.id);
    await selectAiModel(deepseek.savedId, "deepseek-v4-flash", "conversion");
    expect(await conversionOcr()).toBeUndefined();
    expect((await getOcrSettings()).configs).toEqual([glmOcr, qwenOcr]);
  });

  it("adds DeepSeek OCR and search with their own copy of the key when a DeepSeek model gets its key", async () => {
    const { getOcrSettings, revealOcrKey } = await import("./ocr");
    const { getSearchSettings, revealSearchKey } = await import("./search");
    await saveAiService(draft({ provider: "moonshot", name: "Kimi", baseUrl: "https://api.moonshot.cn/v1", apiKey: "sk-kimi" }));
    expect((await getOcrSettings()).configs).toEqual([]);
    const { savedId } = await saveAiService(draft({ apiKey: "sk-deepseek" }));
    const [ocr, search] = [await getOcrSettings(), await getSearchSettings()];
    expect(ocr.configs).toMatchObject([{ name: "DeepSeek OCR", provider: "deepseek" }]);
    expect(search.configs).toMatchObject([{ name: "DeepSeek 搜索", provider: "deepseek" }]);
    expect([ocr.choice, search.choice]).toEqual([ocr.configs[0].id, search.configs[0].id]);
    expect(await revealOcrKey(ocr.configs[0].id, "apiKey")).toBe("sk-deepseek");
    expect(await revealSearchKey(search.configs[0].id)).toBe("sk-deepseek");
    // A new key for the model is not copied, and deleting the model keeps the services and their keys.
    await saveAiService(draft({ id: savedId, apiKey: "sk-new" }));
    await deleteAiService(savedId);
    expect(await getOcrSettings()).toEqual(ocr);
    expect(await revealSearchKey(search.configs[0].id)).toBe("sk-deepseek");
  });

  it("adds Zhipu GLM-OCR and search only for the China Mainland site, not Z.AI", async () => {
    const { getOcrSettings, revealOcrKey } = await import("./ocr");
    const { getSearchSettings, revealSearchKey } = await import("./search");
    await saveAiService(draft({ provider: "zhipu", name: "glm-global", baseUrl: "https://api.z.ai/api/paas/v4", apiKey: "sk-zai" }));
    expect((await getOcrSettings()).configs).toEqual([]);
    expect((await getSearchSettings()).configs).toEqual([]);
    await saveAiService(draft({ provider: "zhipu", name: "glm-cn", baseUrl: "https://open.bigmodel.cn/api/paas/v4", apiKey: "sk-zhipu-cn" }));
    const [ocr, search] = [await getOcrSettings(), await getSearchSettings()];
    expect(ocr.configs).toMatchObject([{ name: "智谱 GLM-OCR", provider: "glm-ocr" }]);
    expect(search.configs).toMatchObject([{ name: "智谱联网搜索", provider: "zhipu" }]);
    expect(await revealOcrKey(ocr.configs[0].id, "apiKey")).toBe("sk-zhipu-cn");
    expect(await revealSearchKey(search.configs[0].id)).toBe("sk-zhipu-cn");
  });

  it("thinks as much as chosen in the AI panel, only in conversations", async () => {
    await saveAiService(draft({ apiKey: "sk", models: ["deepseek-flash"] }));
    // By default the service thinks as it usually does: no level, and thinking is not switched off.
    expect((await listAiServices()).reasoning).toBe("default");
    expect(await getAiCredentials()).toMatchObject({ serviceThinking: true, maxOutputTokens: 384000, contextWindow: 1000000 });
    expect((await getAiCredentials()).reasoningEffort).toBeUndefined();
    expect((await setAiReasoning("high")).reasoning).toBe("high");
    expect(await getAiCredentials()).toMatchObject({ reasoningEffort: "high", maxOutputTokens: 384000, contextWindow: 1000000 });
    const conversion = await getAiCredentials("conversion");
    expect([conversion.reasoningEffort, conversion.serviceThinking, conversion.maxOutputTokens]).toEqual([undefined, undefined, undefined]);
    // Conversion steps choose their own levels; the catalog says how this model takes them.
    expect(conversion.thinking).toMatchObject({ reasoning: true, compat: { thinkingFormat: "deepseek" } });
    expect(parseAiSettings(await stored()).reasoning).toBe("high");
    expect((await setAiReasoning("off")).reasoning).toBe("off");
    const off = await getAiCredentials();
    expect([off.reasoningEffort, off.serviceThinking]).toEqual([undefined, undefined]);
    expect((await setAiReasoning("default")).reasoning).toBe("default");
    expect((await stored()).reasoning).toBeUndefined();
    // A level the model lacks uses the nearest one, while the choice itself is kept for other models.
    const medium = await setAiReasoning("medium");
    expect(medium).toMatchObject({ reasoning: "high", reasoningLevels: ["default", "off", "low", "high", "max"] });
    expect(await getAiCredentials()).toMatchObject({ reasoningEffort: "high", thinking: { reasoning: true, compat: { thinkingFormat: "deepseek" } } });
    expect((await stored()).reasoning).toBe("medium");
    expect(parseAiSettings({ ...(await stored()), reasoning: "extreme" }).reasoning).toBeUndefined();
  });

  // Capture the request after the SDK has filled its defaults and accounted for the input.
  async function chatBody(text = "你好") {
    const { normalizeContext } = await import("@earendil-works/pi-ai");
    const { importReviewModel, importReviewStream } = await import("../conversion/model");
    const { credentials } = await getAssistantRunSettings();
    let body: Record<string, unknown> | undefined;
    credentials.fetch = async (input, init) => {
      body = await new Request(input, init).json();
      return new Response("{}", { status: 400 });
    };
    const stream = await importReviewStream(credentials);
    await stream(importReviewModel(credentials), normalizeContext({ messages: [{ role: "user", content: text, timestamp: 0 }] })).result();
    expect(body).toHaveProperty("model", credentials.model);
    return body!;
  }

  it("uses the model's output capacity in chat regardless of the overall usage switch", async () => {
    await saveAiService(draft({ apiKey: "sk", models: ["deepseek-flash"] }));
    expect(await chatBody()).toHaveProperty("max_tokens", 384000);
    await setAssistantUsageLimit(true);
    await setAiReasoning("high");
    expect(await chatBody()).toHaveProperty("max_completion_tokens", 384000);
  });

  it("leaves SiliconFlow's chat output length to the service with thinking off or on", async () => {
    await saveAiService(draft({ provider: "siliconflow", baseUrl: "https://api.siliconflow.cn/v1", models: ["deepseek-ai/DeepSeek-V4.1-Flash"], apiKey: "sk" }));
    for (const level of ["off", "high"] as const) {
      await setAiReasoning(level);
      const body = await chatBody();
      expect(body).toHaveProperty("enable_thinking", level !== "off");
      expect(body).not.toHaveProperty("max_tokens");
      expect(body).not.toHaveProperty("max_completion_tokens");
    }
  });

  it("omits the optional output limit for uncatalogued Responses models", async () => {
    await saveAiService(draft({ provider: "openai-compatible", baseUrl: "https://example.test/v1", api: "openai-responses", models: ["custom-chat"], apiKey: "sk" }));
    expect(await chatBody()).not.toHaveProperty("max_output_tokens");
  });

  it("fits the required Messages output budget to the remaining context for unknown models", async () => {
    await saveAiService(draft({ provider: "anthropic-compatible", baseUrl: "https://example.test", api: "anthropic-messages", models: ["custom-chat"], apiKey: "sk" }));
    const short = await chatBody();
    const long = await chatBody("题目".repeat(10_000));
    expect(short.max_tokens).toBeGreaterThan(65536);
    expect(long.max_tokens).toBeGreaterThan(0);
    expect(long.max_tokens).toBeLessThan(Number(short.max_tokens));
  });

  it("uses a command-line tool without an address or key, converting only with one that takes pictures", async () => {
    const cli = await saveAiService({ provider: "claude-code", name: "", baseUrl: "https://ignored.example", api: "openai-completions", models: [" "], proxy: "custom", proxyUrl: "x", command: " ~/bin/chalklee-missing-claude ", apiKey: "ignored" });
    expect(cli.services[0]).toMatchObject({ provider: "claude-code", name: "Claude Code CLI", baseUrl: "", models: ["default"], proxy: "direct", command: "~/bin/chalklee-missing-claude", hasApiKey: false });
    expect(cli.current).toEqual({ serviceId: cli.savedId, model: "default" });
    // Claude Code takes page images, so it converts too: told apart from other tools by its own address.
    expect(cli.conversion).toEqual({ serviceId: cli.savedId, model: "default" });
    expect(await getAiCredentials()).toEqual({ baseUrl: "", model: "default", apiKey: "", provider: "claude-code", cli: { provider: "claude-code", command: "~/bin/chalklee-missing-claude" } });
    // Without a readable program there are no verified levels to offer.
    expect((await setAiReasoning("max")).reasoningLevels).toEqual(["default"]);
    expect((await getAiCredentials()).cli?.reasoning).toBeUndefined();
    const converting = await getAiCredentials("conversion");
    expect(converting).toMatchObject({ baseUrl: "cli:claude-code", model: "default", provider: "claude-code", cli: { provider: "claude-code", command: "~/bin/chalklee-missing-claude" } });
    expect(converting.apiKey).toBeTruthy();
    expect(converting.reasoningEffort).toBeUndefined();
    // A tool that takes no pictures answers conversations only.
    const open = await saveAiService({ provider: "opencode", command: path.join(electron.userData, "missing"), name: "", baseUrl: "", api: "openai-completions", models: [], proxy: "direct" });
    await expect(selectAiModel(open.savedId, "default", "conversion")).rejects.toThrow("看不到图片");
    expect(open.conversion?.serviceId).toBe(cli.savedId);
    await expect(saveAiService({ provider: "codex", name: "", baseUrl: "", api: "openai-completions", models: [], proxy: "direct", command: "HTTPS_PROXY=x codex" })).rejects.toThrow("不要加环境变量");
    const api = await saveAiService(draft({ apiKey: "sk" }));
    expect(api.conversion?.serviceId).toBe(cli.savedId);
    expect(api.current?.serviceId).toBe(cli.savedId);
    await selectAiModel(open.savedId, "default", "assistant");
    const named = await saveAiService({ id: cli.savedId, provider: "claude-code", name: "", baseUrl: "", api: "openai-completions", models: ["opus"], proxy: "direct" });
    expect(named.services[0]).toMatchObject({ name: "Claude Code CLI opus", models: ["opus"] });
    expect(named.services[0].command).toBeUndefined();
  });

  it("reads copied program paths in earlier settings and still rejects an environment assignment in quotes", async () => {
    const command = "C:\\Users\\Teacher's PC\\AppData\\Roaming\\npm\\doubao.cmd";
    const service = { id: "local", provider: "doubao-cli", models: ["default"], command: '"' + command + '"' };
    const parsed = parseAiSettings({ version: 2, services: [service] });
    expect(parsed.services[0].command).toBe(command);
    await expect(saveAiService(draft({ provider: "codex", command: '"HTTPS_PROXY=x codex"' }))).rejects.toThrow("不要加环境变量");
  });

  it("converts with no command-line tool that takes no pictures", async () => {
    const open = await saveAiService({ provider: "opencode", command: path.join(electron.userData, "missing"), name: "", baseUrl: "", api: "openai-completions", models: [], proxy: "direct" });
    expect(open.conversion).toBeNull();
    await expect(getAiCredentials("conversion")).rejects.toThrow("看不到图片");
    await expect(getAiCredentials("redraw")).rejects.toThrow("看不到图片");
    await expect(selectAiModel(open.savedId, open.services[0].models[0], "redraw")).rejects.toThrow("重画题图请选择其他模型");
    const api = await saveAiService(draft({ apiKey: "sk" }));
    expect(api.conversion?.serviceId).toBe(api.savedId);
  });

  it("starts conversion from the shared model in settings saved before the two were separate", () => {
    const service = { id: "a", provider: "deepseek", name: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", api: "openai-completions", models: ["m1", "m2"], proxy: "direct", encryptedApiKey: sealed("sk") };
    const parsed = parseAiSettings({ version: 2, activeId: "a", activeModel: "m2", services: [service] });
    expect(parsed).toMatchObject({ activeId: "a", activeModel: "m2", conversionId: "a", conversionModel: "m2" });
  });

  it("does not send a saved key to a different address", async () => {
    const { savedId } = await saveAiService(draft({ apiKey: "sk-secret" }));
    expect(await revealAiKey(savedId)).toBe("sk-secret");
    await expect(revealAiKey("missing")).rejects.toThrow("没有保存");
    await expect(saveAiService(draft({ id: savedId, baseUrl: "https://relay.example.com/v1" }))).rejects.toThrow("重新输入");
    await expect(draftAiCredentials(draft({ id: savedId, baseUrl: "https://relay.example.com/v1" }), true)).rejects.toThrow("重新输入");
    expect(await draftAiCredentials(draft({ id: savedId, baseUrl: "https://api.deepseek.com/v1/chat/completions", models: ["a", "b"] }), true))
      .toEqual([expect.objectContaining({ model: "a", apiKey: "sk-secret", baseUrl: "https://api.deepseek.com/v1" }), expect.objectContaining({ model: "b" })]);
  });

  it("lets local servers run without a key and refuses services that are not ready", async () => {
    const local = await saveAiService(draft({ provider: "ollama", name: "Ollama", baseUrl: "http://localhost:11434/v1", models: ["qwen3-vl"] }));
    expect(local.services[0]).toMatchObject({ hasApiKey: false });
    expect(local.current).toEqual({ serviceId: local.savedId, model: "qwen3-vl" });
    expect(await getAiCredentials()).toMatchObject({ apiKey: "chalklee-local", baseUrl: "http://localhost:11434/v1" });
    await expect(saveAiService(draft({ provider: "openai-compatible", baseUrl: "http://192.168.1.8:8000/v1" }))).rejects.toThrow("HTTPS");
    expect(parseAiSettings({ version: 2, activeId: "x", services: [{ id: "x", provider: "removed", api: "google", proxy: "tor" }] }))
      .toMatchObject({ activeId: null, services: [{ provider: "openai-compatible", api: "openai-completions", proxy: "direct", models: [] }] });
  });

  it("routes requests through an Electron session when a proxy is chosen", async () => {
    await saveAiService(draft({ apiKey: "sk-proxy", proxy: "custom", proxyUrl: "socks5://127.0.0.1:7890/" }));
    const credentials = await getAiCredentials();
    expect(electron.setProxy).toHaveBeenCalledWith({ mode: "fixed_servers", proxyRules: "socks5://127.0.0.1:7890" });
    await credentials.fetch!(new URL("https://api.deepseek.com/v1/models"));
    expect(electron.proxyFetch).toHaveBeenCalledWith("https://api.deepseek.com/v1/models", undefined);
    await expect(saveAiService(draft({ apiKey: "sk", proxy: "custom", proxyUrl: "ftp://proxy" }))).rejects.toThrow("代理地址");
  });

  it("keeps custom providers and the naming preference across saves and reloads", async () => {
    const first = await saveAiService(draft({ provider: "custom", name: "", nameIsCustom: false,
      baseUrl: "http://localhost:8000/v1", models: ["school-model-1"], api: "anthropic-messages" }));
    expect((await listAiServices()).services[0]).toMatchObject({ provider: "custom", name: "自定义 school-model-1", nameIsCustom: false,
      api: "anthropic-messages", baseUrl: "http://localhost:8000" });
    await saveAiService(draft({ id: first.savedId, provider: "custom", name: "学校模型", nameIsCustom: true,
      baseUrl: "http://localhost:8000", models: ["school-model-2"], api: "openai-responses" }));
    expect((await listAiServices()).services[0]).toMatchObject({ provider: "custom", name: "学校模型", nameIsCustom: true, api: "openai-responses" });
    expect((await stored()).services[0].nameIsCustom).toBe(true);
  });

  it.skipIf(process.platform === "win32")("uses the configured Codex model, follows pagination, and keeps extended modes out of conversion and other models", async () => {
    const command = path.join(electron.userData, "local codex");
    await writeFile(command, `#!/usr/bin/env node
if (process.argv[2] !== "app-server") process.exit(1);
const model = (id, levels) => ({ id, model: id, supportedReasoningEfforts: levels.map(reasoningEffort => ({reasoningEffort})) });
require("node:readline").createInterface({input:process.stdin}).on("line", line => {
  const {id, method, params} = JSON.parse(line);
  const reply = result => console.log(JSON.stringify({id,result}));
  if (method === "initialize") reply({});
  else if (method === "initialized") return;
  else if (method === "config/read") reply({config:{model:"long"}});
  else if (method === "model/list") {
    if (params.cursor === "more") reply({data:[model("long", ["low","medium","high","max","ultra","persistent"])]});
    else reply({data:[{...model("short", ["high","low"]), isDefault:true},{...model("old", []),hidden:true}],nextCursor:"more"});
  } else process.exit(1);
});`, { mode: 0o700 });
    const config = draft({ provider: "codex", name: "", models: [], command });
    expect(await listAiModels(config)).toEqual(["short", "long"]);
    const follow = await saveAiService(config);
    expect(follow.reasoningLevels).toEqual(["default", "low", "medium", "high", "max", "ultra", "persistent"]);
    await setAiReasoning("persistent");
    expect((await getAiCredentials()).cli?.reasoning).toBe("persistent");
    const conversion = await getAiCredentials("conversion");
    expect(conversion.cli?.levels).toContain("medium");
    expect(conversion.cli?.reasoning).toBeUndefined();
    const short = await saveAiService({ ...config, models: ["short"] });
    expect(await selectAiModel(short.savedId, "short")).toMatchObject({ reasoning: "high", reasoningLevels: ["default", "low", "high"] });
    expect((await selectAiModel(follow.savedId, "default")).reasoning).toBe("persistent");
    await setAiReasoning("ultra");
    expect((await getAiCredentials()).cli?.reasoning).toBe("ultra");
    const api = await saveAiService(draft({ apiKey: "sk", models: ["deepseek-flash"] }));
    expect((await selectAiModel(api.savedId, "deepseek-flash")).reasoning).toBe("max");
    expect((await getAiCredentials()).reasoningEffort).toBe("max");
  });

  it.skipIf(process.platform === "win32")("reads Claude Code aliases and their capabilities without sending a message", async () => {
    const command = path.join(electron.userData, "local claude");
    await writeFile(command, `#!/usr/bin/env node
const input = JSON.parse(require("fs").readFileSync(0,"utf8"));
if (input.type !== "control_request" || input.request.subtype !== "initialize") process.exit(1);
const models = [
  {value:"default",supportedEffortLevels:["low","high"]},
  {value:"opus",supportedEffortLevels:["low","medium","high","xhigh","max"]},
  {value:"small",supportsEffort:false,supportedEffortLevels:["high"]}
];
console.log(JSON.stringify({type:"control_response",response:{request_id:input.request_id,subtype:"success",response:{models}}}));`, { mode: 0o700 });
    const config = draft({ provider: "claude-code", name: "", models: [], command });
    expect(await listAiModels(config)).toEqual(["opus", "small"]);
    expect((await saveAiService(config)).reasoningLevels).toEqual(["default", "low", "high"]);
    const opus = await saveAiService({ ...config, models: ["opus"] });
    await selectAiModel(opus.savedId, "opus");
    expect((await setAiReasoning("max")).reasoningLevels).toEqual(["default", "low", "medium", "high", "xhigh", "max"]);
    expect((await getAiCredentials()).cli?.reasoning).toBe("max");
    expect((await getAiCredentials("conversion")).cli?.levels).toEqual(["low", "high"]);
    const small = await saveAiService({ ...config, models: ["small"] });
    expect((await selectAiModel(small.savedId, "small")).reasoningLevels).toEqual(["default"]);
  });

  it.skipIf(process.platform === "win32")("selects only listed Cursor variants and keeps the configured ID when following the CLI", async () => {
    const command = path.join(electron.userData, "local cursor");
    await writeFile(command, `#!/usr/bin/env node
if (process.argv[2] !== "--list-models") process.exit(1);
console.log("Available models:");
console.log("demo-low - Example Low");
console.log("demo-high - Example High");
console.log("unrelated-max - Another model");
`, { mode: 0o700 });
    const config = draft({ provider: "cursor", name: "", models: ["demo-low"], command });
    expect(await listAiModels(config)).toEqual(["demo-low", "demo-high", "unrelated-max"]);
    expect((await saveAiService(config)).reasoningLevels).toEqual(["default", "low", "high"]);
    await setAiReasoning("high");
    expect((await getAiCredentials()).model).toBe("demo-high");
    await setAiReasoning("default");
    expect((await getAiCredentials()).model).toBe("demo-low");
  });

  it.skipIf(process.platform === "win32")("uses Doubao for conversion with its own model and effort levels", async () => {
    const command = path.join(electron.userData, "local doubao");
    await writeFile(command, `#!/usr/bin/env node
if (process.argv.slice(2).join(" ") !== "model list --json") process.exit(1);
console.log(JSON.stringify({type:"result",is_error:false,result:{type:"model_list",models:[
  {id:"9",name:"Auto",is_default:true,efforts:["low","medium","high"]},
  {id:"seed-lite",name:"豆包 Lite",efforts:["high","none","low","unknown"]},
  {id:"--invalid",efforts:["low"]}
]}}));`, { mode: 0o700 });
    const config = draft({ provider: "doubao-cli", name: "", models: [], command });
    expect(await listAiModels(config)).toEqual(["9", "seed-lite"]);
    const follow = await saveAiService(config);
    expect(follow.services[0]).toMatchObject({ name: "豆包 CLI", hasApiKey: false, models: ["default"] });
    expect(follow.reasoningLevels).toEqual(["default", "low", "medium", "high"]);
    expect(follow.conversion).toEqual({ serviceId: follow.savedId, model: "default" });
    const named = await saveAiService({ ...config, models: ["seed-lite"] });
    expect((await selectAiModel(named.savedId, "seed-lite")).reasoningLevels).toEqual(["default", "off", "low", "high"]);
    await setAiReasoning("high");
    expect(await getAiCredentials()).toMatchObject({ model: "seed-lite", cli: { provider: "doubao-cli", command, reasoning: "high" } });
    expect(await getAiCredentials("conversion")).toMatchObject({ baseUrl: "cli:doubao-cli", model: "default", cli: { provider: "doubao-cli", command, levels: ["low", "medium", "high"] } });
    await selectAiModel(named.savedId, "seed-lite", "conversion");
    const conversion = await getAiCredentials("conversion");
    expect(conversion).toMatchObject({ model: "seed-lite", cli: { provider: "doubao-cli", levels: ["off", "low", "high"] } });
    expect(conversion.cli?.reasoning).toBeUndefined();
  });

  it("reads CodeBuddy models and keeps chat effort separate from conversion steps", async () => {
    const windows = process.platform === "win32";
    const bin = path.join(electron.userData, "Teacher's PC (1)");
    await mkdir(bin);
    const program = path.join(bin, "local codebuddy.cjs");
    const command = windows ? path.join(bin, "local codebuddy.cmd") : program;
    if (windows) await writeFile(command, `@"${process.execPath}" "%~dp0local codebuddy.cjs" %*\r\n`);
    await writeFile(program, `#!/usr/bin/env node
const fs = require("node:fs");
fs.writeFileSync(__filename + ".pid", String(process.pid));
// A long-lived ACP server, even when its launcher is gone.
setTimeout(() => process.exit(1), 15000);
const lines = require("node:readline").createInterface({ input: process.stdin });
lines.on("line", async line => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") {
    while (fs.existsSync(__filename + ".pause")) await new Promise(resolve => setTimeout(resolve, 20));
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: 1 } }));
  } else if (method === "session/new" && !params.mcpServers.length) {
    const availableModels = [{ modelId: "fast-free", name: "Fast" }, { modelId: "fast", name: "Fast",
      _meta: { effortOptions: ["max", "low", "high", "high", "unknown"].map(value => ({ value })) } },
      { modelId: "fast" }, { modelId: "bad id" }, null];
    const configOptions = [{ id: "thought_level", options: [{ value: "high" }, { value: "enabled" }] }];
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { models: { currentModelId: "fast-free", availableModels }, configOptions } }));
  } else process.exit(1);
});`, { mode: 0o700 });
    const config = draft({ provider: "codebuddy", name: "", models: [], command: '"' + command + '"' });
    const saved = await saveAiService(config);
    expect((await stored()).services[0].command).toBe(command);
    expect((await listAiServices()).current).toEqual({ serviceId: saved.savedId, model: "default" });
    await expect(readFile(program + ".pid")).rejects.toMatchObject({ code: "ENOENT" });
    expect((await listAiServices("assistant")).reasoningLevels).toEqual(["default", "off", "high"]);
    // Reopening settings must also work during a refresh that has not returned any models yet.
    await writeFile(program + ".pause", "");
    const refresh = listAiModels(config);
    try {
      expect((await listAiServices()).current).toEqual(saved.current);
    } finally {
      await rm(program + ".pause");
    }
    expect(await refresh).toEqual(["fast-free", "fast"]);
    const pid = Number(await readFile(program + ".pid", "utf8"));
    await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    await rm(command);
    const follow = await saveAiService({ ...config, id: saved.savedId });
    expect(follow.reasoningLevels).toEqual(["default", "off", "high"]);
    const fast = await saveAiService({ ...config, models: ["fast"] });
    expect((await selectAiModel(fast.savedId, "fast")).reasoningLevels).toEqual(["default", "off", "low", "high", "max"]);
    await setAiReasoning("low");
    expect((await getAiCredentials()).cli?.reasoning).toBe("low");
    expect((await selectAiModel(follow.savedId, "default")).reasoning).toBe("high");
    expect((await selectAiModel(fast.savedId, "fast")).reasoning).toBe("low");
    await selectAiModel(fast.savedId, "fast", "conversion");
    const conversion = await getAiCredentials("conversion");
    expect(conversion.cli?.levels).toEqual(["off", "low", "high", "max"]);
    expect(conversion.reasoningEffort).toBeUndefined();
    await setAiReasoning("default");
    expect((await getAiCredentials()).cli?.reasoning).toBeUndefined();
    await expect(listAiModels(config)).rejects.toThrow("找不到 CodeBuddy CLI");
    expect((await listAiServices()).reasoningLevels).toEqual(["default"]);
  });

  it("lists the service's models with the right authentication per format", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: "b-model" }, { id: "a-model" }, { id: "b-model" }] })));
    vi.stubGlobal("fetch", fetchMock);
    expect(await listAiModels(draft({ apiKey: "sk-list" }))).toEqual(["a-model", "b-model"]);
    expect(fetchMock).toHaveBeenLastCalledWith("https://api.deepseek.com/v1/models", expect.objectContaining({ headers: { Authorization: "Bearer sk-list" } }));
    await listAiModels(draft({ provider: "anthropic", baseUrl: "https://api.anthropic.com", api: "anthropic-messages", models: [], apiKey: "sk-ant" }));
    expect(fetchMock).toHaveBeenLastCalledWith("https://api.anthropic.com/v1/models?limit=1000", expect.objectContaining({ headers: { "x-api-key": "sk-ant", "anthropic-version": "2023-06-01" } }));
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    await expect(listAiModels(draft({ apiKey: "sk-list" }))).rejects.toThrow("检查服务地址和接口格式");
  });

  it("uses the full DTMaaS model list only at its preset address and keeps inference on /v1", async () => {
    const preset = aiProviderPreset("dtmaas");
    const config = draft({ provider: preset.id, name: "", baseUrl: preset.baseUrl, models: [preset.model], apiKey: "sk-maas" });
    const fetchMock = vi.fn(async () => Response.json({ data: [{ id: "ling-3.2-air" }] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await listAiModels(config)).toEqual(["ling-3.2-air"]);
    expect(fetchMock).toHaveBeenLastCalledWith("https://maas-api.antdigital.com/compatible-mode/v1/models",
      expect.objectContaining({ headers: { Authorization: "Bearer sk-maas" } }));
    await saveAiService(config);
    for (const purpose of ["assistant", "conversion"] as const) {
      expect(await getAiCredentials(purpose)).toMatchObject({
        provider: "dtmaas", api: "openai-completions", baseUrl: "https://maas-api.antdigital.com/v1", model: "ling-3.2-flash"
      });
    }
    await listAiModels({ ...config, baseUrl: "https://school.example/ai/v1", apiKey: "sk-school" });
    expect(fetchMock).toHaveBeenLastCalledWith("https://school.example/ai/v1/models",
      expect.objectContaining({ headers: { Authorization: "Bearer sk-school" } }));
  });

  it("normalizes pasted addresses for each wire format", () => {
    expect(normalizeAiBaseUrl("https://api.deepseek.com")).toBe("https://api.deepseek.com/v1");
    expect(normalizeAiBaseUrl("https://open.bigmodel.cn/api/paas/v4/chat/completions/")).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(normalizeAiBaseUrl("https://api.openai.com/v1/responses", "openai-responses")).toBe("https://api.openai.com/v1");
    expect(normalizeAiBaseUrl("https://api.anthropic.com/v1", "anthropic-messages")).toBe("https://api.anthropic.com");
    expect(normalizeAiBaseUrl("https://api.minimaxi.com/anthropic/v1/messages", "anthropic-messages")).toBe("https://api.minimaxi.com/anthropic");
    expect(() => normalizeAiBaseUrl("https://user:pass@example.com/v1")).toThrow("凭据");
    expect(() => normalizeAiBaseUrl("example.com")).toThrow("完整的服务地址");
    expect(normalizeProxyUrl("http://127.0.0.1:7890")).toBe("http://127.0.0.1:7890");
  });
});
