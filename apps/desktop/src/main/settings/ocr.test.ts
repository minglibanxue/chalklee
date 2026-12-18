import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ directory: "", available: true }));
vi.mock("electron", () => ({
  app: { getPath: () => state.directory },
  safeStorage: { isEncryptionAvailable: () => state.available, getSelectedStorageBackend: () => "keychain", encryptString: (key: string) => Buffer.from(`sealed:${key}`), decryptString: (buffer: Buffer) => buffer.toString().replace(/^sealed:/, "") }
}));
const { addDeepSeekOcr, chooseExternalOcr, chooseOcr, conversionOcr, deleteOcrConfig, externalOcr, externalOcrFallbackAllowed, getOcrSettings, ocrDraftConnection, onOcrSwitched, revealOcrKey, saveOcrConfig, setExternalOcrFallback, switchConversionOcrForBalance, switchExternalOcrForBalance, testOcrConnection } = await import("./ocr");
const file = () => path.join(state.directory, "ocr-settings.json");
const sealed = (key: string) => Buffer.from(`sealed:${key}`).toString("base64");
const BAIDU = "百度智能云 PaddleOCR-VL";
const config = (id: string, name = BAIDU) => ({ id, name, provider: "baidu-paddleocr-vl", hasApiKey: true, hasSecretKey: true });
const deepSeek = (id: string, name = "DeepSeek OCR") => ({ id, name, provider: "deepseek", hasApiKey: true, hasSecretKey: false });
beforeEach(async () => { state.directory = await mkdtemp(path.join(tmpdir(), "chalklee-ocr-settings-")); state.available = true; });
afterEach(async () => { await rm(state.directory, { recursive: true, force: true }); });

describe("OCR settings", () => {
  it("uses the conversion model until a model is added", async () => {
    expect(await getOcrSettings()).toEqual({ choice: "conversion", configs: [], external: "conversion", externalFallback: false });
    await expect(chooseOcr("missing")).rejects.toThrow("已被删除");
    expect(await conversionOcr()).toBeUndefined();
  });
  it("adds models with every key encrypted, chooses each new one, and names them apart", async () => {
    await expect(saveOcrConfig({ apiKey: "ak" })).rejects.toThrow("API Key 和 Secret Key");
    await expect(saveOcrConfig({ provider: "deepseek" })).rejects.toThrow("请填写 API Key。");
    await expect(readFile(file())).rejects.toMatchObject({ code: "ENOENT" });
    const first = await saveOcrConfig({ name: "", apiKey: " ak-1 ", secretKey: "sk-1" });
    const firstId = first.configs[0].id;
    expect(first).toEqual({ choice: firstId, configs: [config(firstId)], external: firstId, externalFallback: false });
    expect(await readFile(file(), "utf8")).not.toMatch(/ak-1|sk-1/);
    const second = await saveOcrConfig({ apiKey: "ak-2", secretKey: "sk-2" });
    const secondId = second.configs[1].id;
    expect(second).toEqual({ choice: secondId, configs: [config(firstId), config(secondId, `${BAIDU} 2`)], external: secondId, externalFallback: false });
    const third = await saveOcrConfig({ provider: "deepseek", apiKey: "sk-deepseek", secretKey: "ignored" });
    expect(third).toEqual({ choice: third.configs[2].id, configs: [config(firstId), config(secondId, `${BAIDU} 2`), deepSeek(third.configs[2].id)], external: third.configs[2].id, externalFallback: false });
    expect(await conversionOcr()).toEqual({ provider: "deepseek", connection: { apiKey: "sk-deepseek" } });
    await expect(revealOcrKey(third.configs[2].id, "secretKey")).rejects.toThrow("Secret Key");
    await expect(saveOcrConfig({ name: "不用 OCR", apiKey: "ak", secretKey: "sk" })).rejects.toThrow("已有名为“不用 OCR”的选项");
    await expect(saveOcrConfig({ id: secondId, name: BAIDU.toLowerCase() })).rejects.toThrow("已有名为");
    expect(await revealOcrKey(firstId, "apiKey")).toBe("ak-1");
  });
  it("changes one key of a model and keeps the other, its provider, its name and the current choice", async () => {
    const { configs: [added] } = await saveOcrConfig({ name: "学校账号", apiKey: "ak-1", secretKey: "sk-1" });
    await chooseOcr("conversion");
    expect(await saveOcrConfig({ id: added.id, name: "学校账号", provider: "deepseek", secretKey: "sk-2" })).toEqual({ choice: "conversion", configs: [config(added.id, "学校账号")], external: added.id, externalFallback: false });
    expect(await revealOcrKey(added.id, "apiKey")).toBe("ak-1");
    expect(await revealOcrKey(added.id, "secretKey")).toBe("sk-2");
    expect(await ocrDraftConnection({ id: added.id, apiKey: "ak-draft" })).toEqual({ provider: "baidu-paddleocr-vl", credentials: { apiKey: "ak-draft", secretKey: "sk-2" } });
    expect(await ocrDraftConnection({ provider: "deepseek", apiKey: "sk-draft" })).toEqual({ provider: "deepseek", connection: { apiKey: "sk-draft" } });
    await expect(saveOcrConfig({ id: added.id, apiKey: "  " })).rejects.toThrow("有效的 API Key");
    await expect(saveOcrConfig({ id: "missing", apiKey: "ak" })).rejects.toThrow("已被删除");
    expect(await revealOcrKey(added.id, "apiKey")).toBe("ak-1");
  });
  it("deletes a model with its keys; the conversion model takes over only when it was chosen", async () => {
    const { configs: [first] } = await saveOcrConfig({ apiKey: "ak-1", secretKey: "sk-1" });
    const { configs: [, second] } = await saveOcrConfig({ apiKey: "ak-2", secretKey: "sk-2" });
    expect(await deleteOcrConfig(second.id)).toEqual({ choice: "conversion", configs: [config(first.id)], external: first.id, externalFallback: false });
    await expect(revealOcrKey(second.id, "apiKey")).rejects.toThrow("已被删除");
    await chooseOcr(first.id);
    const { configs: [, third] } = await saveOcrConfig({ apiKey: "ak-3", secretKey: "sk-3" });
    expect((await deleteOcrConfig(first.id)).choice).toBe(third.id);
    expect((await deleteOcrConfig(third.id)).choice).toBe("conversion");
    await expect(readFile(file())).rejects.toMatchObject({ code: "ENOENT" });
  });
  it("adds DeepSeek OCR with a copied key once, chosen unless the person chose something still there", async () => {
    await addDeepSeekOcr("sk-model");
    const view = await getOcrSettings();
    expect(view).toEqual({ choice: view.configs[0].id, configs: [deepSeek(view.configs[0].id)], external: view.configs[0].id, externalFallback: false });
    expect(await revealOcrKey(view.configs[0].id, "apiKey")).toBe("sk-model");
    await addDeepSeekOcr("sk-other");
    expect(await getOcrSettings()).toEqual(view);
    // Deleted, it comes back with the next DeepSeek model, but leaves a chosen model chosen.
    await deleteOcrConfig(view.configs[0].id);
    const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    await addDeepSeekOcr("sk-model");
    expect((await getOcrSettings()).choice).toBe(baidu.id);
    await chooseOcr("conversion");
    await deleteOcrConfig((await getOcrSettings()).configs[1].id);
    await addDeepSeekOcr("sk-model");
    expect((await getOcrSettings()).choice).toBe("conversion");
  });
  it("reads the earlier single model: turned on it stays chosen, turned off it is only listed", async () => {
    await writeFile(file(), JSON.stringify({ enabled: true, provider: "baidu-paddleocr-vl", encryptedApiKey: sealed("ak"), encryptedSecretKey: sealed("sk") }));
    expect(await getOcrSettings()).toEqual({ choice: "paddleocr-vl", configs: [config("paddleocr-vl")], external: "paddleocr-vl", externalFallback: false });
    expect(await revealOcrKey("paddleocr-vl", "secretKey")).toBe("sk");
    await writeFile(file(), JSON.stringify({ enabled: false, provider: "baidu-paddleocr-vl", encryptedApiKey: sealed("ak"), encryptedSecretKey: sealed("sk") }));
    expect((await getOcrSettings()).choice).toBe("conversion");
    await saveOcrConfig({ id: "paddleocr-vl", name: "学校账号" });
    expect(JSON.parse(await readFile(file(), "utf8"))).toEqual({ configs: [{ id: "paddleocr-vl", name: "学校账号", provider: "baidu-paddleocr-vl", encryptedApiKey: sealed("ak"), encryptedSecretKey: sealed("sk") }] });
  });
  it("does not store keys when system encryption is unavailable", async () => {
    state.available = false;
    await expect(saveOcrConfig({ apiKey: "ak", secretKey: "sk" })).rejects.toThrow("系统凭据加密服务不可用");
    await expect(addDeepSeekOcr("sk-model")).rejects.toThrow("系统凭据加密服务不可用");
    await expect(readFile(file())).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("external AI OCR", () => {
  it("offers the OCR ChalkLee AI converts with, else the first added, until one is chosen on the 外部连接 page", async () => {
    expect(await externalOcr()).toBeUndefined();
    const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    const withDeepSeek = await saveOcrConfig({ provider: "deepseek", apiKey: "sk-ds" });
    const deepSeekId = withDeepSeek.configs[1].id;
    expect(withDeepSeek.external).toBe(deepSeekId);
    await chooseOcr("conversion");
    expect((await getOcrSettings()).external).toBe(baidu.id);
    expect(await externalOcr()).toEqual({ id: baidu.id, name: BAIDU, ocr: { provider: "baidu-paddleocr-vl", credentials: { apiKey: "ak", secretKey: "sk" } } });
    // Chosen there, it stays apart from what ChalkLee AI converts with.
    expect((await chooseExternalOcr(deepSeekId)).external).toBe(deepSeekId);
    await chooseOcr(baidu.id);
    expect(await getOcrSettings()).toMatchObject({ choice: baidu.id, external: deepSeekId });
    await chooseExternalOcr("conversion");
    expect(await externalOcr()).toBeUndefined();
    expect(await conversionOcr()).toEqual({ provider: "baidu-paddleocr-vl", credentials: { apiKey: "ak", secretKey: "sk" } });
    await expect(chooseExternalOcr("missing")).rejects.toThrow("已被删除");
  });
  it("makes a model added from the 外部连接 page their choice alone, and goes back to the default when it is deleted", async () => {
    const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    const added = await saveOcrConfig({ provider: "deepseek", apiKey: "sk-ds", external: true });
    const deepSeekId = added.configs[1].id;
    expect(added).toMatchObject({ choice: baidu.id, external: deepSeekId });
    expect((await deleteOcrConfig(deepSeekId)).external).toBe(baidu.id);
    // DeepSeek OCR added with a DeepSeek model leaves the teacher's choice for them as it is.
    await chooseExternalOcr("conversion");
    await addDeepSeekOcr("sk-model");
    expect(await getOcrSettings()).toMatchObject({ external: "conversion" });
  });
  it("goes on with another OCR once the balance of theirs runs out, ChalkLee AI's own first, never one that ran out", async () => {
    const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    const second = (await saveOcrConfig({ apiKey: "ak-2", secretKey: "sk-2" })).configs[1];
    const deepSeekId = (await saveOcrConfig({ provider: "deepseek", apiKey: "sk-ds" })).configs[2].id;
    await chooseExternalOcr(baidu.id);
    expect(await switchExternalOcrForBalance(baidu.id, [])).toEqual({ id: deepSeekId, name: "DeepSeek OCR", ocr: { provider: "deepseek", connection: { apiKey: "sk-ds" } } });
    expect(await getOcrSettings()).toMatchObject({ choice: deepSeekId, external: deepSeekId });
    expect(await switchExternalOcrForBalance(deepSeekId, [baidu.id])).toMatchObject({ id: second.id, name: `${BAIDU} 2` });
    expect(await switchExternalOcrForBalance(second.id, [baidu.id, deepSeekId])).toBeUndefined();
    expect((await getOcrSettings()).external).toBe(second.id);
    // Chosen again since, it goes on with that one; chosen to read without OCR, with none.
    await chooseExternalOcr(baidu.id);
    expect(await switchExternalOcrForBalance(second.id, [])).toMatchObject({ id: baidu.id });
    await chooseExternalOcr("conversion");
    expect(await switchExternalOcrForBalance(baidu.id, [])).toBeUndefined();
    expect((await getOcrSettings()).external).toBe("conversion");
  });
  it("goes on with another OCR for ChalkLee AI's conversions, external AI's own first, and says so once per switch", async () => {
    const heard: unknown[] = [];
    const stop = onOcrSwitched(switched => heard.push(switched));
    try {
      const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
      const second = (await saveOcrConfig({ apiKey: "ak-2", secretKey: "sk-2" })).configs[1];
      const deepSeekId = (await saveOcrConfig({ provider: "deepseek", apiKey: "sk-ds" })).configs[2].id;
      await chooseOcr(baidu.id);
      await chooseExternalOcr(deepSeekId);
      expect(await switchConversionOcrForBalance(baidu.id, [])).toMatchObject({ id: deepSeekId, name: "DeepSeek OCR" });
      // It becomes ChalkLee AI's choice; external AI's stays as chosen.
      expect(await getOcrSettings()).toMatchObject({ choice: deepSeekId, external: deepSeekId });
      expect(heard).toEqual([{ from: BAIDU, to: "DeepSeek OCR", external: false }]);
      // Another page of the same conversion, or another conversion, that found out late goes on with it, without saying it again.
      expect(await switchConversionOcrForBalance(baidu.id, [])).toMatchObject({ id: deepSeekId });
      expect(await switchConversionOcrForBalance(deepSeekId, [baidu.id])).toMatchObject({ id: second.id });
      expect(await switchConversionOcrForBalance(second.id, [baidu.id, deepSeekId])).toBeUndefined();
      expect(heard).toHaveLength(2);
      await switchExternalOcrForBalance(deepSeekId, []);
      expect(heard.at(-1)).toEqual({ from: "DeepSeek OCR", to: `${BAIDU} 2`, external: true });
    } finally { stop(); }
  });
  it("goes on with another OCR only when turned on for external AI, off by default, kept as models come and go", async () => {
    expect((await getOcrSettings()).externalFallback).toBe(false);
    expect(await externalOcrFallbackAllowed()).toBe(false);
    // Turned on before any model is added, it is still kept.
    expect((await setExternalOcrFallback(true)).externalFallback).toBe(true);
    const { configs: [baidu] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    await saveOcrConfig({ provider: "deepseek", apiKey: "sk-ds" });
    expect((await deleteOcrConfig(baidu.id)).externalFallback).toBe(true);
    expect(JSON.parse(await readFile(file(), "utf8"))).toMatchObject({ externalFallback: true });
    expect(await externalOcrFallbackAllowed()).toBe(true);
    await setExternalOcrFallback(false);
    expect(await externalOcrFallbackAllowed()).toBe(false);
    expect(JSON.parse(await readFile(file(), "utf8"))).not.toHaveProperty("externalFallback");
  });
});

describe("conversion OCR", () => {
  it("follows the choice in effect", async () => {
    expect(await conversionOcr()).toBeUndefined();
    await addDeepSeekOcr("sk-model");
    expect(await conversionOcr()).toEqual({ provider: "deepseek", connection: { apiKey: "sk-model" } });
    await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
    expect(await conversionOcr()).toEqual({ provider: "baidu-paddleocr-vl", credentials: { apiKey: "ak", secretKey: "sk" } });
    await chooseOcr("conversion");
    expect(await conversionOcr()).toBeUndefined();
  });
});

it("requires a valid Qwen workspace and saves it separately from the encrypted API key", async () => {
  const draft = { provider: "qwen-ocr" as const, apiKey: "qwen-test-key" };
  await expect(saveOcrConfig(draft)).rejects.toThrow("业务空间 ID");
  await expect(saveOcrConfig({ ...draft, workspaceId: "workspace.example.org" })).rejects.toThrow("业务空间 ID");
  const { configs: [config] } = await saveOcrConfig({ ...draft, workspaceId: "llm-test" });
  expect(config).toMatchObject({ workspaceId: "llm-test", hasApiKey: true, hasSecretKey: false });
  expect(await readFile(file(), "utf8")).not.toContain("qwen-test-key");
  const { configs: [updated] } = await saveOcrConfig({ id: config.id, workspaceId: "llm-second" });
  expect(updated.workspaceId).toBe("llm-second");
  expect(await conversionOcr()).toEqual({ ...draft, workspaceId: "llm-second", model: "qwen-vl-ocr-2026-09-28" });
});

it.each([
  { provider: "qwen-ocr", details: { workspaceId: "llm-test" }, original: "qwen-vl-ocr-2026-09-28", selected: "qwen3.5-ocr", invalid: "pipeline" },
  { provider: "mineru", details: {}, original: "vlm", selected: "pipeline", invalid: "qwen-vl-ocr" }
] as const)("keeps the original $provider model until changed, retaining credentials and rejecting other providers' models", async ({ provider, details, original, selected, invalid }) => {
  const id = "existing";
  const config = { id, provider, name: "学校账号", encryptedApiKey: sealed("existing-key"), ...details };
  await writeFile(file(), JSON.stringify({ choice: id, configs: [config] }));
  expect((await getOcrSettings()).configs[0].model).toBe(original);
  const connection = { provider, ...details, apiKey: "existing-key", model: selected };
  expect(await ocrDraftConnection({ id, model: selected })).toEqual(connection);
  expect(await conversionOcr()).toEqual({ ...connection, model: original });
  await saveOcrConfig({ id, model: selected });
  await saveOcrConfig({ id, name: "新名称" });
  await expect(ocrDraftConnection({ id, model: invalid })).rejects.toThrow("请选择");
  await expect(saveOcrConfig({ id, model: invalid })).rejects.toThrow("请选择");
  expect(await conversionOcr()).toEqual(connection);
  expect((await externalOcr())?.ocr).toEqual(connection);
});

it("keeps a SoMark API Key and service address, with the key bound to that address", async () => {
  const { configs: [somark] } = await saveOcrConfig({ provider: "somark", apiKey: "sk-somark" });
  expect(somark).toEqual({ id: somark.id, name: "SoMark", provider: "somark", hasApiKey: true, hasSecretKey: false, baseUrl: "https://somark.cn" });
  expect(await conversionOcr()).toEqual({ provider: "somark", apiKey: "sk-somark", baseUrl: "https://somark.cn" });
  // The documented /api/v1 base and the bare domain are the same address here.
  expect(await ocrDraftConnection({ provider: "somark", apiKey: "sk-draft", baseUrl: " https://somark.cn/api/v1 " }))
    .toEqual({ provider: "somark", apiKey: "sk-draft", baseUrl: "https://somark.cn" });
  await expect(ocrDraftConnection({ id: somark.id, baseUrl: "https://proxy.example.org" })).rejects.toThrow("更换服务地址后，请重新填写或清空 API Key");
  expect(await ocrDraftConnection({ id: somark.id })).toEqual({ provider: "somark", apiKey: "sk-somark", baseUrl: "https://somark.cn" });
  await expect(saveOcrConfig({ provider: "somark" })).rejects.toThrow("请填写 API Key");
  expect(await readFile(file(), "utf8")).not.toContain("sk-somark");
});

it("keeps a Doc2X API Key and service address, with the key bound to that address", async () => {
  const { configs: [doc2x] } = await saveOcrConfig({ provider: "doc2x", apiKey: "sk-doc2x" });
  expect(doc2x).toEqual({ id: doc2x.id, name: "Doc2X", provider: "doc2x", hasApiKey: true, hasSecretKey: false, baseUrl: "https://v2.doc2x.noedgeai.com" });
  expect(await conversionOcr()).toEqual({ provider: "doc2x", apiKey: "sk-doc2x", baseUrl: "https://v2.doc2x.noedgeai.com" });
  expect(await ocrDraftConnection({ provider: "doc2x", apiKey: "sk-draft", baseUrl: " https://v2.doc2x.noedgeai.com/api/v2 " }))
    .toEqual({ provider: "doc2x", apiKey: "sk-draft", baseUrl: "https://v2.doc2x.noedgeai.com/api/v2" });
  await expect(ocrDraftConnection({ id: doc2x.id, baseUrl: "https://proxy.example.org" })).rejects.toThrow("更换服务地址后，请重新填写或清空 API Key");
  expect(await ocrDraftConnection({ id: doc2x.id })).toEqual({ provider: "doc2x", apiKey: "sk-doc2x", baseUrl: "https://v2.doc2x.noedgeai.com" });
  await expect(saveOcrConfig({ provider: "doc2x" })).rejects.toThrow("请填写 API Key");
  expect(await readFile(file(), "utf8")).not.toContain("sk-doc2x");
});

it("keeps the AI Studio token encrypted and separate from Baidu Cloud credentials", async () => {
  const provider = "aistudio-paddleocr-vl";
  await expect(saveOcrConfig({ provider })).rejects.toThrow("Access Token");
  const { configs: [cloud] } = await saveOcrConfig({ apiKey: "ak", secretKey: "sk" });
  const { configs: [, studio] } = await saveOcrConfig({ provider, apiKey: " studio-token ", external: true });
  expect(studio).toEqual({ id: studio.id, name: "百度飞桨 PaddleOCR", model: "PaddleOCR-VL-1.8", provider, hasApiKey: true, hasSecretKey: false });
  expect(await readFile(file(), "utf8")).not.toContain("studio-token");
  expect(await conversionOcr()).toEqual({ provider: cloud.provider, credentials: { apiKey: "ak", secretKey: "sk" } });
  expect((await externalOcr())?.ocr).toEqual({ provider, apiKey: "studio-token", model: "PaddleOCR-VL-1.8" });
  await chooseOcr(studio.id);
  await saveOcrConfig({ id: studio.id, model: "PP-StructureV4" });
  await saveOcrConfig({ id: studio.id, name: "学校飞桨" });
  expect(await conversionOcr()).toEqual({ provider, apiKey: "studio-token", model: "PP-StructureV4" });
  expect(await ocrDraftConnection({ id: studio.id, apiKey: "new-token" })).toEqual({ provider, apiKey: "new-token", model: "PP-StructureV4" });
  expect(await ocrDraftConnection({ id: studio.id, model: "PP-OCRv5" })).toEqual({ provider, apiKey: "studio-token", model: "PP-OCRv5" });
  expect((await externalOcr())?.ocr).toMatchObject({ model: "PP-StructureV4" });
  expect(await revealOcrKey(studio.id, "apiKey")).toBe("studio-token");
});

it("keeps previous AI Studio configurations on VL 1.8 and rejects unsupported choices", async () => {
  const config = { id: "existing", provider: "aistudio-paddleocr-vl", name: "学校账号", encryptedApiKey: sealed("studio-token") };
  await writeFile(file(), JSON.stringify({ choice: config.id, configs: [config] }));
  expect((await getOcrSettings()).configs[0]).toMatchObject({ name: config.name, model: "PaddleOCR-VL-1.8" });
  const draft = { id: config.id, model: "unknown" as never };
  await expect(saveOcrConfig(draft)).rejects.toThrow("请选择");
  await expect(ocrDraftConnection(draft)).rejects.toThrow("请选择");
  expect(await conversionOcr()).toMatchObject({ model: "PaddleOCR-VL-1.8", apiKey: "studio-token" });
});

it("tests a draft AI Studio token on the built-in image without saving it or requiring readable words", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ code: 0, data: { jobId: "ocrjob-test" } }))
    .mockResolvedValueOnce(Response.json({ code: 0, data: { state: "done", resultUrl: { jsonUrl: "https://results.bj.bcebos.com/test.jsonl" } } }))
    .mockResolvedValueOnce(Response.json({ result: { layoutParsingResults: [{ prunedResult: { width: 320, height: 160, parsing_res_list: [] } }] } }));
  vi.stubGlobal("fetch", request);
  try {
    await expect(testOcrConnection({ provider: "aistudio-paddleocr-vl", apiKey: "test-token", model: "PaddleOCR-VL-1.5" })).resolves.toMatchObject({ latencyMs: expect.any(Number) });
    expect(request.mock.calls[0][1].body.get("model")).toBe("PaddleOCR-VL-1.5");
    expect(request.mock.calls[0][1].body.get("file").type).toBe("image/png");
    expect(request.mock.calls[0][1].headers.Authorization).toBe("Bearer test-token");
    expect((await getOcrSettings()).configs).toEqual([]);
  } finally { vi.unstubAllGlobals(); }
});

it("keeps the address of a self-hosted PaddleOCR-VL or GLM-OCR, which need no key", async () => {
  const { configs: [local] } = await saveOcrConfig({ provider: "paddleocr-vl-local" });
  expect(local).toEqual({ id: local.id, name: "PaddleOCR-VL 本地部署", provider: "paddleocr-vl-local", hasApiKey: false, hasSecretKey: false, baseUrl: "http://127.0.0.1:8080" });
  // The service's API page, or its endpoint, copied from the browser.
  for (const pasted of ["http://192.168.1.16:8000/docs", "http://192.168.1.16:8000/layout-parsing/"]) {
    expect((await saveOcrConfig({ id: local.id, baseUrl: pasted })).configs[0]).toMatchObject({ baseUrl: "http://192.168.1.16:8000" });
  }
  expect(await conversionOcr()).toEqual({ provider: "paddleocr-vl-local", baseUrl: "http://192.168.1.16:8000" });
  const { configs: [, glm] } = await saveOcrConfig({ provider: "glm-ocr-local", baseUrl: "http://192.168.1.16:5002/glmocr/parse" });
  expect(glm).toEqual({ id: glm.id, name: "GLM-OCR 本地部署", provider: "glm-ocr-local", hasApiKey: false, hasSecretKey: false, baseUrl: "http://192.168.1.16:5002" });
});

it("keeps a self-hosted MinerU's address, with an optional key that only goes to the address it was entered for", async () => {
  const { configs: [local] } = await saveOcrConfig({ provider: "mineru-local" });
  expect(local).toEqual({ id: local.id, name: "MinerU 本地部署", provider: "mineru-local", hasApiKey: false, hasSecretKey: false, baseUrl: "http://127.0.0.1:8000" });
  expect(await conversionOcr()).toEqual({ provider: "mineru-local", baseUrl: "http://127.0.0.1:8000" });
  // Copied from the address bar of the service's API page, or behind a reverse proxy's path.
  expect((await saveOcrConfig({ id: local.id, baseUrl: " http://192.168.1.20:8000/docs/ ", apiKey: "mineru-test-key" })).configs[0])
    .toMatchObject({ baseUrl: "http://192.168.1.20:8000", hasApiKey: true });
  expect(await conversionOcr()).toEqual({ provider: "mineru-local", baseUrl: "http://192.168.1.20:8000", apiKey: "mineru-test-key" });
  expect(await ocrDraftConnection({ provider: "mineru-local", baseUrl: "https://ocr.example.org/mineru/v1/tasks" })).toEqual({ provider: "mineru-local", baseUrl: "https://ocr.example.org/mineru" });
  expect(await ocrDraftConnection({ id: local.id, baseUrl: "http://192.168.1.20:8000/v1" })).toMatchObject({ apiKey: "mineru-test-key" });
  await expect(ocrDraftConnection({ id: local.id, baseUrl: "http://192.168.1.30:8000" })).rejects.toThrow("更换服务地址后，请重新填写或清空 API Key");
  await expect(saveOcrConfig({ id: local.id, baseUrl: "http://192.168.1.30:8000" })).rejects.toThrow("更换服务地址后");
  for (const baseUrl of ["192.168.1.30:8000", "ftp://192.168.1.30", "http://user:secret@192.168.1.30:8000", "http://192.168.1.30:8000/?token=1"]) {
    await expect(saveOcrConfig({ id: local.id, baseUrl, apiKey: "mineru-test-key" })).rejects.toThrow("服务地址");
  }
  // Clearing the key is how a service without one is reached at the new address.
  expect((await saveOcrConfig({ id: local.id, baseUrl: "http://192.168.1.30:8000", apiKey: "" })).configs[0]).toMatchObject({ baseUrl: "http://192.168.1.30:8000", hasApiKey: false });
  expect(await conversionOcr()).toEqual({ provider: "mineru-local", baseUrl: "http://192.168.1.30:8000" });
});
