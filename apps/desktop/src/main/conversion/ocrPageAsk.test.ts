import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ nativeImage: { createFromBitmap: () => ({ resize: () => ({ toDataURL: () => "data:image/png;base64,eA==" }), toDataURL: () => "data:image/png;base64,eA==" }) } }));
const { checkOcrPage } = await import("./ocrPageCheck");
const { ANSWER_TIMES } = await import("./briefAnswer");

const size = { width: 1000, height: 1000 };
/** A page with one picture on it, about which one question is asked. */
async function check(ask: (time: number | undefined) => Promise<string>, signal = new AbortController().signal) {
  const times: (number | undefined)[] = [];
  const recognition = { unitId: "page_1", provider: "test", status: "unverified-reference" as const, coordinateSystem: "whole-page-0..1000-[x,y,width,height]" as const,
    layouts: [{ id: "p", type: "image", box: [100, 100, 300, 200] as [number, number, number, number] }], tables: [], imageCandidates: [] };
  const result = await checkOcrPage(recognition, { id: "page_1", dataUrl: "data:image/png;base64,eA==", widthPt: 600, heightPt: 800 }, { pixels: Buffer.alloc(size.width * size.height * 4, 255), size, shapes: [], type: 20 }, {
    credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal,
    ask: (async (credentials: { answerTimeoutMs?: number }) => { times.push(credentials.answerTimeoutMs); return ask(credentials.answerTimeoutMs); }) as never
  });
  return { times, doubts: result.doubts.map(doubt => doubt.issue) };
}

it("asks again, with more time, where an answer did not come in its time", async () => {
  let asked = 0;
  expect(await check(async () => { if (++asked === 1) throw new Error("Request was aborted."); return "{\"labels\":[]}"; })).toEqual({ times: ANSWER_TIMES.slice(0, 2), doubts: [] });
});

it("leaves a place to the teacher, and the page as it is, where no answer ever comes", async () => {
  expect(await check(async () => { throw new Error("Request timed out."); })).toEqual({ times: ANSWER_TIMES, doubts: ["题图没有核对，请检查有没有裁进题目文字"] });
});

it("does not ask again when the conversion is stopped or the service turns the question away", async () => {
  const stop = new AbortController();
  await expect(check(async () => { stop.abort(new Error("已停止转换")); throw new Error("Request was aborted."); }, stop.signal)).rejects.toThrow("已停止转换");
  let asked = 0;
  await expect(check(async () => { asked++; throw new Error("401 Incorrect API key provided"); })).rejects.toThrow("401");
  expect(asked).toBe(1);
});

it("leaves out only a speck on one word that it is nothing, and keeps anything longer", async () => {
  const draw = async (width: number, again: string) => {
    const pixels = Buffer.alloc(size.width * size.height * 4, 255);
    for (let row = 500; row < 514; row++) for (let column = 300; column < 300 + width; column++) if (row >= 510 || (column - 300) % 60 < 4) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
    const { pageInkShapes } = await import("./pageInk");
    const result = await checkOcrPage({ unitId: "page_1", provider: "test", status: "unverified-reference", coordinateSystem: "whole-page-0..1000-[x,y,width,height]",
      layouts: [{ id: "w", type: "text", box: [100, 800, 300, 24], text: "已经识别的一行文字" }], tables: [], imageCandidates: [] },
      { id: "page_1", dataUrl: "data:image/png;base64,eA==", widthPt: 600, heightPt: 800 }, { pixels, size, shapes: pageInkShapes(pixels, size), type: 20 }, {
        credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal,
        ask: (async (_credentials: unknown, _input: unknown, _images: unknown, _signal: unknown, _prompt: unknown, _observe: unknown, stage: string) => stage === "ocr-unread" ? "{\"kind\":\"none\"}" : `{"kind":"${again}"}`) as never
      });
    return [result.recognition.layouts.filter(layout => layout.type === "image").length, result.doubts.map(doubt => doubt.issue).filter(issue => issue.includes("已保留为图")).length];
  };
  expect(await draw(300, "drawing")).toEqual([1, 0]);
  expect(await draw(300, "text")).toEqual([1, 1]);
  expect(await draw(24, "drawing")).toEqual([0, 0]);
});

it("has the OCR look at what only the model read, and tells the teacher where the two part", async () => {
  const read = async (model: string, look: string | undefined) => {
    const asked: string[] = [], pixels = Buffer.alloc(size.width * size.height * 4, 255);
    // Five characters on a line of their own, which the page's reading does not have.
    for (let at = 0; at < 5; at++) for (let row = 500; row < 520; row++) for (let column = 300 + at * 24; column < 320 + at * 24; column++) pixels.fill(0, (row * size.width + column) * 4, (row * size.width + column) * 4 + 3);
    const { pageInkShapes } = await import("./pageInk");
    const page = { unitId: "page_1", provider: "test", status: "unverified-reference" as const, coordinateSystem: "whole-page-0..1000-[x,y,width,height]" as const, tables: [], imageCandidates: [],
      layouts: [{ id: "w", type: "text", box: [100, 800, 300, 24] as [number, number, number, number], text: "已经识别的一行文字" }] };
    const result = await checkOcrPage(page, { id: "page_1", dataUrl: "data:image/png;base64,eA==", widthPt: 600, heightPt: 800 }, { pixels, size, shapes: pageInkShapes(pixels, size), type: 20 }, {
      credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, second: page, readPart: async () => look,
      ask: (async (...args: unknown[]) => { asked.push(String(args[6])); return JSON.stringify(args[6] === "ocr-unread" ? { kind: "text", text: model } : { text: model }); }) as never
    });
    return { text: result.recognition.layouts.find(layout => layout.id.startsWith("unread_"))?.text, told: result.doubts.length, again: asked.filter(stage => stage === "ocr-third").length };
  };
  // The model's own second look would bear it out: it is not asked for one.
  expect(await read("共有 12 个", "共有 17 个")).toEqual({ text: "共有 12 个", told: 1, again: 0 });
  expect(await read("共有 12 个", "共有12个")).toEqual({ text: "共有 12 个", told: 0, again: 0 });
  expect(await read("共有 12 个", undefined)).toEqual({ text: "共有 12 个", told: 0, again: 0 });
});

it("takes what the model reads into a page's only OCR reading where an enlarged look by the OCR has it too, and not otherwise", async () => {
  const read = async (first: string, model: string, look: string | undefined) => {
    const asked: string[] = [];
    const recognition = { unitId: "page_1", provider: "test", status: "unverified-reference" as const, coordinateSystem: "whole-page-0..1000-[x,y,width,height]" as const,
      layouts: [{ id: "t", type: "text", text: first, box: [100, 100, 600, 60] as [number, number, number, number] }], tables: [], imageCandidates: [] };
    const result = await checkOcrPage(recognition, { id: "page_1", dataUrl: "data:image/png;base64,eA==", widthPt: 600, heightPt: 800 }, { pixels: Buffer.alloc(size.width * size.height * 4, 255), size, shapes: [], type: 30 }, {
      credentials: { model: "test", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal, readPart: async () => look,
      ask: (async (...args: unknown[]) => { asked.push(String(args[6])); return JSON.stringify({ text: model }); }) as never
    });
    return { text: result.recognition.layouts[0].text, doubts: result.doubts.length, third: asked.filter(stage => stage === "ocr-third").length };
  };
  const first = "某数先加上 5 再乘以 4 ① ② 得到 30";
  // Numbers with a line under them, written once more: the model's second look would say so again.
  expect(await read(first, `${first}\n<u>①</u>\n<u>②</u>`, first)).toEqual({ text: first, doubts: 0, third: 1 });
  expect(await read("图中各有几个三角形？", "图中各有多少个三角形？", "图中各有几个三角形？")).toEqual({ text: "图中各有几个三角形？", doubts: 0, third: 1 });
  expect((await read("他每天走千米，共走三天", "他每天走二十千米，共走三天", "他每天走二十千米，共走三天")).text).toBe("他每天走二十千米，共走三天");
  // Without a look, the model is asked again, and nothing is put in for it alone.
  expect(await read(first, `${first}\n<u>①</u>\n<u>②</u>`, undefined)).toMatchObject({ text: first, doubts: 1, third: 2 });
});
