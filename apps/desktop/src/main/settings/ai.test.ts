import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  deleteAiService, draftAiCredentials, getAiCredentials, getAiSettings, listAiModels, listAiServices,
  parseAiSettings, normalizeAiBaseUrl, normalizeProxyUrl, revealAiKey, saveAiService, selectAiModel, setAiReasoning, setupAiService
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
    expect(await getAiCredentials()).toMatchObject({ serviceThinking: true, maxOutputTokens: 65536, contextWindow: 1000000 });
    expect((await getAiCredentials()).reasoningEffort).toBeUndefined();
    expect((await setAiReasoning("high")).reasoning).toBe("high");
    expect(await getAiCredentials()).toMatchObject({ reasoningEffort: "high", maxOutputTokens: 65536, contextWindow: 1000000 });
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

  it("uses a command-line tool for conversations only, without an address or key", async () => {
    const cli = await saveAiService({ provider: "claude-code", name: "", baseUrl: "https://ignored.example", api: "openai-completions", models: [" "], proxy: "custom", proxyUrl: "x", command: " ~/bin/claude ", apiKey: "ignored" });
    expect(cli.services[0]).toMatchObject({ provider: "claude-code", name: "Claude Code CLI", baseUrl: "", models: ["default"], proxy: "direct", command: "~/bin/claude", hasApiKey: false });
    expect(cli.current).toEqual({ serviceId: cli.savedId, model: "default" });
    // Conversion has no model to send page images to until another configuration is added.
    expect(cli.conversion).toBeNull();
    await expect(getAiCredentials("conversion")).rejects.toThrow("命令行工具只用于对话");
    await expect(selectAiModel(cli.savedId, "default", "conversion")).rejects.toThrow("命令行工具只用于对话");
    expect(await getAiCredentials()).toEqual({ baseUrl: "", model: "default", apiKey: "", provider: "claude-code", cli: { provider: "claude-code", command: "~/bin/claude" } });
    // Its own thinking option, sent only from the AI panel.
    expect((await setAiReasoning("max")).reasoningLevels).toEqual(["default", "low", "medium", "high", "xhigh", "max"]);
    expect(await getAiCredentials()).toMatchObject({ reasoningEffort: "max" });
    const named = await saveAiService({ id: cli.savedId, provider: "claude-code", name: "", baseUrl: "", api: "openai-completions", models: ["opus"], proxy: "direct" });
    expect(named.services[0]).toMatchObject({ name: "Claude Code CLI opus", models: ["opus"] });
    expect(named.services[0].command).toBeUndefined();
    await expect(saveAiService({ provider: "codex", name: "", baseUrl: "", api: "openai-completions", models: [], proxy: "direct", command: "HTTPS_PROXY=x codex" })).rejects.toThrow("不要加环境变量");
    const api = await saveAiService(draft({ apiKey: "sk" }));
    expect(api.conversion?.serviceId).toBe(api.savedId);
    expect(api.current?.serviceId).toBe(cli.savedId);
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

  it("checks a DeepSeek key with DeepSeek before saving it, and checks the same configuration again after paying", async () => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => reply({ error: { message: "Authentication Fails" } }, 401));
    vi.stubGlobal("fetch", fetchMock);
    const test = vi.fn(async () => undefined);
    const key = `sk-${"0123456789abcdef".repeat(2)}`;
    await expect(setupAiService("deepseek", ` ${key} `, undefined, test)).rejects.toThrow("这个 API Key 不对");
    expect(fetchMock).toHaveBeenLastCalledWith("https://api.deepseek.com/user/balance", expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Bearer ${key}` }) }));
    expect((await listAiServices()).services).toEqual([]);
    await expect(setupAiService("deepseek", "sk-a b", undefined, test)).rejects.toThrow("空格或换行");
    await expect(setupAiService("custom", key, undefined, test)).rejects.toThrow("列出的服务");
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(setupAiService("deepseek", key, undefined, test)).rejects.toThrow("连不上 DeepSeek");

    fetchMock.mockResolvedValueOnce(reply({ is_available: false, balance_infos: [{ currency: "CNY", total_balance: "0.00", granted_balance: "0.00", topped_up_balance: "0.00" }] }));
    const unpaid = await setupAiService("deepseek", key, undefined, test);
    // The key works, so it is kept before the account is paid for: after paying, the teacher need not copy it again.
    expect(unpaid).toMatchObject({ available: false, balance: "0.00 元", conversion: { serviceId: unpaid.savedId, model: "deepseek-flash" } });
    expect(unpaid.services).toMatchObject([{ provider: "deepseek", name: "deepseek-flash", baseUrl: "https://api.deepseek.com/v1", models: ["deepseek-flash"], hasApiKey: true, setupUnpaid: true }]);
    // Until paid, conversion settings report unpaid rather than ready so the start page does not mark step 2 done.
    expect(await getAiSettings("conversion")).toMatchObject({ ready: false, unpaid: true, serviceName: "deepseek-flash", provider: "deepseek" });
    expect((await getOcrSettings()).configs.map(config => config.provider)).toEqual(["deepseek"]);

    fetchMock.mockResolvedValueOnce(reply({ is_available: true, balance_infos: [{ currency: "USD", total_balance: "1.20" }, { currency: "CNY", total_balance: "10.00" }] }));
    // Passing an empty key with savedId reuses the stored key (e.g. after closing and reopening settings).
    const paid = await setupAiService("deepseek", "", unpaid.savedId, test);
    expect(paid).toMatchObject({ available: true, balance: "10.00 元", savedId: unpaid.savedId });
    expect(paid.services).toHaveLength(1);
    expect(paid.services[0].setupUnpaid).toBeUndefined();
    expect(await getAiSettings("conversion")).toMatchObject({ ready: true, serviceName: "deepseek-flash", provider: "deepseek" });
    expect((await getOcrSettings()).configs).toHaveLength(1);
    expect(await revealAiKey(paid.savedId)).toBe(key);
    // DeepSeek's free balance query is enough; no request is sent to its model.
    expect(test).not.toHaveBeenCalled();
  });

  it("tries a key at each of a service's places until one takes it, and tells apart a wrong key, no money and an unopened model", async () => {
    const tried: string[] = [];
    const answers: (Error | undefined)[] = [];
    const test = vi.fn(async ([credentials]: { baseUrl: string; model: string }[]) => {
      tried.push(credentials.baseUrl);
      const answer = answers.shift();
      if (answer) throw answer;
    });
    const key = "sk-qianwen-0123456789abcdef";
    // A pay-as-you-go key is refused at the 套餐 address and taken at the pay-as-you-go one.
    answers.push(new Error('401: {"error":{"message":"Incorrect API key provided."}}'));
    const saved = await setupAiService("qianwen", key, undefined, test);
    expect(tried).toEqual(["https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1", "https://maas.qianwenaiapi.com/compatible-mode/v1"]);
    expect(saved).toMatchObject({ available: true, services: [{ provider: "qianwen", models: ["qwen3.8-flash"], hasApiKey: true }] });

    tried.length = 0;
    answers.push(new Error("401 Unauthorized"), new Error("401 Unauthorized"));
    await expect(setupAiService("moonshot", "sk-kimi-0123456789abcdefghij", undefined, test)).rejects.toThrow("这个 API Key 不对。请在 Kimi 新建一个");
    expect(tried).toEqual(["https://api.moonshot.cn/v1", "https://api.moonshot.ai/v1"]);
    expect((await listAiServices()).services).toHaveLength(1);

    answers.push(new Error('402: {"error":{"message":"Insufficient Balance"}}'));
    const unpaid = await setupAiService("zhipu", "0123456789abcdef0123456789abcdef.ABCDEFGHIJKLMNOP", undefined, test);
    expect(unpaid).toMatchObject({ available: false });
    expect(unpaid.services.find(item => item.id === unpaid.savedId)).toMatchObject({ provider: "zhipu", baseUrl: "https://open.bigmodel.cn/api/paas/v4" });

    // A model the account has not opened is named, even when the international site then refuses the key.
    answers.push(new Error('404: {"error":{"code":"ModelNotOpen","message":"Your account has not activated the model."}}'), new Error("401 Unauthorized"));
    await expect(setupAiService("volcengine", "01234567-89ab-cdef-0123-456789abcdef", undefined, test)).rejects.toThrow("这个账号还不能用模型“deepseek-v4-1-flash-261017”，请在火山方舟控制台开通后重试。");
    answers.push(new Error(`500 ${"x".repeat(10)} sk-tencent-0123456789abcdef`), new Error("401"));
    await expect(setupAiService("tokenhub", "sk-tencent-0123456789abcdef", undefined, test)).rejects.toThrow("腾讯云没有接通：500 xxxxxxxxxx [已隐藏]");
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
