import { afterEach, expect, it, vi } from "vitest";
import { ocrPageTranscript } from "./ocrTranscript";
import { pageRecognizer } from "./pageOcr";

const png = Buffer.from("mocked page data").toString("base64");
const signal = new AbortController().signal;
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A `/glmocr/parse` answer for one page, as the GLM-OCR SDK's service gives it: boxes in 0..1000, no page size. */
const answer = (blocks: { label: string; native_label: string; content: string | null; bbox_2d: number[] }[]) => Response.json({
  json_result: [blocks], markdown_result: "", layout_details: [blocks], md_results: "", data_info: { pages: [] }, usage: {}, model: "glm-ocr"
});

it("parses a page through the SDK's /glmocr/parse, reading its layout model's labels", async () => {
  const request = vi.fn().mockResolvedValueOnce(answer([
    { label: "text", native_label: "paragraph_title", content: "## 一、单选题（每小题3分，共24分）", bbox_2d: [200, 233, 433, 247] },
    { label: "text", native_label: "text", content: "2. 将两块长方体钢板左右对齐放置，则它的主视图是（    ）", bbox_2d: [198, 329, 783, 344] },
    { label: "image", native_label: "image", content: null, bbox_2d: [202, 350, 330, 413] },
    { label: "formula", native_label: "display_formula", content: "$$x^2=4$$", bbox_2d: [300, 420, 500, 440] }
  ]));
  vi.stubGlobal("fetch", request);
  const page = await pageRecognizer({ provider: "glm-ocr-local", baseUrl: "http://192.168.1.16:5002" }).recognize(png, "page.png", signal);
  expect(String(request.mock.calls[0][0])).toBe("http://192.168.1.16:5002/glmocr/parse");
  // The service refuses any other Content-Type, even with a charset.
  expect(new Headers(request.mock.calls[0][1].headers).get("Content-Type")).toBe("application/json");
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ images: [`data:image/png;base64,${png}`] });
  expect(page.imageCandidates).toEqual([{ id: "block_3", type: "image", sourceImageId: "page_1", box: [202, 350, 128, 63] }]);
  expect(ocrPageTranscript(page).markdown).toBe("## 一、单选题（每小题3分，共24分）\n\n2. 将两块长方体钢板左右对齐放置，则它的主视图是（    ）\n\n[[figure_1]]\n\n$$x^2=4$$");
});

it("says so when the address is the model service behind it rather than the parsing service", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ detail: "Not Found" }, { status: 404 })));
  const error = await pageRecognizer({ provider: "glm-ocr-local", baseUrl: "http://127.0.0.1:8080" }).recognize(png, "page.png", signal).catch(caught => caught);
  expect({ message: error.message, account: error.account }).toEqual({ message: "这个地址没有找到 GLM-OCR 解析服务，请检查服务地址。", account: true });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "Parse error: model not loaded" }, { status: 500 })));
  const failed = await pageRecognizer({ provider: "glm-ocr-local", baseUrl: "http://127.0.0.1:5002" }).recognize(png, "page.png", signal).catch(caught => caught);
  expect({ message: failed.message, account: failed.account }).toEqual({ message: "GLM-OCR 未能识别这一页：Parse error: model not loaded。", account: false });
});
