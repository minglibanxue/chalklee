import { describe, expect, it, vi } from "vitest";
import type { AgentOptions } from "@earendil-works/pi-agent-core";

const picture: any = { getSize: () => ({ width: 1000, height: 1000 }), resize: () => picture, crop: () => picture, toDataURL: () => "data:image/png;base64,aW1hZ2U=", toBitmap: () => Buffer.alloc(4000000, 255) };
vi.mock("electron", () => ({ nativeImage: { createFromDataURL: () => picture, createFromBitmap: () => picture } }));
vi.mock("./model", async original => ({ ...await original<typeof import("./model")>(), importReviewModel: () => ({}), importReviewStream: async () => undefined, importCallReporter: () => () => {} }));
// The model's turns are played by each test, calling the page's tools as a model would.
let exercise: (options: AgentOptions) => Promise<void>;
vi.mock("@earendil-works/pi-agent-core", () => ({ Agent: class {
  state = { messages: [] }; constructor(private options: AgentOptions) {}
  subscribe() {} abort() {}
  async prompt() { await exercise(this.options); }
} }));
const { pageAgentDocumentBlocks, pageBlockIssues, pageBlocksFromText, runPageAgent } = await import("./pageAgent");
import type { PageBlock, PageFigure } from "./pageAgent";
import { compileAutonomousDraft, newAutonomousDraft } from "./autonomous/state";
import { createEmptyChalkLeeDocument } from "../../shared/document/newDocument";
import type { PreparedImport } from "../../shared/conversion/types";

const ids = () => { let next = 0; return () => `n${++next}`; };
const figure = (id: string, widthPt = 120, heightPt = 60): PageFigure => ({ id, box: [100, 100, 200, 100], erase: [], widthPt, heightPt });

describe("a page laid out by looking at it", () => {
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
    expect(content[3].content.map((region: any) => region.type)).toEqual(["questionStem", "questionAnalysis"]);
    expect(content[3].content[0].content[0].content[0]).toMatchObject({ type: "blank", attrs: { shape: "box" } });
    expect(content[4].content[1].content[0].content[0].content[0]).toMatchObject({ type: "table", attrs: {} });
    expect(content[4].content[1].content[0].content[0].content[0].attrs.borderless).toBeUndefined();
  });
});
