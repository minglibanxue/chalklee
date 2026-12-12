import { afterEach, expect, it, vi } from "vitest";
import { OcrError } from "./ocrReference";
import { ocrPageTranscript } from "./ocrTranscript";
import { pageRecognizer } from "./pageOcr";

const png = Buffer.from("mocked page data").toString("base64");
const signal = new AbortController().signal;
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A `/layout-parsing` answer as PaddleOCR-VL's serving gives it, for one 1000×2000 page. */
const answer = (blocks: { block_label: string; block_bbox: number[]; block_content: string }[]) => Response.json({
  logId: "log-1", errorCode: 0, errorMsg: "Success",
  result: { layoutParsingResults: [{ prunedResult: { width: 1000, height: 2000, parsing_res_list: blocks }, markdown: { text: "", images: {} } }], dataInfo: { width: 1000, height: 2000, type: "image" } }
});

it("parses a page through /layout-parsing, keeping the page as sent and its blocks where they are printed", async () => {
  const request = vi.fn().mockResolvedValueOnce(answer([
    { block_label: "paragraph_title", block_bbox: [100, 100, 500, 140], block_content: "一、单选题(每小题3分，共24分)" },
    { block_label: "text", block_bbox: [100, 200, 900, 260], block_content: "2. 将两块长方体钢板左右对齐放置，则它的主视图是（）" },
    { block_label: "image", block_bbox: [100, 300, 300, 500], block_content: "" },
    { block_label: "text", block_bbox: [100, 520, 900, 560], block_content: "A.  $ -22^{\\circ}C $ B.  $ -20^{\\circ}C $" },
    { block_label: "footer", block_bbox: [300, 1900, 700, 1930], block_content: "初三第三次模拟考试数学试卷" },
    { block_label: "number", block_bbox: [720, 1900, 800, 1930], block_content: "第1页 共6页" },
    { block_label: "footer_image", block_bbox: [900, 1950, 960, 1990], block_content: "" }
  ]));
  vi.stubGlobal("fetch", request);
  const page = await pageRecognizer({ provider: "paddleocr-vl-local", baseUrl: "http://192.168.1.16:8000" }).recognize(png, "page.png", signal);
  expect(String(request.mock.calls[0][0])).toBe("http://192.168.1.16:8000/layout-parsing");
  // No turning or flattening, which would move the page under the boxes, and no previews.
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    file: png, fileType: 1, useDocOrientationClassify: false, useDocUnwarping: false, useChartRecognition: false,
    visualize: false, prettifyMarkdown: false, returnMarkdownImages: false
  });
  expect(page.imageCandidates).toEqual([{ id: "block_3", type: "image", sourceImageId: "page_1", box: [100, 150, 200, 100] }]);
  // The footer, page number and the logo beside them repeat on every page and stay out.
  const transcript = ocrPageTranscript(page);
  expect(transcript.markdown).toBe("## 一、单选题(每小题3分，共24分)\n\n2. 将两块长方体钢板左右对齐放置，则它的主视图是（）\n\n[[figure_1]]\n\nA.  $ -22^{\\circ}C $ B.  $ -20^{\\circ}C $");
  expect(transcript.figures).toMatchObject([{ id: "figure_1", crop: [100, 150, 200, 100] }]);
});

it("reads a page another way when a block comes back as control characters, and drops a stray one", async () => {
  const recognize = () => pageRecognizer({ provider: "paddleocr-vl-local", baseUrl: "http://127.0.0.1:8080" }).recognize(png, "page.png", signal);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(answer([
    { block_label: "table", block_bbox: [100, 100, 900, 700], block_content: "\u0000".repeat(10) },
    { block_label: "text", block_bbox: [100, 800, 600, 840], block_content: "位置：n前面" }
  ])));
  const error = await recognize().catch(caught => caught);
  expect(error).toBeInstanceOf(OcrError);
  expect({ message: error.message, account: error.account }).toEqual({ message: "OCR 返回的这一页内容已损坏。", account: false });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(answer([{ block_label: "text", block_bbox: [100, 800, 600, 840], block_content: "位置：\u0000n前面" }])));
  expect((await recognize()).layouts.map(layout => layout.text)).toEqual(["位置：n前面"]);
});

it("puts the pictures it writes into a table's cells where they are printed, not their tags in the words", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(answer([
    { block_label: "table", block_bbox: [100, 100, 900, 700], block_content: "| 设计方案 | 如图2，将点B平移 | <img src=\"imgs/img_in_image_box_500_200_800_600.jpg\" alt=\"Image\" /> |\n| 完成任务 | 求BB'的长 | <img src=\"imgs/img_in_image_box_520_620_780_690.jpg\" alt=\"Image\" /> |" },
    { block_label: "table", block_bbox: [100, 800, 900, 900], block_content: "<table><tr><td>图</td><td><img src=\"imgs/picture.jpg\" /></td></tr></table>" }
  ])));
  const page = await pageRecognizer({ provider: "paddleocr-vl-local", baseUrl: "http://127.0.0.1:8080" }).recognize(png, "page.png", signal);
  expect(page.layouts[0].pictures).toEqual([[500, 100, 300, 200], [520, 310, 260, 35]]);
  const transcript = ocrPageTranscript(page, { figureNames: true });
  expect(transcript.markdown).not.toMatch(/img|_\d+_/);
  expect(transcript.markdown).toContain("| 设计方案 | 如图2，将点B平移 | [[figure_1]] |");
  expect(transcript.figures.map(figure => figure.crop)).toEqual([[500, 100, 300, 200], [520, 310, 260, 35]]);
  // A tag naming no corners says nothing in the words.
  expect(page.layouts[1].text).not.toContain("img");
});

it("says what went wrong, and stops asking a service every later page would fail at", async () => {
  const recognize = () => pageRecognizer({ provider: "paddleocr-vl-local", baseUrl: "http://127.0.0.1:8080" }).recognize(png, "page.png", signal).catch(error => error);
  const failure = async (response: Response | Error) => {
    vi.stubGlobal("fetch", response instanceof Error ? vi.fn().mockRejectedValueOnce(response) : vi.fn().mockResolvedValueOnce(response));
    const error = await recognize();
    expect(error).toBeInstanceOf(OcrError);
    return { message: error.message, account: error.account };
  };
  expect(await failure(new TypeError("fetch failed"))).toEqual({ message: "无法连接 PaddleOCR-VL 本地服务，请确认服务已经启动、地址正确。", account: true });
  expect(await failure(Response.json({ detail: "Not Found" }, { status: 404 }))).toEqual({ message: "这个地址没有找到 PaddleOCR-VL 服务，请检查服务地址。", account: true });
  // One page the service could not parse leaves the others to it.
  expect(await failure(Response.json({ logId: "log-2", errorCode: 500, errorMsg: "CUDA out of memory" }, { status: 500 })))
    .toEqual({ message: "PaddleOCR-VL 未能识别这一页：CUDA out of memory。", account: false });
  expect(await failure(Response.json({ logId: "log-3", errorCode: 0, errorMsg: "Success", result: { layoutParsingResults: [] } })))
    .toEqual({ message: "PaddleOCR-VL 本地服务返回的页数与原稿不一致。", account: false });
});
