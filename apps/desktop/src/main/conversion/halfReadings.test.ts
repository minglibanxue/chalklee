import { describe, expect, it, vi } from "vitest";
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => ({ getSize: () => ({ width: 100, height: 200 }), crop: (rect: object) => ({ toDataURL: () => `data:image/png;base64,${Buffer.from(JSON.stringify(rect)).toString("base64")}` }) }) } }));
vi.mock("./model", () => ({ runImportAgent: vi.fn() }));
import { runImportAgent } from "./model";
import { halfDisagreements, halfDoubts, readPageHalves } from "./halfReadings";

const page = "历史时期，提出了自己的文化纲领、目标和政策，引领文化建设不断取得新成就。研究发现，某些植物的叶子在春天刚萌发时，也会呈现红色。";

describe("where a page's reading and its halves' differ", () => {
  it("finds a few characters left out, added or read otherwise inside words both have", () => {
    const whole = page.replace("目标和政策", "目标、政策").replace("某些植物", "某些值物");
    expect(halfDisagreements(whole, [page.slice(0, 40), page.slice(30)])).toEqual([
      { whole: "文化纲领目标政策引领文化", half: "文化纲领目标和政策引领文化" }, { whole: "研究发现某些值物的叶子在春", half: "研究发现某些植物的叶子在春" }]);
  });

  it("leaves what only one of them has at its edge, longer differences, and punctuation", () => {
    expect(halfDisagreements(page, [page.slice(12, 50)])).toEqual([]);
    expect(halfDisagreements(page, [page.replace("引领文化建设不断取得新成就", "推动社会发展")])).toEqual([]);
    expect(halfDisagreements(page, [page.replace(/[，。、]/g, " ")])).toEqual([]);
  });

  it("says each place once though both halves have it", () => {
    const whole = page.replace("目标和政策", "目标政策");
    expect(halfDisagreements(whole, [page, page])).toHaveLength(1);
  });
});

describe("notes for the teacher", () => {
  const blocks = [{ type: "paragraph", attrs: { id: "a" }, content: [{ type: "text", text: "1. 提出了自己的文化纲领、目标、政策，引领文化建设。" }] }] as any;

  it("point to the block that has the page's reading, and say what else it may be", () => {
    expect(halfDoubts(blocks, [{ whole: "文化纲领目标政策引领文化", half: "文化纲领目标和政策引领文化" }]))
      .toEqual([{ ref: "a", issue: "文化纲领目标政策引领文化", note: "“文化纲领目标政策引领文化”也可能是“文化纲领目标和政策引领文化”，请对照原稿核对" }]);
    expect(halfDoubts(blocks, [{ whole: "没有这样的话", half: "没有那样的话" }])).toEqual([]);
  });

  it("become one for the page where the readings differ in many places", () => {
    const many = Array.from({ length: 7 }, (_, at) => ({ whole: "文化纲领目标政策引领文化", half: `文化纲领目标${at}政策引领文化` }));
    expect(halfDoubts(blocks, many)).toEqual([{ ref: "a", issue: "两次识别有 7 处不同", note: "这一页两次识别有多处不同，请对照原稿逐句核对" }]);
  });
});

it("reads the top and the bottom of a page, and nothing comes of a half that is not read", async () => {
  vi.mocked(runImportAgent).mockResolvedValueOnce("上半页").mockResolvedValueOnce("下半页");
  const image = { id: "page_1", dataUrl: "data:image/png;base64,cGFnZQ==", widthPt: 600, heightPt: 800 };
  expect(await readPageHalves({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, image, new AbortController().signal)).toEqual(["上半页", "下半页"]);
  const asked = vi.mocked(runImportAgent).mock.calls.map(call => JSON.parse(Buffer.from(call[2][0].dataUrl.split(",")[1], "base64").toString()));
  expect(asked).toEqual([{ x: 0, y: 0, width: 100, height: 108 }, { x: 0, y: 92, width: 100, height: 108 }]);
  vi.mocked(runImportAgent).mockResolvedValueOnce("上半页").mockRejectedValueOnce(new Error("timeout"));
  expect(await readPageHalves({ model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, image, new AbortController().signal)).toBeUndefined();
});
