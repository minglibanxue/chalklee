import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chalkLeeRedrawIssues, chalkLeeRedrawSvg } from "@chalklee/format";
import { coveredTikzLabels, renderTikz, tikzChanges } from "@chalklee/tikz";
import { FIGURE_EARLIER_MAX, type FigureEarlierChange } from "../../shared/redraw/figureRedraw";
import { figureFindings, figureLook, redrawFigure, reviewFigure, reviseFigure, validFigureRedrawRequest, type AskFigureModel } from "./figureRedraw";

// The header of an 800×600 PNG is all the request reads of the picture.
const header = Buffer.alloc(33);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]).copy(header);
header.writeUInt32BE(800, 16); header.writeUInt32BE(600, 20);
const original = `data:image/png;base64,${header.toString("base64")}`;
const size = { width: 400, height: 300 };
const request = { id: "run", original, size, widthPt: 240 };
const figure = (body: string) => `\\begin{tikzpicture}\n${body}\n\\end{tikzpicture}`;
const square = figure("\\draw (0,0) rectangle (8,4);\n\\draw (1,1) -- (2,1);\n\\node at (4,2) {$D$};");
const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
const signal = new AbortController().signal;
const replies = (...texts: string[]) => vi.fn<AskFigureModel>(async () => texts.shift() ?? "没有更多回复");

beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("drawing a picture anew", () => {
  it("returns a drawing of the original's size with its source", async () => {
    const ask = replies(`好的：\n${square}\n`);
    const result = await redrawFigure(request, ask, signal);
    expect(result).toMatchObject({ status: "done", changed: null, redraw: { tikz: square } });
    if (result.status !== "done") return;
    expect(chalkLeeRedrawIssues(result.redraw)).toEqual([]);
    expect(result.redraw.svg).toContain('width="400" height="300"');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1]).toBe("把这张题图照原样画出来。图片 800×600 像素，图宽约 8 cm。");
    expect(ask.mock.calls[0][2]).toEqual([{ id: "题图", dataUrl: original }]);
  });

  it("says what kind of picture it does not redraw, without asking again", async () => {
    const ask = replies("不支持：函数图像。");
    expect(await redrawFigure(request, ask, signal)).toEqual({ status: "unsupported", kind: "函数图像" });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0][1]).not.toContain("仍然重画");
  });

  it("asks for a drawing anyway when the teacher wants one", async () => {
    const ask = replies(square);
    expect((await redrawFigure(validFigureRedrawRequest({ ...request, anyway: true }), ask, signal)).status).toBe("done");
    expect(ask.mock.calls[0][1]).toContain("仍然重画");
    expect(() => validFigureRedrawRequest({ ...request, anyway: "yes" })).toThrow("无效");
  });

  it("sends the words of the question along, to read the picture's words by, and nothing when there are none", async () => {
    const ask = replies(square, square);
    await redrawFigure(validFigureRedrawRequest({ ...request, question: "如图，钢制管桩连接锌块。" }), ask, signal);
    expect(ask.mock.calls[0][1]).toContain("<题目>\n如图，钢制管桩连接锌块。\n</题目>");
    expect(ask.mock.calls[0][1]).toContain("以原图为准");
    await redrawFigure(validFigureRedrawRequest({ ...request, question: "  " }), ask, signal);
    expect(ask.mock.calls[1][1]).toBe("把这张题图照原样画出来。图片 800×600 像素，图宽约 8 cm。");
    expect(() => validFigureRedrawRequest({ ...request, question: 1 })).toThrow("无效");
    expect(() => validFigureRedrawRequest({ ...request, question: "字".repeat(2001) })).toThrow("无效");
  });

  it("asks for a drawing as wide as the picture is on the page, so its text is as big as the text around it", async () => {
    const wide = async (widthPt: number) => {
      const ask = replies(square);
      await redrawFigure({ ...request, widthPt }, ask, signal);
      return /图宽约 (\d+) cm/.exec(ask.mock.calls[0][1])![1];
    };
    expect([await wide(60), await wide(227), await wide(340), await wide(900)]).toEqual(["8", "8", "12", "16"]);
  });

  it("sends an error back once, and gives up after that", async () => {
    const wrong = figure("\\draw (0,0) -- (1,1);\n\\matrix (0,0) {1};");
    const ask = replies(wrong, square);
    expect((await redrawFigure(request, ask, signal)).status).toBe("done");
    expect(ask.mock.calls[1][1]).toMatch(/第 3 行：[^\n]*\\matrix[\s\S]*只改正错误/);
    expect(ask.mock.calls[1][1]).toContain(wrong);

    const never = replies(wrong, "不知道", square);
    expect(await redrawFigure(request, never, signal)).toEqual({ status: "failed" });
    expect(never).toHaveBeenCalledTimes(2);
  });

  it("passes on what stops the model, and stops when asked to", async () => {
    await expect(redrawFigure(request, async () => { throw new Error("余额不足"); }, signal)).rejects.toThrow("余额不足");
    const controller = new AbortController();
    const ask = vi.fn<AskFigureModel>(async () => { controller.abort(); return "还没画完"; });
    await expect(redrawFigure(request, ask, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("moves letters off lines, in the source as well", async () => {
    const pressed = figure("\\draw (0,0) rectangle (8,4);\n\\draw (0,0) -- (8,4);\n\\node[right] at (4,2) {$O$};");
    const result = await redrawFigure(request, replies(pressed), signal);
    if (result.status !== "done") throw new Error("not drawn");
    expect(result.redraw.tikz).toMatch(/\[right,xshift=[^\]]+yshift=[^\]]+\] at \(4,2\) \{\$O\$\}/);
    expect(coveredTikzLabels(pressed)).toEqual(["O"]);
    expect(coveredTikzLabels(result.redraw.tikz)).toEqual([]);

    // A change that puts it on the line again: it is moved off, and what is shown is where it really is.
    const search = /\\node.*/.exec(result.redraw.tikz)![0], ask = replies(edit(search, "\\node[left] at (4,2) {$O$};"));
    const revised = await reviseFigure({ ...request, revise: { redraw: result.redraw, current: original, said: "O 放到左边", marked: false } }, ask, signal);
    if (revised.status !== "done") throw new Error("not revised");
    expect(coveredTikzLabels(revised.redraw.tikz)).toEqual([]);
    expect(revised.changed).toBe(chalkLeeRedrawSvg(tikzChanges(result.redraw.tikz, revised.redraw.tikz, revised.redraw)!, size));
  });

  it("grows labels that would be too small to read, within bounds", () => {
    expect(figureLook(square, size, 240).fontSizePt).toBeUndefined();
    expect(figureLook(square, size, 150).fontSizePt).toBeGreaterThan(10.5);
    expect(figureLook(square, size, 20).fontSizePt).toBe(14.7);
  });

  it("gives main lines one width on the page, whatever the model wrote and however large the picture is", async () => {
    for (const width of [0.4, 0.8, 1.6]) for (const widthPt of [90, 150, 400]) {
      const tikz = figure(`\\draw[line width=${width}pt] (0,0) rectangle (8,4);\\draw[line width=0.2pt,dashed] (0,0)--(8,4);\\node[left] at (0,0) {很长的说明};`);
      const result = await redrawFigure({ ...request, widthPt }, replies(tikz), signal);
      if (result.status !== "done") throw new Error("not drawn");
      const drawn = renderTikz(tikz, result.redraw), shown = widthPt / Math.max(drawn.widthPt, drawn.heightPt * 4 / 3);
      expect(Math.abs(drawn.lineWidthPt * shown - 0.9)).toBeLessThan(0.02);
      expect(result.redraw.svg).toContain(`stroke-width="${Math.round(width * result.redraw.lineScale! * 100) / 100}"`);
      // Dashes are 3pt long on the page as well.
      expect(Number(/stroke-dasharray="([\d.]+) /.exec(result.redraw.svg)![1]) * shown).toBeCloseTo(3, 0);
    }
  });

  it("keeps lines of tiny pictures thin, and every look within what can be saved", () => {
    const line = (widthPt: number, tikz = square) => {
      const look = figureLook(tikz, size, widthPt), drawn = renderTikz(tikz, look);
      return drawn.lineWidthPt * widthPt / Math.max(drawn.widthPt, drawn.heightPt * 4 / 3);
    };
    expect(line(20)).toBeCloseTo(0.3, 1);
    for (const widthPt of [1, 20, 5000]) for (const body of ["\\draw[line width=0.01pt] (0,0)--(200,9);", "\\draw[line width=90pt] (0,0)--(0.1,0);", "\\node at (0,0) {$A$};"]) {
      const look = figureLook(figure(body), size, widthPt);
      expect(chalkLeeRedrawIssues({ tikz: square, svg: chalkLeeRedrawSvg(renderTikz(square).svg, size), ...look })).toEqual([]);
    }
    expect(figureLook(figure("\\node at (0,0) {$A$};"), size, 90).lineScale).toBeUndefined();
  });

  it("does not run marks beside each other together", async () => {
    const marked = figure("\\draw[thick] (0,0) rectangle (8,4);\n\\draw[thick] (4,-0.1)--(4,0.1);\n\\draw[thick] (4.08,-0.1)--(4.08,0.1);");
    const result = await redrawFigure({ ...request, widthPt: 110 }, replies(marked), signal);
    if (result.status !== "done") throw new Error("not drawn");
    // The gap between them is at least half as wide as they are.
    expect(0.08 * 72 / 2.54).toBeGreaterThan(renderTikz(marked, result.redraw).lineWidthPt * 1.5);
    expect(result.redraw.lineScale).toBeGreaterThan(1);
  });
});

describe("comparing a new drawing with the original", () => {
  const drawn = async (tikz = square) => {
    const result = await redrawFigure(request, replies(tikz), signal);
    if (result.status !== "done") throw new Error("not drawn");
    return result.redraw;
  };
  const review = async (ask: AskFigureModel, tikz?: string) =>
    reviewFigure(validFigureRedrawRequest({ ...request, review: { redraw: await drawn(tikz), current: original } }), ask, signal);

  it("mends what differs, in parts or as a whole, and takes a drawing that is right as it is", async () => {
    const ask = replies(edit("{$D$}", "{$E$}"));
    expect(await review(ask)).toMatchObject({ status: "done", redraw: { tikz: square.replace("$D$", "$E$") } });
    expect(ask.mock.calls[0][2].map(image => image.id)).toEqual(["原图", "当前重画图"]);
    const other = figure("\\draw (0,0) -- (8,6);");
    expect(await review(replies(`改为：\n${other}`))).toMatchObject({ status: "done", redraw: { tikz: other } });
    // A replacement may hold the start of the picture itself.
    const begin = "\\begin{tikzpicture}";
    expect(await review(replies(edit(begin, `${begin}[thick]`)))).toMatchObject({ status: "done", redraw: { tikz: square.replace(begin, `${begin}[thick]`) } });
    expect(await review(replies("一致"))).toEqual({ status: "same" });
    expect(await review(replies(edit("\\draw (1,1) -- (2,1);", "\\draw (1,1) -- (2,1); % same")))).toEqual({ status: "same" });
  });

  it("does not take a change that makes more problems, says which once, and then leaves the drawing as it is", async () => {
    const clear = figure("\\draw (0,0) rectangle (8,6);\n\\draw (0,3) -- (8,3);\n\\node at (1,3) {压线};\n\\node at (4,5) {标注};");
    const onLine = edit("(4,5)", "(4,3)"), off = edit("(4,5)", "(4,1.5)");
    const ask = replies(onLine, off);
    expect(await review(ask, clear)).toMatchObject({ status: "done", redraw: { tikz: clear.replace("(4,5)", "(4,1.5)") } });
    expect(ask.mock.calls[1][1]).toMatch(/改完后，程序查到了新的问题：\n- 标注“压线”压在线或别的文字上\n- 标注“标注”压在线或别的文字上[\s\S]*\(4,3\)/);
    const never = replies(onLine, onLine, off);
    expect(await review(never, clear)).toEqual({ status: "failed" });
    expect(never).toHaveBeenCalledTimes(2);
    // As many labels as before is fine: it may have traded one for another while mending something else.
    expect(await review(replies(edit("\\draw (0,3)", "\\draw[thick] (0,3)")), clear)).toMatchObject({ status: "done" });
  });

  it("does not clear a label by squeezing the picture or leaving out a line, though that is as much to point out", async () => {
    const tight = figure("\\draw (0,0) rectangle (8,6);\n\\draw (0,3) -- (8,3);\n\\node at (4,3) {标注};"), moved = edit("at (4,3)", "at (4,5)");
    const squeezed = figure("\\draw (0,0) rectangle (8,3);\n\\draw (0,2) -- (8,2);\n\\node at (4,1) {标注};");
    const unmarked = edit("\\draw (0,3) -- (8,3);\n\\node at (4,3)", "\\draw[decorate,decoration={markings,mark=at position 0.5 with {\\arrow{>}}}] (0,3) -- (8,3);\n\\node at (4,5)");
    for (const [reply, problem] of [[squeezed, "原图宽高比约 1.33"], [unmarked, "只画出记号"]]) {
      const ask = replies(reply, moved);
      expect(await review(ask, tight)).toMatchObject({ status: "done", redraw: { tikz: tight.replace("at (4,3)", "at (4,5)") } });
      expect([ask.mock.calls.length, ask.mock.calls[1][1]]).toEqual([2, expect.stringContaining(problem)]);
    }
  });

  it("sends a reply it cannot use back once, and then leaves the drawing as it is", async () => {
    const ask = replies(edit("{$X$}", "{$E$}"), "看不清", edit("{$D$}", "{$E$}"));
    expect(await review(ask)).toEqual({ status: "failed" });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][1]).toContain("出现了 0 次");
  });

  it("points out what can be told without the original, and does not ask when there is nothing", async () => {
    const clean = replies("一致");
    expect(await review(clean, figure("\\draw (0,0) rectangle (8,6);\n\\node at (4,3) {$D$};"))).toEqual({ status: "same" });
    expect(clean).not.toHaveBeenCalled();

    const ask = replies("一致"), path = "\\draw[decorate,decoration={markings,mark=at position 0.5 with {\\arrow{>}}}] (0,0)--(8,1);";
    await review(ask, figure(`${path}\n\\draw (1,1)--(2,1) (1,2)--(1,2)+(1,0);\n\\draw (0,3)--(8,3);\n\\node at (4,3) {标注};`));
    expect(ask.mock.calls[0][1]).toMatch(/第 2 行：decorate 加 markings 只画出记号[\s\S]*第 3 行：[^\n]*另起一点[\s\S]*原图宽高比约 1\.33，重画图约[\s\S]*标注“标注”压在线或别的文字上/);
  });

  it("does not point out a label that covers what is behind it, or a mark put on a path that is drawn", async () => {
    const fine = figure("\\draw[postaction={decorate},decoration={markings,mark=at position 0.5 with {\\arrow{>}}}] (0,0)--(8,6);\n\\draw (0,3)--(3,3);\n\\node[fill=white] at (1,3) {标注};\n\\draw (5,0) +(0,1) -- +(1,1);");
    expect(figureFindings(await drawn(fine), size)).toEqual([]);
  });

  it("refuses a review that is not what it should be", async () => {
    const redraw = await drawn(), revise = { redraw, current: original, said: "改", marked: false };
    for (const wrong of [{ review: { redraw, current: "x" } }, { review: { redraw: { ...redraw, svg: "<svg/>" }, current: original } }, { review: {} }, { review: { redraw, current: original }, revise }]) {
      expect(() => validFigureRedrawRequest({ ...request, ...wrong })).toThrow("无效");
    }
  });
});

describe("the size of labels", () => {
  it("counts how big the model made them, and stops where larger ones would touch more", () => {
    expect(figureLook(square, size, 150).fontSizePt).toBeGreaterThan(10.5);
    expect(figureLook(figure("\\draw (0,0) rectangle (8,4);\n\\node[font=\\LARGE] at (4,2) {标注};"), size, 150).fontSizePt).toBeUndefined();
    // Two labels with just enough room between them.
    const tight = figure("\\draw (0,0) rectangle (8,4);\n\\node at (3,2) {文字文字文字文字};\n\\node at (6.02,2) {文字文字文字文字};");
    expect(figureLook(tight, size, 150).fontSizePt).toBeUndefined();
  });
});

describe("changing a redrawn picture", () => {
  const drawn = async (widthPt = 240) => {
    const result = await redrawFigure({ ...request, widthPt }, replies(square), signal);
    if (result.status !== "done") throw new Error("not drawn");
    return result.redraw;
  };
  const revise = async (ask: AskFigureModel, redraw?: Awaited<ReturnType<typeof drawn>>, marked = false) =>
    reviseFigure({ ...request, revise: { redraw: redraw ?? await drawn(), current: "data:image/png;base64,AAAA", said: "把 D 改成 E", marked } }, ask, signal);

  it("changes only the part it names and tells where", async () => {
    const ask = replies(edit("{$D$}", "{$E$}"));
    const result = await revise(ask);
    expect(result).toMatchObject({ status: "done", redraw: { tikz: square.replace("$D$", "$E$") } });
    if (result.status !== "done") return;
    // The old letter and the new one, on the same page as the drawing.
    expect(result.changed!.match(/fill="#(?:e5484d|0090ff)"/g)).toEqual(['fill="#e5484d"', 'fill="#0090ff"']);
    const page = (svg: string) => /^<svg [^>]+>/.exec(svg)![0];
    expect(page(result.changed!)).toBe(page(result.redraw.svg));
    expect(ask.mock.calls[0][1]).toContain("老师说：把 D 改成 E");
    expect(ask.mock.calls[0][1]).not.toContain("红框");
    expect(ask.mock.calls[0][2].map(image => image.id)).toEqual(["原图", "当前重画图"]);
  });

  it("keeps the text size, whatever the picture's width has become", async () => {
    const small = await drawn(150);
    const result = await revise(replies(edit("{$D$}", "{$E$}")), small);
    expect(small.fontSizePt).toBeGreaterThan(10.5);
    expect(result).toMatchObject({ status: "done", redraw: { fontSizePt: small.fontSizePt } });
  });

  it("keeps how wide lines are through any number of changes, also when it was not saved", async () => {
    for (const lineScale of [2.3, 2.77, 0.57, undefined]) {
      let redraw = { ...await drawn(), lineScale };
      for (const [from, to] of [["D", "E"], ["E", "F"], ["F", "G"]]) {
        const result = await reviseFigure({ ...request, widthPt: 60, revise: { redraw, current: original, said: "改", marked: false } }, replies(edit(`{$${from}$}`, `{$${to}$}`)), signal);
        if (result.status !== "done") throw new Error("not revised");
        redraw = { lineScale: undefined, ...result.redraw };
      }
      expect(redraw.lineScale).toBe(lineScale);
      expect(redraw.svg).toContain(`stroke-width="${Math.round(0.4 * (lineScale ?? 1) * 100) / 100}"`);
    }
  });

  it("makes lines a little narrower for marks that a change puts side by side, and shows only the marks as new", async () => {
    const before = await drawn(110), line = "\\draw (1,1) -- (2,1);";
    const result = await revise(replies(edit(line, `${line}\n\\draw (1.5,0.9)--(1.5,1.1);\n\\draw (1.55,0.9)--(1.55,1.1);`)), before);
    if (result.status !== "done") throw new Error("not revised");
    expect(result.redraw.lineScale).toBeLessThan(before.lineScale!);
    expect(0.05 * 72 / 2.54).toBeGreaterThan(renderTikz(result.redraw.tikz, result.redraw).lineWidthPt * 1.5);
    expect(result.changed!.match(/stroke="#0090ff"/g)).toHaveLength(2);
    expect(result.changed).not.toContain("#e5484d");
  });

  it("goes on from earlier changes, and asks as before when there are none", async () => {
    const current = await drawn(), request = (earlier?: FigureEarlierChange[]) =>
      ({ ...base, revise: { redraw: current, current: original, said: "再往左一点", marked: false, ...(earlier ? { earlier } : {}) } });
    const base = { id: "run", original, size, widthPt: 240 };
    const sent = async (earlier?: FigureEarlierChange[]) => {
      const ask = replies(edit("{$D$}", "{$E$}"));
      await reviseFigure(request(earlier), ask, signal);
      return ask.mock.calls[0][1];
    };
    const alone = `老师说：再往左一点\n\n当前源码：\n${square}`;
    expect([await sent(), await sent([])]).toEqual([alone, alone]);

    const prompt = await sent([
      { said: "D 往左一点", outcome: "kept", removed: "\\node at (4.5,2) {$D$};", added: "\\node at (4,2) {$D$};" },
      { said: "加粗", outcome: "undone", removed: "", added: "\\draw[thick] (0,0);" },
      { said: "看不懂的话", outcome: "failed" }
    ]);
    expect(prompt).toContain("1. 老师说：D 往左一点\n结果：已改\n去掉的源码：\n\\node at (4.5,2) {$D$};\n换上的源码：\n\\node at (4,2) {$D$};");
    expect(prompt).toContain("2. 老师说：加粗\n结果：改过，老师又撤销了\n换上的源码：\n\\draw[thick] (0,0);");
    expect(prompt).toMatch(/3\. 老师说：看不懂的话\n结果：没有改成\n[\s\S]*老师现在说：再往左一点\n\n当前源码：\n/);
  });

  it("refuses earlier changes that are not what they should be", async () => {
    const redraw = await drawn(), change: FigureEarlierChange = { said: "改", outcome: "kept" };
    const request = (earlier: unknown) => ({ id: "run", original, size, widthPt: 240, revise: { redraw, current: original, said: "改", marked: false, earlier } });
    for (const earlier of [undefined, [], [change, { ...change, removed: "a", added: "b" }]]) expect(() => validFigureRedrawRequest(request(earlier))).not.toThrow();
    for (const earlier of ["改", [null], [{ ...change, outcome: "toString" }], [{ ...change, said: "长".repeat(501) }], [{ ...change, added: "x".repeat(1501) }], Array(FIGURE_EARLIER_MAX + 1).fill(change)]) {
      expect(() => validFigureRedrawRequest(request(earlier))).toThrow("无效");
    }
  });

  it("mentions the teacher's mark", async () => {
    const ask = replies(edit("{$D$}", "{$E$}"));
    await revise(ask, undefined, true);
    expect(ask.mock.calls[0][1]).toContain("红框");
  });

  it("takes a change of nothing but what lies in front, and tells what that is", async () => {
    const front = "\\fill[red] (1,1) rectangle (5,5);", behind = "\\fill[blue] (0,0) rectangle (4,4);", drawn = await redrawFigure(request, replies(figure(`${behind}\n${front}`)), signal);
    if (drawn.status !== "done") throw new Error("not drawn");
    const result = await reviseFigure({ ...request, revise: { redraw: drawn.redraw, current: original, said: "蓝色的放到前面", marked: false } }, replies(edit(`${behind}\n${front}`, `${front}\n${behind}`)), signal);
    expect(result).toMatchObject({ status: "done", changed: expect.stringContaining("#0090ff") });
  });

  it("does not take a reply that matches nothing, changes nothing or cannot be drawn", async () => {
    const ask = replies(edit("{$X$}", "{$E$}"), edit("\\draw (1,1) -- (2,1);", "\\draw (1,1) -- (2,1); % same"));
    expect(await revise(ask)).toEqual({ status: "failed" });
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][1]).toContain("出现了 0 次");
    const mended = replies(edit("{$D$}", "{$\\sum$}"), edit("{$D$}", "{$E$}"));
    expect((await revise(mended)).status).toBe("done");
  });
});
