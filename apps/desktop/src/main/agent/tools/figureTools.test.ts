import { describe, expect, it, vi } from "vitest";
import { chalkLeeRedrawIssues, type ChalkLeeImageRedraw } from "@chalklee/format";
import type { FigureAgentLook, FigureAgentRequest } from "../../../shared/redraw/figureAgent";
import { figureFromSource } from "../../redraw/figureRedraw";
import { CHALKLEE_TOOLS, chalkLeeTools, toolArguments } from "./catalog";
import type { ToolHost } from "./toolKit";

const saved = vi.hoisted(() => ({ requirements: "" }));
vi.mock("../../settings/ai", () => ({ redrawRequirements: async () => saved.requirements }));

const size = { width: 400, height: 300 };
const figure = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;
const first = figure("\\draw (0,0) rectangle (8,6);\n\\node at (4,3) {$D$};");
const png = (name: string) => `data:image/png;base64,${name}`;

/** A window with one picture, which keeps what it is given as the app does. */
function setup(drawn: ChalkLeeImageRedraw | null = null, used = false) {
  let drawing = drawn;
  const requests: FigureAgentRequest[] = [];
  const look = (): FigureAgentLook => ({
    imageId: "i1", status: drawing ? used ? "used" : "review" : "none", question: "如图，", assetId: "a1", size, widthPt: 150, earlier: [], original: png("ORIGINAL"),
    ...(drawing ? { drawing: { redraw: drawing, used, current: png("CURRENT"), difference: png("DIFFERENCE") } } : {})
  });
  const ui = vi.fn(async ({ action, path, request }: { action: string; path: string; request: FigureAgentRequest }) => {
    expect([action, path]).toEqual(["figures", "/work/期中.chalklee"]);
    requests.push(request);
    if (request.operation === "list") return [{ imageId: "i1", status: "none", question: "如图，" }];
    if (request.operation === "keep") drawing = request.redraw;
    if (request.operation === "style") return { changed: 2, unchanged: 1, crowded: 0, busy: 0 };
    return request.operation === "start" || request.operation === "stop" ? { total: 3, done: 0 } : look();
  });
  const host = { surface: "mcp", root: "/work", documents: { info: async (candidate: string) => ({ path: `/work/${candidate}` }) }, app: { ui } } as unknown as ToolHost;
  const call = (args: object, name = "figure_redraw") => {
    const tool = CHALKLEE_TOOLS.find(tool => tool.name === name)!;
    return tool.execute(toolArguments(tool, { path: "期中.chalklee", ...args }), host);
  };
  return { call, requests, ui, host };
}

describe("figure_redraw", () => {
  it("lists the pictures, and shows one with how to draw it", async () => {
    const { call } = setup();
    expect((await call({})).value).toEqual({ path: "期中.chalklee", figures: [{ imageId: "i1", status: "none", question: "如图，" }] });
    const { value, images } = await call({ imageId: "i1" });
    expect(value).toMatchObject({ imageId: "i1", status: "none", size, widthCm: 8, images: ["原图"], rules: expect.stringContaining("照原样"), grammar: expect.stringContaining("\\draw") });
    expect(value).not.toHaveProperty("assetId");
    expect(images).toEqual([{ type: "image", data: "ORIGINAL", mimeType: "image/png" }]);
  });

  it("draws what the AI wrote, and shows what it looks like and what is wrong with it", async () => {
    const { call, requests } = setup();
    const { value, images } = await call({ imageId: "i1", tikz: `好的：\n${first}` });
    const kept = requests.at(-1) as Extract<FigureAgentRequest, { operation: "keep" }>;
    expect(kept).toMatchObject({ operation: "keep", imageId: "i1", assetId: "a1", before: null, changed: null, redraw: { tikz: first } });
    expect(kept).not.toHaveProperty("said");
    expect(chalkLeeRedrawIssues(kept.redraw)).toEqual([]);
    expect(value).toMatchObject({ status: "review", used: false, tikz: first, problems: [], images: ["原图", "当前重画图", expect.stringContaining("红色只在原图上")] });
    expect(value).not.toHaveProperty("grammar");
    expect(images!.map(image => image.data)).toEqual(["ORIGINAL", "CURRENT", "DIFFERENCE"]);

    const crossed = figure("\\draw (0,0) rectangle (8,6);\n\\draw (0,3)--(8,3);\n\\node at (4,3) {标注};");
    expect((await call({ imageId: "i1", tikz: crossed })).value).toMatchObject({ problems: ["标注“标注”压在线或别的文字上"] });
  });

  it("tells what the teacher wants of every picture, and draws a new one with lines and text as they want", async () => {
    const { call, requests } = setup();
    expect((await call({ imageId: "i1" })).value).not.toHaveProperty("requirements");
    saved.requirements = "线条粗一点";
    try { expect((await call({ imageId: "i1" })).value).toMatchObject({ requirements: "线条粗一点", rules: expect.stringContaining("照原样") }); }
    finally { saved.requirements = ""; }
    const lineScale = async (args: object) => { await call({ imageId: "i1", tikz: first, ...args }); return (requests.at(-1) as Extract<FigureAgentRequest, { operation: "keep" }>).redraw.lineScale!; };
    const usual = await lineScale({});
    expect(await lineScale({ style: { lines: 1.5 } }) / usual).toBeCloseTo(1.5, 1);
    // A change to a drawing keeps its look, so this is not the way to ask for another.
    await expect(call({ imageId: "i1", tikz: first.replace("$D$", "$E$"), said: "把 D 改成 E", style: { lines: 1.5 } })).rejects.toThrow("不写 said");
  });

  it("says where a source is wrong, and keeps nothing of it", async () => {
    const { call, requests } = setup();
    await expect(call({ imageId: "i1", tikz: figure("\\draw (0,0)--(1,1);\n\\matrix {1};") })).rejects.toThrow(/画不出来.*第 3 行：[^\n]*\\matrix/);
    await expect(call({ imageId: "i1", tikz: "没有图" })).rejects.toThrow("tikzpicture");
    expect(requests.map(request => request.operation)).toEqual(["look", "look"]);
  });

  it("keeps the look of a drawing that is changed as the teacher asked, and tells what was changed", async () => {
    const drawn = { ...figureFromSource(first, size, 150, null).redraw, lineScale: 1.23 }, { call, requests } = setup(drawn, true);
    await call({ imageId: "i1", tikz: first.replace("$D$", "$E$"), said: "把 D 改成 E" });
    const kept = requests.at(-1) as Extract<FigureAgentRequest, { operation: "keep" }>;
    expect(kept).toMatchObject({ before: first, said: "把 D 改成 E", redraw: { lineScale: 1.23, fontSizePt: drawn.fontSizePt } });
    expect(kept.changed!.match(/fill="#(?:e5484d|0090ff)"/g)).toEqual(['fill="#e5484d"', 'fill="#0090ff"']);
    await expect(call({ imageId: "i1", tikz: first.replace("$D$", "$E$"), said: "再改" })).rejects.toThrow(/^重画图没有变化/);
    // Drawn anew it gets a look of its own.
    await call({ imageId: "i1", tikz: first });
    expect((requests.at(-1) as typeof kept).redraw.lineScale).not.toBe(1.23);
  });

  it("passes on what the teacher decided, on its own", async () => {
    const { call, requests } = setup();
    await call({ imageId: "i1", decision: "use" });
    await call({ imageId: "i1", decision: "original" });
    expect(requests).toEqual([{ operation: "decide", imageId: "i1", use: true }, { operation: "decide", imageId: "i1", use: false }]);
    for (const args of [{ tikz: first }, { decision: "use" }, { imageId: "i1", said: "改" }, { imageId: "i1", decision: "use", tikz: first }]) await expect(call(args)).rejects.toThrow();
    expect(requests).toHaveLength(2);
  });

  it("changes the lines and text of all drawings together, in the teacher's words", async () => {
    const { call, requests } = setup();
    expect((await call({ style: { lines: 1.2 }, said: "线都粗一点" })).value).toEqual({ path: "期中.chalklee", changed: 2, unchanged: 1, crowded: 0, busy: 0 });
    expect(requests).toEqual([{ operation: "style", lines: 1.2, text: 1, said: "线都粗一点" }]);
    for (const args of [{ style: { text: 1.2 } }, { style: {}, said: "改" }, { style: { lines: 1 }, said: "改" }, { style: { lines: 1.2 }, said: "改", imageId: "i1" }, { style: { lines: 5 }, said: "改" }]) {
      await expect((async () => call(args))()).rejects.toThrow();
    }
    expect(requests).toHaveLength(1);
  });

  it("works on ChalkLee documents in an open window only", async () => {
    const { call, host } = setup();
    await expect(call({ path: "原稿.pdf" })).rejects.toThrow("ChalkLee 文档");
    host.app = undefined;
    await expect(call({})).rejects.toThrow("打开 ChalkLee 窗口");
  });
});

describe("figure_redraw_start", () => {
  it("starts and stops drawing with the app's own model, which only ChalkLee AI may spend", async () => {
    const { call, requests } = setup();
    expect((await call({}, "figure_redraw_start")).value).toEqual({ path: "期中.chalklee", total: 3, done: 0 });
    await call({ imageIds: ["i1"] }, "figure_redraw_start");
    await call({ stop: true }, "figure_redraw_start");
    expect(requests).toEqual([{ operation: "start" }, { operation: "start", imageIds: ["i1"] }, { operation: "stop" }]);
    await expect(call({ stop: true, imageIds: ["i1"] }, "figure_redraw_start")).rejects.toThrow("不用传");
    expect(chalkLeeTools("mcp").map(tool => tool.name)).toContain("figure_redraw");
    expect(chalkLeeTools("mcp").map(tool => tool.name)).not.toContain("figure_redraw_start");
  });
});
