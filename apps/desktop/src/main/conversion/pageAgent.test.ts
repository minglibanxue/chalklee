import { describe, expect, it, vi } from "vitest";
import type { AgentOptions } from "@earendil-works/pi-agent-core";

const picture: any = { getSize: () => ({ width: 1000, height: 1000 }), resize: () => picture, crop: () => picture, toDataURL: () => "data:image/png;base64,aW1hZ2U=", toBitmap: () => Buffer.alloc(4000000, 255) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: () => picture } }));
vi.mock("./model", async original => ({ ...await original<typeof import("./model")>(), importReviewModel: () => ({}), importReviewStream: async (credentials: { reasoningEffort?: string }) => () => credentials.reasoningEffort, importCallReporter: () => () => {} }));
/** The left edges of crops cut by what is drawn on them, in pixels. */
const cutAt = vi.hoisted(() => new Set<number>());
vi.mock("./crop", async original => ({ ...await original<typeof import("./crop")>(), cutCropEdges: (_pixels: unknown, _size: unknown, rect: { x: number }) => cutAt.has(rect.x) ? ["left"] : [] }));
// The model's turns are played by each test, calling the page's tools as a model would.
let exercise: (options: AgentOptions) => Promise<void>;
vi.mock("@earendil-works/pi-agent-core", () => ({ Agent: class {
  state = { messages: [] }; constructor(private options: AgentOptions) {}
  subscribe() {} abort() {}
  async prompt() { await exercise(this.options); }
} }));
const { pageAgentDocumentBlocks, pageBlockIssues, pageBlocksFromText, runPageAgent, UNCHECKED_PAGE_REASON } = await import("./pageAgent");

import type { PageBlock, PageFigure } from "./pageAgent";
import { compileAutonomousDraft, newAutonomousDraft } from "./autonomous/state";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { PreparedImport } from "../../shared/conversion/types";

const ids = () => { let next = 0; return () => `n${++next}`; };
const figure = (id: string, widthPt = 120, heightPt = 60): PageFigure => ({ id, box: [100, 100, 200, 100], erase: [], widthPt, heightPt });

describe("a page laid out by looking at it", () => {
  it("retains an unnumbered condition between questions across pages", () => {
    const material = { type: "questionMaterial" as const, body: ["再取一根木条。"] };
    const first = [{ group: { number: "12", material: ["制作风筝"], questions: [{ number: "(1)", stem: ["求长度"] }, material] } }];
    const second = [{ continued: { stem: ["长为两米。"], questions: [{ number: "(2)", stem: ["求面积"] }] } }];
    for (const page of [first, second]) expect(pageBlockIssues(page, new Set())).toEqual([]);
    const [result] = pageAgentDocumentBlocks([first, second].map((blocks, i) => ({ unitId: String(i), blocks, figures: [] })));
    const items = (result.node as any).content[1].content;
    expect(items.map((item: any) => item.type)).toEqual(["question", "questionMaterial", "question"]);
    expect(items[1].content.map((line: any) => line.content[0].text)).toEqual(["再取一根木条。", "长为两米。"]);
  });

  it("names each mistake in the page's blocks where it is", () => {
    const known = new Set(["fig_1"]);
    expect(pageBlockIssues([{ question: { number: "1", stem: ["{fig_1} [□]+[□]=[□]"] } }], known)).toEqual([]);
    expect(pageBlockIssues([{ question: { number: "1", stem: ["{fig_2}"] } }], known)).toEqual(["blocks[0].question.stem[0] 引用的 fig_2 还没有裁出"]);
    expect(pageBlockIssues([{ heading: "一、算一算。", level: 2 }, { continued: { stem: ["接着"] } }], known)).toEqual(["blocks[1] continued 只能放在最前面"]);
    expect(pageBlockIssues([{ question: { stem: [{ table: [["a"], "b"] }] } }], known)[0]).toContain("table 要是行的数组");
    expect(pageBlockIssues([], known)).toEqual(["blocks 不能为空"]);
    expect(pageBlockIssues([{ type: "paragraph", text: "说明" }], known)[0]).toContain('收到的是 {"type":"paragraph","text":"说明"}');
  });

  it("reads blocks a service passed on as one text, and says where text that does not read as blocks breaks", () => {
    const known = new Set(["fig_1"]);
    const blocks = [{ heading: "一、填一填。", level: 2 }, { question: { number: "1", stem: ["{fig_1} 可以换（　　）个。"] } }];
    expect(pageBlocksFromText([`\n${JSON.stringify(blocks)}\n`])).toEqual(blocks);
    // A question's closing brace left out, as a model writing a long page does now and then.
    const broken = `\n[{"heading": "一、填一填。", "level": 2}, {"question": {"number": "1", "stem": ["{fig_1} 可以换（　　）个。"]}]\n`;
    expect(pageBlocksFromText([broken])).toEqual([broken]);
    const issues = pageBlockIssues(pageBlocksFromText([broken]), known);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatch(/^blocks\[0\] 是一整段 JSON 文字.*第 \d+ 个字符附近读不下去：….*个。"\]\}【这里】\]/);
    expect(pageBlockIssues(["{fig_1}", "[□]+[□]=[□]", { question: { stem: ['他说："好。"'] } }], known)).toEqual([]);
  });

  it("takes a page as blank only when nothing was cropped from it or written for it", async () => {
    const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 420, heightPt: 595 }] };
    const run = () => runPageAgent({ unit, credentials: { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal });
    const call = (options: AgentOptions, name: string, args: unknown) => options.initialState!.tools!.find(tool => tool.name === name)!.execute("call", args as any) as Promise<any>;
    let refused: any;
    exercise = async options => {
      await call(options, "write_page", { blocks: ['\n[{"question": {"number": "1", "stem": ["数一数。"]}]\n'] });
      refused = await call(options, "finish", { note: "收到的都是乱码片段，没有可识别的页面内容。" });
    };
    expect(await run()).toMatchObject({ finished: false, blocks: [] });
    expect(refused.isError).toBe(true);
    exercise = async options => { await call(options, "finish", { note: "空白页，没有题目。" }); };
    expect(await run()).toMatchObject({ finished: true, blocks: [] });
  });

  it("lays out a page whose figures are cropped beforehand, and keeps those it shows or crops itself", async () => {
    const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 420, heightPt: 595 }] };
    const call = (options: AgentOptions, name: string, args: unknown) => options.initialState!.tools!.find(tool => tool.name === name)!.execute("call", args as any) as Promise<any>;
    const previewed: string[][] = [], signal = new AbortController().signal;
    const run = (prepared = { figures: [figure("fig_1"), figure("fig_2"), figure("fig_3")], text: "1. 数一数。{fig_1}", marked: "data:image/png;base64,bWFya2Vk" }) => runPageAgent({ unit, prepared,
      credentials: { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal,
      preview: async (_blocks, figures) => { previewed.push(figures.map(item => item.id)); return []; } });
    let reply: any;
    exercise = async options => {
      reply = await call(options, "write_page", { blocks: [{ question: { number: "1", stem: ["数一数。{fig_1}", "{img_9}"] } }] });
      expect(reply).toMatchObject({ isError: true });
      reply = await call(options, "write_page", { blocks: [{ question: { number: "1", stem: ["数一数。{fig_1}"] } }] });
      await call(options, "finish", {});
    };
    expect(await run()).toMatchObject({ finished: true, figures: [{ id: "fig_1", box: [100, 100, 200, 100] }] });
    // Those not used are ornaments, and are not asked about.
    expect(reply.content[0].text).not.toContain("没有用到");
    expect(previewed).toEqual([["fig_1"]]);

    // One cropped again takes the place of the one before it; one the model cropped and did not use is asked about.
    exercise = async options => {
      await call(options, "crop_figure", { id: "fig_2", box: [300, 300, 500, 600] });
      await call(options, "crop_figure", { id: "fig_101", box: [600, 600, 700, 700] });
      reply = await call(options, "write_page", { blocks: [{ question: { number: "1", stem: ["{fig_2}"] } }] });
      await call(options, "finish", {});
    };
    expect((await run()).figures.map(item => [item.id, item.box])).toEqual([["fig_2", [300, 300, 200, 300]], ["fig_101", [600, 600, 100, 100]]]);
    expect(reply.content[0].text).toContain("这些裁片没有用到：fig_101。");

    // The same place again is the same figure, whatever it is called: two more tries after the first, then one that is there is used.
    const replies: any[] = [];
    exercise = async options => {
      for (const [id, left] of [["fig_2", 300], ["fig_101", 304], ["fig_102", 308], ["fig_103", 312], ["fig_104", 600]] as const) replies.push(await call(options, "crop_figure", { id, box: [left, 300, left + 200, 600] }));
      await call(options, "write_page", { blocks: [{ question: { number: "1", stem: ["{fig_102}"] } }] });
      await call(options, "finish", {});
    };
    const limited = await run();
    expect(replies.map(item => Boolean(item.isError))).toEqual([false, false, false, true, false]);
    expect(replies[3].content[0].text).toContain("fig_102");
    expect(limited.doubts).toEqual([{ number: "1", reason: "这张图重裁了几次仍可能没裁好，请核对" }]);
    // One that is not used is not asked about.
    exercise = async options => {
      for (const left of [300, 304, 308, 312]) await call(options, "crop_figure", { id: "fig_2", box: [left, 300, left + 200, 600] });
      await call(options, "write_page", { blocks: [{ heading: "一、算一算。", level: 2 }] });
      await call(options, "finish", {});
    };
    expect((await run()).doubts).toBeUndefined();

    // What each round did, for finding out why a page took so many.
    exercise = async options => {
      const endRound = () => options.finishTurn!({} as any, signal);
      await call(options, "crop_figure", { id: "fig_2", box: [300, 300, 500, 600] });
      await call(options, "write_page", { blocks: [] });
      await endRound();
      await call(options, "write_page", { blocks: [{ heading: "一、算一算。", level: 2 }] });
      await endRound();
      await call(options, "finish", {});
      await endRound();
    };
    expect((await run()).rounds).toEqual(["crop_figure fig_2, write_page!", "write_page", "finish"]);

    // Frames of one figure are put together by their numbers, without a box to be worked out.
    const merged: any[] = [];
    exercise = async options => {
      await call(options, "crop_figure", { id: "fig_102", box: [300, 300, 500, 600] });
      await call(options, "crop_figure", { id: "fig_103", box: [520, 280, 700, 580] });
      for (const args of [{ id: "fig_102", merge: ["fig_102", "fig_103"] }, { id: "fig_102", merge: ["fig_102", "fig_900"] }, { id: "fig_102" }, { id: "fig_102", erase: [[300, 280, 700, 300]] }]) merged.push(await call(options, "crop_figure", args));
      await call(options, "write_page", { blocks: [{ question: { number: "1", stem: ["{fig_102}"] } }] });
      await call(options, "finish", {});
    };
    expect((await run()).figures.find(item => item.id === "fig_102")).toMatchObject({ box: [300, 280, 400, 320], erase: [[300, 280, 400, 20]] });
    expect(merged.map(reply => reply.isError ? reply.content[0].text : "")).toEqual(["", expect.stringContaining("没有 fig_900"), expect.stringContaining("merge"), ""]);

    // The page is not written again for a figure cropped again: it shows the new one. Written the same all the same, it is taken.
    const shownPage = { blocks: [{ question: { number: "1", stem: ["{fig_2}"] } }] }, said: string[] = [];
    exercise = async options => {
      const endRound = () => options.finishTurn!({} as any, signal), say = async (name: string, args: unknown) => { const reply = await call(options, name, args); said.push(`${reply.isError ? "!" : ""}${reply.content.map((part: any) => part.text ?? "").join("")}`); };
      await say("crop_figure", { id: "fig_2", box: [300, 300, 500, 600] });
      await say("write_page", shownPage);
      await endRound();
      await say("write_page", shownPage);
      await say("crop_figure", { id: "fig_2", box: [304, 300, 520, 600] });
      await say("write_page", shownPage);
      await say("finish", {});
    };
    await run();
    expect(said.map(text => [text.startsWith("!"), text.includes("内容不用重写")])).toEqual([[false, false], [false, false], [true, false], [false, true], [false, false], [false, false]]);

    // Ornaments cropped beforehand do not make a page with nothing else on it more than blank.
    exercise = async options => { await call(options, "finish", { note: "整页没有题目。" }); };
    expect(await run()).toMatchObject({ finished: true, blocks: [], figures: [] });
  });

  it("shows the whole crop of a figure where the last one is cut and an earlier one of the same place is not", async () => {
    const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 420, heightPt: 595 }] };
    const call = (options: AgentOptions, name: string, args: unknown) => options.initialState!.tools!.find(tool => tool.name === name)!.execute("call", args as any) as Promise<any>;
    const run = async (crops: { id: string; box: number[]; erase?: number[][] }[], shown = "fig_1") => {
      exercise = async options => {
        for (const crop of crops) await call(options, "crop_figure", crop);
        await call(options, "write_page", { blocks: [{ question: { number: "1", stem: [`{${shown}}`] } }] });
        await call(options, "finish", {});
      };
      const result = await runPageAgent({ unit, prepared: { figures: [{ ...figure("fig_1"), box: [100, 100, 300, 300] }], text: "", marked: "data:image/png;base64,bWFya2Vk" },
        credentials: { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only" }, signal: new AbortController().signal });
      return result.figures.find(item => item.id === shown)!.box;
    };
    const anew = { id: "fig_1", box: [120, 100, 400, 400] };
    try {
      cutAt.add(120);
      expect(await run([anew])).toEqual([100, 100, 300, 300]);
      // Under another name too, and from its own crop.
      expect(await run([{ ...anew, id: "fig_101" }], "fig_101")).toEqual([100, 100, 300, 300]);
      expect(await run([{ id: "fig_101", box: [600, 600, 900, 900] }, { id: "fig_101", box: [620, 600, 900, 900] }], "fig_101")).toEqual([620, 600, 280, 300]);
      cutAt.add(620);
      expect(await run([{ id: "fig_101", box: [600, 600, 900, 900] }, { id: "fig_101", box: [620, 600, 900, 900] }], "fig_101")).toEqual([600, 600, 300, 300]);
      // Not another place, not where part of it was made white, and not for one that is cut as well.
      expect(await run([{ id: "fig_1", box: [120, 100, 200, 200] }])).toEqual([120, 100, 80, 100]);
      expect(await run([{ ...anew, erase: [[120, 100, 140, 120]] }])).toEqual([120, 100, 280, 300]);
      cutAt.add(100);
      expect(await run([anew])).toEqual([120, 100, 280, 300]);
      // One that is whole stays, though another is as well.
      cutAt.clear();
      expect(await run([anew])).toEqual([120, 100, 280, 300]);
    } finally { cutAt.clear(); }
  });

  describe("the rounds after a page is first written", () => {
    const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [{ id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 420, heightPt: 595 }] };
    const signal = new AbortController().signal, page = { blocks: [{ heading: "一、算一算。", level: 2 }] };
    const call = (options: AgentOptions, name: string, args: unknown) => options.initialState!.tools!.find(tool => tool.name === name)!.execute("call", args as any) as Promise<any>;
    const run = (reasoningEffort?: "high", more: object = {}) => runPageAgent({ unit, credentials: { model: "vision", baseUrl: "https://example.invalid", apiKey: "test-only", ...(reasoningEffort ? { reasoningEffort } : {}), ...more }, signal });
    const effort = (options: AgentOptions) => (options.streamFn as unknown as () => unknown)();

    it("take less thinking than those before it, unless the person chose how much", async () => {
      const seen: unknown[] = [];
      exercise = async options => {
        seen.push(effort(options));
        await call(options, "write_page", { blocks: [] });
        seen.push(effort(options));
        await call(options, "write_page", page);
        seen.push(effort(options));
      };
      await run();
      expect(seen).toEqual(["medium", "medium", "low"]);
      seen.length = 0;
      await run("high");
      expect(seen).toEqual(["high", "high", "high"]);
      // Asked for a moderate level they have not, these think at their high one.
      for (const more of [{ provider: "deepseek" }, { thinking: { reasoning: true, levelMap: { medium: null } } }]) {
        seen.length = 0;
        await run(undefined, more);
        expect(seen).toEqual(["low", "low", "low"]);
      }
    });

    it("end after a while, with at least two looks at it, and the page is pointed out", async () => {
      const now = vi.spyOn(Date, "now");
      try {
        let time = 1_000_000;
        now.mockImplementation(() => time);
        const ended: boolean[] = [], asked: string[] = [];
        const endRound = async (options: AgentOptions, seconds: number) => {
          time += seconds * 1000;
          ended.push(Boolean(await options.finishTurn!({} as any, signal)));
          const next = await options.prepareNextTurnWithContext!({ context: { messages: [] } } as any, signal);
          asked.push(next?.context ? String((next.context.messages.at(-1) as any).content) : "");
        };
        exercise = async options => {
          await endRound(options, 110);
          await call(options, "write_page", page);
          for (const seconds of [50, 10, 10]) await endRound(options, seconds);
        };
        const result = await run();
        // Not written for long, it is asked to be; written, to be finished; and ended at the second look.
        expect(asked[0]).toContain("write_page");
        expect(asked[1]).toContain("finish");
        expect(ended).toEqual([false, false, false, true]);
        expect(result).toMatchObject({ finished: true, doubts: [{ reason: UNCHECKED_PAGE_REASON }] });
        // What was changed last is looked at once more, but not for ever.
        for (const [seconds, last] of [[20, true], [70, false]] as const) {
          ended.length = 0;
          exercise = async options => {
            await endRound(options, 110);
            await call(options, "write_page", page);
            for (const _ of [1, 2]) await endRound(options, 15);
            await call(options, "write_page", page);
            for (const _ of [1, 2]) await endRound(options, seconds);
          };
          await run();
          expect(ended).toEqual([false, false, false, !last, true]);
        }
        // Soon written, it has all its rounds.
        ended.length = 0; asked.length = 0;
        exercise = async options => { await call(options, "write_page", page); for (const seconds of [20, 20, 20]) await endRound(options, seconds); await call(options, "finish", {}); };
        expect((await run()).doubts).toBeUndefined();
        expect([ended, asked]).toEqual([[false, false, false], ["", "", ""]]);
      } finally { now.mockRestore(); }
    });
  });

  it("keeps a line outside any question as it is printed", () => {
    const blocks: PageBlock[] = [{ heading: "第3关 练思维", level: 2 }, "（每组算式每个数只能用一次）", { question: { number: "1", stem: ["数一数。"] } }];
    expect(pageBlockIssues(blocks, new Set())).toEqual([]);
    expect(pageAgentDocumentBlocks([{ unitId: "page_1", blocks, figures: [] }], ids()).map(entry => entry.node.type)).toEqual(["heading", "paragraph", "question"]);
  });

  it("writes boxes, circles, pictures in a line, formulas and tables as the document's own content", () => {
    const blocks: PageBlock[] = [
      { heading: "二、看图填一填。", level: 2 },
      { question: { number: "1", kind: "fill-blank", stem: [{ table: [["{fig_1}", "[□]+[□]=[□]\n7+2 [○] 9−1"]], border: false }] } },
      { question: { number: "2", stem: ["再画（　　）个{fig_2}就同样多。", "{fig_1}", "$\\frac{1}{2}$ 米"] } }
    ];
    const [heading, first, second] = pageAgentDocumentBlocks([{ unitId: "page_1_left", blocks, figures: [figure("fig_1"), figure("fig_2", 40, 80)] }], ids()).map(entry => entry.node as any);
    expect(heading).toMatchObject({ type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "二、看图填一填。" }] });
    const table = first.content[0].content[0];
    expect(table).toMatchObject({ type: "table", attrs: { borderless: true } });
    const [pictureCell, sumsCell] = table.content[0].content;
    expect(pictureCell.content[0]).toMatchObject({ type: "image", attrs: { assetId: "page_1_left_fig_1", widthPt: 120, heightPt: 60 } });
    expect(sumsCell.content.map((paragraph: any) => paragraph.content.map((node: any) => node.type === "blank" ? node.attrs.shape : node.text))).toEqual([["box", "+", "box", "=", "box"], ["7+2 ", "circle", " 9−1"]]);
    const [line, alone, formula] = second.content[0].content;
    // A picture in a line keeps to the height of the line.
    expect(line.content[1]).toMatchObject({ type: "imageInline", attrs: { assetId: "page_1_left_fig_2", heightPt: 36, widthPt: 18 } });
    expect(alone).toMatchObject({ type: "image", attrs: { assetId: "page_1_left_fig_1" } });
    expect(formula.content[0]).toEqual({ type: "mathInline", attrs: { latex: "\\frac{1}{2}" } });
  });

  it("joins a page's top to the last question of the page before it", () => {
    const pages = [
      { unitId: "page_1_left", figures: [], blocks: [{ group: { number: "2", material: ["说一说。"], questions: [{ number: "(1)", stem: ["第一问"] }] } }] as PageBlock[] },
      { unitId: "page_1_right", figures: [], blocks: [{ continued: { stem: ["第一问的后半句"], questions: [{ number: "(2)", stem: ["第二问"] }] } }, { question: { number: "3", stem: ["新题"] } }] as PageBlock[] },
      { unitId: "page_2_left", figures: [], blocks: [{ question: { number: "4", stem: ["只有题干"] } }] as PageBlock[] },
      { unitId: "page_2_right", figures: [], blocks: [{ continued: { questions: [{ number: "(1)", stem: ["小题"] }] } }] as PageBlock[] }
    ];
    const entries = pageAgentDocumentBlocks(pages, ids());
    expect(entries.map(entry => [(entry.node as any).attrs.number.label, entry.unitIds])).toEqual([["2", ["page_1_left", "page_1_right"]], ["3", ["page_1_right"]], ["4", ["page_2_left", "page_2_right"]]]);
    const [group, , fourth] = entries.map(entry => entry.node as any);
    const subs = group.content[1].content;
    expect(subs.map((child: any) => child.attrs.number.label)).toEqual(["(1)", "(2)"]);
    expect(subs[0].content[0].content.map((paragraph: any) => paragraph.content[0].text)).toEqual(["第一问", "第一问的后半句"]);
    // A question that turns out to have subquestions on the next page becomes a group with its stem as material.
    expect(fourth).toMatchObject({ type: "questionGroup", attrs: { number: { label: "4" } }, content: [{ type: "questionMaterial" }, { type: "subQuestionList", content: [{ attrs: { number: { label: "(1)" } } }] }] });
  });

  it("leaves no empty subquestion when an original starts mid-question or a question is written as a group", () => {
    const blocks: PageBlock[] = [
      { continued: { stem: ["哪一个摆得对？"], questions: [] } },
      { group: { number: "5", material: ["下面哪个算式的得数是8？"], questions: [{ number: null, stem: [], options: { style: "checkbox", items: [{ content: ["12−6"] }, { content: ["16−4"] }] } }] } }
    ];
    const [leftover, fifth] = pageAgentDocumentBlocks([{ unitId: "page_1_left", blocks, figures: [] }], ids()).map(entry => entry.node as any);
    expect(leftover).toMatchObject({ type: "question", attrs: { number: { mode: "none" } }, content: [{ type: "questionStem", content: [{ content: [{ text: "哪一个摆得对？" }] }] }] });
    expect(fifth).toMatchObject({ type: "question", attrs: { number: { label: "5" } }, content: [{ type: "questionStem", content: [{ content: [{ text: "下面哪个算式的得数是8？" }] }] }, { type: "optionGroup", attrs: { styleRef: "option.checkbox" } }] });
  });

  it("does not print a question's number twice when the stem repeats it", () => {
    const blocks: PageBlock[] = [
      { group: { number: "3", material: ["3. 小明和小红玩数字卡片。"], questions: [
        { number: "(1)", stem: ["(1)小明再拿一张，拿到（　　）就超过10。"] },
        { number: "(2)", stem: [{ p: "（2） 小红还要再拿吗？" }] },
        { number: "(3)", stem: ["(1+2)×3=[□]"] },
        { number: "(4)", stem: ["3、6、9、12、（　　）"] }] } },
      { question: { number: "4", stem: ["4.5+0.5=[□]"] } },
      { group: { number: "5", material: [{ table: [["5. {fig_1}"]], border: false }], questions: [{ number: "(1)", stem: ["数一数。"] }] } }
    ];
    const [group, fourth, fifth] = pageAgentDocumentBlocks([{ unitId: "page_1_left", blocks, figures: [figure("fig_1")] }], ids()).map(entry => entry.node as any);
    expect(group.content[0].content[0].content[0].text).toBe("小明和小红玩数字卡片。");
    expect(group.content[1].content.map((sub: any) => sub.content[0].content[0].content[0].text)).toEqual(["小明再拿一张，拿到（　　）就超过10。", "小红还要再拿吗？", "(1+2)×3=", "3、6、9、12、（　　）"]);
    // A decimal at the start of a stem is the stem's own.
    expect(fourth.content[0].content[0].content[0].text).toBe("4.5+0.5=");
    // A one-cell table without borders only wraps its content.
    expect(fifth.content[0].content).toMatchObject([{ type: "image", attrs: { assetId: "page_1_left_fig_1" } }]);
  });

  it("gives the document content its compile accepts, with checkbox choices and printed analyses", () => {
    const blocks: PageBlock[] = [
      { heading: "第二单元练习", level: 1 },
      { question: { number: null, stem: [{ table: [["9−4=", "6+3="], ["1+4+2=", ""]], border: false }] } },
      { question: { number: "1", kind: "choice", stem: ["哪个最重？"], options: { style: "checkbox", items: [{ content: ["西瓜"] }, { content: ["苹果"] }] } } },
      { question: { number: "例1", stem: ["[□]+3=7"], analysis: ["分析：7−3=4。"] } },
      { group: { number: "2", material: [], questions: [{ number: "(1)", stem: [{ table: [["它比12大。", "它是单数。"]], border: true }, "（　　）或（　　）"] }] } }
    ];
    const unit = { id: "page_1_left", label: "第 1 页（左）", page: 1, blocks: [], images: [] };
    const input: PreparedImport = { sourcePath: "workbook.pdf", sourceHash: "abc", page: createEmptyChalkLeeDocument("test").appearance.page, units: [unit], warnings: [] };
    const draft = newAutonomousDraft();
    draft.fragments = [{ key: "page_1", order: 0, unitIds: ["page_1_left"], blocks: pageAgentDocumentBlocks([{ unitId: unit.id, blocks, figures: [] }]).map(entry => entry.node), continuesPrevious: false, warnings: [] }];
    const compiled = compileAutonomousDraft(input, createEmptyChalkLeeDocument("test"), draft);
    const content = compiled.document.content.content as any[];
    expect(content.map(block => block.type)).toEqual(["heading", "question", "question", "question", "questionGroup"]);
    expect(content[2].content[1]).toMatchObject({ type: "optionGroup", attrs: { styleRef: "option.checkbox" }, content: [{ attrs: { label: "A" } }, { attrs: { label: "B" } }] });
    const example = content[3];
    expect(example.content.map((region: any) => region.type)).toEqual(["questionStem", "questionAnalysis"]);
    expect(example.content[0].content[0].content[0]).toMatchObject({ type: "blank", attrs: { shape: "box" } });
    expect(content[4].content[1].content[0].content[0].content[0]).toMatchObject({ type: "table", attrs: {} });
    expect(content[4].content[1].content[0].content[0].content[0].attrs.borderless).toBeUndefined();
  });

  it("draws pictures in proportion with the text when the original is printed in larger type", () => {
    const page = { id: "page_1", dataUrl: "data:image/png;base64,aW1hZ2U=", widthPt: 595.28, heightPt: 841.89 };
    const printed = { id: "pdf_image_1_1", dataUrl: page.dataUrl, widthPt: 200, heightPt: 100, pageBounds: [100, 500, 336, 119] as [number, number, number, number] };
    const unit = { id: "page_1", label: "第 1 页", page: 1, blocks: [], images: [page, printed] };
    const input: PreparedImport = { sourcePath: "workbook.pdf", sourceHash: "abc", page: createEmptyChalkLeeDocument("test").appearance.page, units: [unit], warnings: [], printedBodyPt: { 1: 20 } };
    const blocks: PageBlock[] = [{ question: { number: "1", stem: ["数一数。", { img: "fig_1" }] } }];
    const draft = newAutonomousDraft();
    draft.figures = [
      { id: "page_1_fig_1", unitId: "page_1", crop: [100, 100, 200, 100], alt: "", widthPt: 120 },
      { id: "page_1_kept", unitId: "page_1", crop: [0, 0, 1000, 1000], alt: "", widthPt: 400 }
    ];
    const content = (layout?: { fontSizePt: number }) => {
      draft.layout = layout;
      draft.fragments = [{ key: "page_1", order: 0, unitIds: ["page_1"], continuesPrevious: false, warnings: [], blocks: [
        ...pageAgentDocumentBlocks([{ unitId: "page_1", blocks, figures: [figure("fig_1")] }]).map(entry => entry.node),
        { type: "paragraph", content: [{ type: "imageInline", attrs: { assetId: "pdf_image_1_1", widthPt: 200 } }] },
        { type: "image", attrs: { assetId: "page_1_kept", widthPt: 400 } }
      ] }];
      const pictures: any[] = [];
      const walk = (node: any) => { if (node.type === "image" || node.type === "imageInline") pictures.push(node.attrs); node.content?.forEach(walk); };
      compileAutonomousDraft(input, createEmptyChalkLeeDocument("test"), draft).document.content.content.forEach(walk);
      return pictures.map(({ assetId, widthPt, heightPt }) => ({ assetId, widthPt, heightPt }));
    };
    // Text set at 11 pt from 20 pt type: the crop and the printed picture at 0.55 of their size; the page kept whole as it was.
    expect(content()).toEqual([
      { assetId: "page_1_fig_1", widthPt: 66, heightPt: 33 },
      { assetId: "pdf_image_1_1", widthPt: 110, heightPt: 55 },
      { assetId: "page_1_kept", widthPt: 400, heightPt: undefined }
    ]);
    // Kept in 16 pt, they are drawn at 0.8.
    expect(content({ fontSizePt: 16 }).slice(0, 2).map(picture => picture.widthPt)).toEqual([96, 160]);
    // Printed within a tenth of the text's size, nothing changes.
    input.printedBodyPt = { 1: 11.5 };
    expect(content().map(picture => picture.widthPt)).toEqual([120, 200, 400]);
  });
});
