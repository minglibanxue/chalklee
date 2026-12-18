import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AI_STUDIO_OCR_MODELS, type AiStudioOcrModel } from "../../shared/settings/ocr";
import { ocrPageTranscript } from "./ocrTranscript";
import { pageRecognizer } from "./pageOcr";

vi.mock("node:timers/promises", { spy: true });
const jobs = "https://paddleocr.aistudio-app.com/api/v2/ocr/jobs";
const download = "https://results.bj.bcebos.com/page.jsonl?signature=private";
const token = "test-access-token";
const png = Buffer.from("image bytes").toString("base64");
const read = (signal = new AbortController().signal, model: AiStudioOcrModel = "PaddleOCR-VL-1.8") =>
  pageRecognizer({ provider: "aistudio-paddleocr-vl", apiKey: token, model }).recognize(png, "school.png", signal);
const reply = (data: unknown) => Response.json({ code: 0, data });
const submitted = () => reply({ jobId: "ocrjob-123" });
const done = (jsonUrl = download) => reply({ state: "done", resultUrl: { jsonUrl } });
const request = vi.fn();
beforeEach(() => {
  vi.mocked(delay).mockResolvedValue(undefined);
  vi.stubGlobal("fetch", request.mockReset());
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("uploads one image, waits for its job and reads the signed layout without forwarding the token", async () => {
  const prunedResult = { width: 2000, height: 2500, parsing_res_list: [
    { block_label: "text", block_bbox: [100, 200, 1500, 300], block_content: "1. 如图，求面积。" },
    { block_label: "formula", block_bbox: [200, 350, 700, 400], block_content: "x^2+2" },
    { block_label: "image", block_bbox: [200, 500, 800, 1000] }
  ] };
  request.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(reply({ state: "pending" }))
    .mockResolvedValueOnce(reply({ state: "running" })).mockResolvedValueOnce(done())
    .mockResolvedValueOnce(new Response(JSON.stringify({ result: { layoutParsingResults: [{ prunedResult }] } }) + "\n"));
  const page = await read();
  const status = jobs + "/ocrjob-123";
  expect(request.mock.calls.map(([url]) => url)).toEqual([jobs, status, status, status, download]);
  expect(request.mock.calls.map(([, init]) => new Headers(init.headers).get("Authorization")))
    .toEqual([...Array(4).fill("Bearer " + token), null]);
  const upload = request.mock.calls[0][1];
  expect(upload).toMatchObject({ method: "POST", redirect: "error" });
  expect(upload.body.get("model")).toBe("PaddleOCR-VL-1.8");
  expect(JSON.parse(upload.body.get("optionalPayload"))).toMatchObject({
    useDocOrientationClassify: false, useDocUnwarping: false, useLayoutDeform: false, layoutShapeMode: "rect"
  });
  expect(await upload.body.get("file").text()).toBe("image bytes");
  expect(page.provider).toBe("aistudio-paddleocr-vl");
  expect(page.layouts.map(block => block.text)).toEqual(["1. 如图，求面积。", "$$x^2+2$$", undefined]);
  expect(ocrPageTranscript(page).figures).toMatchObject([{ crop: [100, 200, 300, 200] }]);
});

it.each(AI_STUDIO_OCR_MODELS.filter(model => model !== "PP-OCRv5" && model !== "PaddleOCR-VL-1.8"))(
  "submits %s with compatible options and retains its figures", async model => {
    const prunedResult = { width: 800, height: 1600, parsing_res_list: [{ block_label: "image", block_bbox: [80, 160, 400, 480] }] };
    request.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(done())
      .mockResolvedValueOnce(Response.json({ result: { layoutParsingResults: [{ prunedResult }] } }));
    const page = await read(undefined, model);
    const form = request.mock.calls[0][1].body;
    expect(form.get("model")).toBe(model);
    expect(JSON.parse(form.get("optionalPayload"))).not.toHaveProperty("useLayoutDeform");
    expect(page.imageCandidates[0].box).toEqual([100, 100, 400, 200]);
  }
);

it("places plain OCR lines using the uploaded image and rejects mismatched boxes", async () => {
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9kAAAAASUVORK5CYII=";
  const recognize = (boxes: number[][]) => {
    const prunedResult = { rec_texts: ["第一课"], rec_boxes: boxes };
    request.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(done())
      .mockResolvedValueOnce(Response.json({ result: { ocrResults: [{ prunedResult }] } }));
    return pageRecognizer({ provider: "aistudio-paddleocr-vl", apiKey: token, model: "PP-OCRv5" })
      .recognize(image, "page.png", new AbortController().signal);
  };
  const result = await recognize([[0, 0, 1, 1]]);
  expect(request.mock.calls[0][1].body.get("model")).toBe("PP-OCRv5");
  expect(result.layouts).toMatchObject([{ type: "text", text: "第一课", box: [0, 0, 1000, 1000] }]);
  await expect(recognize([])).rejects.toThrow("文字和位置不匹配");
});

it("distinguishes daily limits and expired tokens from throttling and a single failed page", async () => {
  request.mockResolvedValueOnce(Response.json({ code: 12001 }, { status: 403 }));
  await expect(read()).rejects.toMatchObject({ account: true, message: expect.stringContaining("额度") });
  request.mockResolvedValueOnce(Response.json({ code: 401, msg: token }, { status: 401 }));
  await expect(read()).rejects.toMatchObject({ account: true, message: "飞桨星河社区 Access Token 无效或已过期，请重新填写。" });
  request.mockResolvedValueOnce(Response.json({ code: 12002 }, { status: 429 })).mockResolvedValueOnce(submitted())
    .mockResolvedValueOnce(Response.json({ code: 11003, data: { state: "failed", errorMsg: token } }));
  await expect(read()).rejects.toMatchObject({ account: false, message: "飞桨星河社区未能解析这一页。" });
  expect(request).toHaveBeenCalledTimes(5);
});

it("rejects a redirect outside the result service and multiple records for one page", async () => {
  request.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(done())
    .mockResolvedValueOnce(Response.redirect("https://untrusted.example.com/page"));
  await expect(read()).rejects.toThrow("地址无效");
  expect(request).toHaveBeenCalledTimes(3);
  request.mockResolvedValueOnce(submitted()).mockResolvedValueOnce(done()).mockResolvedValueOnce(new Response("{}\n{}"));
  await expect(read()).rejects.toThrow("单页识别结果无效");
});

it("stops polling when conversion is cancelled", async () => {
  const cancel = new AbortController();
  request.mockResolvedValueOnce(submitted()).mockImplementationOnce(() => {
    cancel.abort(new Error("cancelled"));
    return reply({ state: "running" });
  });
  await expect(read(cancel.signal)).rejects.toThrow("cancelled");
  expect(request).toHaveBeenCalledTimes(2);
});
