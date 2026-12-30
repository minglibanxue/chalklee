import { getSchema, type Editor } from "@tiptap/core";
import { history, redo, undo } from "@tiptap/pm/history";
import { EditorState, NodeSelection, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it, vi } from "vitest";
import { CHALKLEE_REDRAW_SCALES, chalkLeeRedrawIssues, type ChalkLeeImageRedraw } from "@chalklee/format";
import type { FigureStep } from "../../../shared/redraw/figureHistory";
import type { FigureAgentLook, FigureAgentRequest } from "../../../shared/redraw/figureAgent";
import type { FigureRedrawRequest, FigureRedrawResult } from "../../../shared/redraw/figureRedraw";
import { chalkLeeExtensions } from "./editorSchema";
import { figureFromSource } from "../../../main/redraw/figureRedraw";
import { answerFigures, figureContextText, figureName, figureQuestionText, findFigure, FigureRedraws, type FigureHandOff } from "./figureRedraws";
import { onFigureBackground, type FigureBackgroundEvent } from "./figureBackground";
import { figureHandOffText } from "./FigureHandOff";

const schema = getSchema(chalkLeeExtensions);
const drawn = (mark: string): ChalkLeeImageRedraw => ({ tikz: `\\draw ${mark};`, svg: `<svg width="4" height="3" viewBox="0 0 4 3"><path d="${mark}"/></svg>` });
const paragraph = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
const image = (id: string, attrs = {}) => ({ type: "image", attrs: { id, assetId: "asset", widthPt: 200, ...attrs } });
const done = (redraw: ChalkLeeImageRedraw, extra = {}): FigureRedrawResult => ({ status: "done", redraw, changed: null, ...extra });

function setup(redraw: ChalkLeeImageRedraw | null = null, saved: FigureStep[] = [], others: string[] = [], { paper, tells, handOff }: { paper?: string; tells?: boolean; handOff?: (handOff: FigureHandOff) => void } = {}) {
  const doc = schema.nodeFromJSON({ type: "doc", content: [paragraph("text", "正文"), image("figure", { redraw }), ...others.map(id => image(id))] });
  const view = { state: EditorState.create({ schema, doc, plugins: [history()] }), dispatch(tr: Transaction) { view.state = view.state.apply(tr); } };
  const editor = { view, isEditable: true, get state() { return view.state; } };
  const requests: Array<{ request: FigureRedrawRequest; finish: (result: FigureRedrawResult) => void; fail: (reason: unknown) => void }> = [];
  const sent = new Map<string, (result: FigureRedrawResult) => void>();
  const api = {
    redraw: vi.fn((request: FigureRedrawRequest) => new Promise<FigureRedrawResult>((finish, fail) => { requests.push({ request, finish, fail }); sent.set(request.id, finish); })),
    cancel: vi.fn(async (id: string) => { sent.get(id)?.({ status: "cancelled" }); }),
    readSteps: vi.fn(async (imageId: string): Promise<FigureStep[]> => imageId === "figure" ? [...saved] : []),
    recorded: vi.fn(async (): Promise<string[]> => saved.length ? ["figure", "gone"] : []),
    addStep: vi.fn(async (imageId: string, step: FigureStep) => { if (imageId === "figure") saved.push(step); })
  };
  const png = vi.fn(async (source: string, _least: number, _most: number, mark?: unknown) => ({ dataUrl: `png:${source.slice(0, 10)}${mark ? ":marked" : ""}`, width: 400, height: 300 }));
  const difference = vi.fn(async (): Promise<string | null> => "png:difference");
  const notify = vi.fn();
  /** Whether the teacher can see the pictures. */
  const sight = { on: true };
  const redraws = new FigureRedraws(editor as unknown as Editor, api, { png, difference, align: async () => null, pixels: async () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) }, id => id === "asset" ? "blob:original" : undefined, notify, { seen: () => sight.on, tells, ...(paper ? { paper: () => paper } : {}), ...(handOff ? { handOff } : {}) });
  const asked = async () => { await vi.waitFor(() => expect(requests.length).toBeGreaterThan(0)); return requests.shift()!; };
  const current = (id = "figure") => findFigure(view.state.doc, id)?.node.attrs.redraw as ChalkLeeImageRedraw | null;
  const type = (text: string) => view.dispatch(view.state.tr.insertText(text, 1));
  /** Asks for a change and has it answered, with a drawing when it works out. */
  const revise = async (said: string, redraw: ChalkLeeImageRedraw | null) => {
    const running = redraws.revise("figure", said, null);
    const { request, finish } = await asked();
    finish(redraw ? done(redraw) : { status: "failed" });
    await running;
    return request;
  };
  const redrawAnew = async (result: FigureRedrawResult) => {
    const running = redraws.redraw("figure");
    (await asked()).finish(result);
    await running;
  };
  const run = (command: typeof undo) => command(view.state, view.dispatch);
  return { view, editor, api, notify, redraws, sight, asked, current, type, revise, redrawAnew, run, saved, text: () => view.state.doc.textContent };
}

describe("redrawing a picture", () => {
  it("goes on while the teacher types, then shows the drawing as one undo step of its own", async () => {
    const { view, redraws, asked, current, type, text } = setup();
    const running = redraws.redraw("figure");
    expect(redraws.state("figure").running).toBe("redraw");
    const { request, finish } = await asked();
    expect(request).toMatchObject({ original: "png:blob:origi", size: { width: 400, height: 300 }, widthPt: 200 });
    type("新写的");
    finish(done(drawn("M0")));
    await running;
    expect(current()).toEqual(drawn("M0"));
    expect(redraws.openId).toBe("figure");
    expect(redraws.state("figure").running).toBeNull();
    type("又写的");
    const run = (command: typeof undo) => command(view.state, view.dispatch);
    run(undo);
    expect([text(), current()]).toEqual(["新写的正文", drawn("M0")]);
    run(undo);
    expect([text(), current()]).toEqual(["新写的正文", null]);
    run(redo);
    expect(current()).toEqual(drawn("M0"));
  });

  it("waits to be checked when the teacher no longer looks at the picture, or is checking another one", async () => {
    const { view, redraws, sight, asked, current } = setup(null, [], ["b"]), before = view.state.doc;
    const running = redraws.redraw("figure");
    const { finish } = await asked();
    expect(redraws.activity()).toEqual({ running: 1, pending: 0 });
    sight.on = false;
    finish(done(drawn("M0")));
    await running;
    expect(view.state.doc).toBe(before);
    expect([current(), redraws.status("figure"), redraws.openId, redraws.activity()]).toEqual([null, "review", null, { running: 0, pending: 1 }]);
    expect(redraws.use("figure")).toBe(true);
    expect([current(), redraws.activity()]).toEqual([drawn("M0"), { running: 0, pending: 0 }]);

    sight.on = true;
    redraws.open("figure");
    const other = redraws.redraw("b");
    (await asked()).finish(done(drawn("B")));
    await other;
    expect([current("b"), redraws.status("b"), redraws.openId]).toEqual([null, "review", "figure"]);
  });

  it("says which picture could not be drawn when the teacher no longer looks at it", async () => {
    const { redraws, sight, asked, notify } = setup();
    const running = redraws.redraw("figure");
    const { finish } = await asked();
    sight.on = false;
    finish({ status: "unsupported", kind: "照片" });
    await running;
    expect(notify).toHaveBeenCalledWith("这张图（照片）不容易画准，图没有变。需要的话可以点图上的“仍然重画”");
    const question = (id: string, ...content: unknown[]) => ({ type: "question", attrs: { id }, content: [{ type: "questionStem", attrs: { id: `${id}-stem` }, content }] });
    const doc = schema.nodeFromJSON({ type: "doc", content: [question("q1", paragraph("p1", "如图"), image("first")), image("loose")] });
    expect([figureName(doc, "first"), figureName(doc, "loose")]).toEqual(["第 1 题的图", "这张图"]);
  });

  it("leaves the selection where it is", async () => {
    const { view, redraws, asked } = setup();
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, findFigure(view.state.doc, "figure")!.position)));
    const running = redraws.redraw("figure");
    (await asked()).finish(done(drawn("M0")));
    await running;
    expect(view.state.selection).toBeInstanceOf(NodeSelection);
  });

  it("does nothing to the document when it cannot be drawn, and says why", async () => {
    for (const [result, message] of [
      [{ status: "unsupported", kind: "照片" }, "（照片）不容易画准，图没有变"], [{ status: "failed" }, "重画失败，已保留原图"], [new Error("Error invoking remote method 'figure:redraw': Error: 请先添加模型服务。"), "题图重画失败：请先添加模型服务。"]
    ] as const) {
      const { redraws, asked, notify, current } = setup();
      const running = redraws.redraw("figure");
      const { finish, fail } = await asked();
      if (result instanceof Error) fail(result); else finish(result);
      await running;
      expect(notify).toHaveBeenCalledWith(expect.stringContaining(message));
      expect([current(), redraws.openId, redraws.state("figure").running]).toEqual([null, null, null]);
    }
  });

  it("offers the picture to an outside app without a model service, and writes nothing down", async () => {
    const handOff = vi.fn();
    const { redraws, asked, current, notify, saved } = setup(null, [], [], { handOff });
    const running = redraws.redraw("figure");
    (await asked()).finish({ status: "no-model" });
    await running;
    expect(handOff.mock.calls).toEqual([[{ figures: [{ imageId: "figure", question: null }] }]]);
    expect([current(), notify.mock.calls.length, saved.length, redraws.state("figure").problem, redraws.state("figure").running, redraws.openId]).toEqual([null, 0, 0, null, null, null]);

    // Where nothing offers it, such as a question bank card, the notice says where to add a model service.
    const card = setup();
    const again = card.redraws.redraw("figure");
    (await card.asked()).finish({ status: "no-model" });
    await again;
    expect(card.notify.mock.calls).toEqual([[expect.stringMatching(/^题图重画失败：请先在设置的“ChalkLee AI”中添加模型服务/)]]);

    // A model whose balance ran out hands the picture on the same way, saying why.
    const offered = vi.fn();
    const spent = setup(null, [], [], { handOff: offered });
    const drawing = spent.redraws.redraw("figure");
    (await spent.asked()).finish({ status: "no-model", balance: true });
    await drawing;
    expect(offered.mock.calls).toEqual([[{ figures: [{ imageId: "figure", question: null }], balance: true }]]);
    const bank = setup();
    const onCard = bank.redraws.redraw("figure");
    (await bank.asked()).finish({ status: "no-model", balance: true });
    await onCard;
    expect(bank.notify.mock.calls).toEqual([[expect.stringMatching(/^题图重画失败：模型余额或额度不足/)]]);
    expect(figureHandOffText({ figures: [{ imageId: "figure", question: null }], balance: true })).toBe("模型余额或额度不足，题图没有重画");
  });

  it("offers a change beside the drawing, with what was said, until it is asked for again", async () => {
    const handOff = vi.fn();
    const { redraws, asked, current } = setup(drawn("M0"), [], [], { handOff });
    const running = redraws.revise("figure", "F 往右一点", null);
    (await asked()).finish({ status: "no-model" });
    expect(await running).toBe(false);
    expect([current(), handOff.mock.calls.length, redraws.state("figure").handOff]).toEqual([drawn("M0"), 0, { figures: [{ imageId: "figure", question: null }], said: "F 往右一点" }]);
    expect(redraws.state("figure").problem).toContain("添加模型服务");
    const anew = redraws.redraw("figure");
    expect(redraws.state("figure").handOff).toBeNull();
    (await asked()).finish({ status: "no-model" });
    await anew;
    expect(redraws.state("figure").handOff).toEqual({ figures: [{ imageId: "figure", question: null }] });

    // What the outside app draws answers the offer.
    await answerFigures(redraws, { operation: "keep", imageId: "figure", assetId: "asset", redraw: drawn("M1"), before: drawn("M0").tikz, said: "F 往右一点", changed: null });
    expect([redraws.state("figure").handOff, redraws.state("figure").problem, current()]).toEqual([null, null, drawn("M1")]);
  });

  it("draws a picture the model would not draw when asked again, until it is drawn", async () => {
    const { redraws, asked, api, current } = setup();
    const once = async (result: FigureRedrawResult) => {
      const running = redraws.redraw("figure");
      const { finish } = await asked();
      finish(result);
      await running;
      return vi.mocked(api.redraw).mock.calls.at(-1)![0].anyway;
    };
    expect(await once({ status: "unsupported", kind: "照片" })).toBeUndefined();
    expect(redraws.state("figure").declined).toBe("asset");
    expect(await once({ status: "failed" })).toBe(true);
    expect(await once(done(drawn("A")))).toBe(true);
    expect([current(), redraws.state("figure").declined]).toEqual([drawn("A"), null]);
    expect(await once(done(drawn("B")))).toBeUndefined();
  });

  it("runs once at a time for a picture and stops without a message", async () => {
    const { redraws, asked, api, notify, current } = setup();
    const running = redraws.redraw("figure");
    const { request } = await asked();
    await redraws.redraw("figure");
    expect(api.redraw).toHaveBeenCalledTimes(1);
    redraws.stop("figure");
    await running;
    expect(api.cancel).toHaveBeenCalledWith(request.id);
    expect([current(), notify.mock.calls.length, redraws.state("figure").running]).toEqual([null, 0, null]);
  });

  it("sends nothing when stopped, or closed, before the picture is ready", async () => {
    for (const halt of [(redraws: FigureRedraws) => redraws.stop("figure"), (redraws: FigureRedraws) => redraws.dispose()]) {
      const { redraws, api, notify } = setup();
      const running = redraws.redraw("figure");
      halt(redraws);
      await running;
      expect([api.redraw.mock.calls.length, notify.mock.calls.length]).toEqual([0, 0]);
    }
  });

  it("drops a result for a picture that was replaced, redrawn or deleted meanwhile", async () => {
    for (const change of [
      (tr: Transaction, at: number) => tr.setNodeAttribute(at, "assetId", "another"),
      (tr: Transaction, at: number) => tr.setNodeAttribute(at, "redraw", drawn("M9")),
      (tr: Transaction, at: number) => tr.delete(at, at + 1)
    ]) {
      const { view, redraws, asked, notify, current } = setup();
      const running = redraws.redraw("figure");
      const { finish } = await asked();
      view.dispatch(change(view.state.tr, findFigure(view.state.doc, "figure")!.position));
      const before = current();
      finish(done(drawn("M0")));
      await running;
      expect(current()).toEqual(before);
      expect(notify).toHaveBeenCalledWith(expect.stringContaining("无法采用"));
    }
  });

  it("waits for a briefly locked document, and stops when the document closes", async () => {
    const locked = setup();
    const running = locked.redraws.redraw("figure");
    const { finish } = await locked.asked();
    locked.editor.isEditable = false;
    finish(done(drawn("M0")));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(locked.current()).toBeNull();
    locked.editor.isEditable = true;
    await running;
    expect(locked.current()).toEqual(drawn("M0"));

    const closed = setup();
    const unfinished = closed.redraws.redraw("figure");
    const { request } = await closed.asked();
    closed.redraws.dispose();
    await unfinished;
    expect(closed.api.cancel).toHaveBeenCalledWith(request.id);
    expect([closed.current(), closed.notify.mock.calls.length]).toEqual([null, 0]);
  });

  it("goes on when let go of, and keeps the drawing waiting in the record without touching the paper", async () => {
    const { redraws, asked, current, api, notify, saved } = setup();
    const running = redraws.redraw("figure");
    const { finish } = await asked();
    expect(redraws.busy()).toBe(true);
    redraws.detach();
    expect(api.cancel).not.toHaveBeenCalled();
    finish(done(drawn("M0")));
    await running;
    // The drawing waits for the teacher, to be offered the next time the question is opened.
    expect(saved.at(-1)).toMatchObject({ kind: "draw", redraw: drawn("M0"), waits: true });
    expect([current(), redraws.openId, notify.mock.calls.length]).toEqual([null, null, 0]);
    expect(redraws.busy()).toBe(false);
    // Once nothing runs, it is closed: nothing more is drawn for it.
    expect(redraws.canDraw("figure")).toBe(false);
  });

  it("keeps what did not work out in the record when let go of, and closes at once with nothing running", async () => {
    const { redraws, asked, notify, saved } = setup();
    const running = redraws.redraw("figure");
    const { finish } = await asked();
    redraws.detach();
    finish({ status: "failed" });
    await running;
    expect(saved.at(-1)).toMatchObject({ kind: "draw" });
    expect(saved.at(-1)!.redraw).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();

    const idle = setup();
    idle.redraws.detach();
    expect(idle.redraws.canDraw("figure")).toBe(false);
  });
});

describe("redrawing on after the document is closed", () => {
  const PAPER = "/工作区/期中卷.chalklee";
  const listen = () => {
    const events: FigureBackgroundEvent[] = [];
    return { events, stop: onFigureBackground(event => { events.push(event); }) };
  };

  it("goes on, shows in the document opened again, and waits there to be checked", async () => {
    const heard = listen(), saved: FigureStep[] = [];
    const closed = setup(null, saved, [], { paper: PAPER });
    const running = closed.redraws.redraw("figure");
    const { finish } = await closed.asked();
    const released = vi.fn();
    closed.redraws.detach(released);
    expect(heard.events).toMatchObject([{ kind: "left", path: PAPER, count: 1 }]);
    expect([closed.api.cancel.mock.calls.length, released.mock.calls.length]).toEqual([0, 0]);

    const opened = setup(null, saved, [], { paper: PAPER });
    await opened.redraws.restore();
    expect(opened.redraws.state("figure").running).toBe("redraw");
    expect([opened.redraws.status("figure"), opened.redraws.canDraw("figure"), opened.redraws.activity().running]).toEqual(["running", false, 1]);
    expect(opened.redraws.busy()).toBe(true);

    finish(done(drawn("M0")));
    await running;
    expect(opened.redraws.state("figure").running).toBeNull();
    expect([opened.redraws.status("figure"), opened.redraws.activity()]).toEqual(["review", { running: 0, pending: 1 }]);
    expect([opened.current(), opened.redraws.busy(), opened.redraws.canDraw("figure")]).toEqual([null, false, true]);
    expect(released).toHaveBeenCalledOnce();
    expect(heard.events.at(-1)).toMatchObject({ kind: "done", path: PAPER, drawn: 1, failed: 0 });
    opened.redraws.dispose();
    heard.stop();
  });

  it("finishes what was in line, and stops it all from the document opened again", async () => {
    const heard = listen(), saved: FigureStep[] = [];
    const closed = setup(null, saved, ["b", "c"], { paper: PAPER });
    closed.redraws.drawAll(["figure", "b", "c"]);
    const first = await closed.asked();
    closed.redraws.detach();
    first.finish(done(drawn("M0")));
    // What waited in line is still drawn for the closed document.
    await vi.waitFor(() => expect(closed.api.redraw.mock.calls).toHaveLength(3));

    const opened = setup(null, saved, ["b", "c"], { paper: PAPER });
    expect(opened.redraws.batch()).toMatchObject({ total: 3, done: 1, running: true });
    expect(opened.redraws.canDraw("b")).toBe(false);
    opened.redraws.stopAll();
    await vi.waitFor(() => expect(heard.events.at(-1)).toMatchObject({ kind: "done", drawn: 1, failed: 0 }));
    expect(closed.api.cancel).toHaveBeenCalledTimes(2);
    expect([opened.redraws.batch(), opened.redraws.busy()]).toEqual([null, false]);
    opened.redraws.dispose();
    heard.stop();
  });

  it("lists the pictures drawn one by one, here or for the closed copy, but not those of a whole-document redraw", async () => {
    const saved: FigureStep[] = [];
    const closed = setup(null, saved, ["b"], { paper: PAPER });
    const running = closed.redraws.redraw("figure");
    const { finish } = await closed.asked();
    expect(closed.redraws.drawingNow()).toEqual(["figure"]);
    closed.redraws.detach();
    const opened = setup(null, saved, ["b"], { paper: PAPER });
    opened.redraws.drawAll(["b"]);
    expect(opened.redraws.drawingNow()).toEqual(["figure"]);
    opened.redraws.stopAll();
    finish(done(drawn("M0")));
    await running;
    expect(opened.redraws.drawingNow()).toEqual([]);
    opened.redraws.dispose();
  });

  it("is given up when the window says so, as when the workspace changes", async () => {
    const heard = listen();
    const closed = setup(null, [], [], { paper: PAPER });
    const running = closed.redraws.redraw("figure");
    const { request } = await closed.asked();
    closed.redraws.detach();
    const [left] = heard.events;
    left!.stop();
    await running;
    expect(closed.api.cancel).toHaveBeenCalledWith(request.id);
    expect(heard.events.at(-1)).toMatchObject({ kind: "done", drawn: 0, failed: 0 });
    heard.stop();
  });

  it("tells the window nothing for a paper that asks not to, such as a question bank card", async () => {
    const heard = listen(), saved: FigureStep[] = [];
    const card = setup(null, saved, [], { paper: PAPER, tells: false });
    const running = card.redraws.redraw("figure");
    const { finish } = await card.asked();
    card.redraws.detach();
    // The document open meanwhile still shows it being drawn, and then waiting to be checked.
    const opened = setup(null, saved, [], { paper: PAPER });
    expect(opened.redraws.status("figure")).toBe("running");
    finish(done(drawn("M0")));
    await running;
    await opened.redraws.restore();
    expect([heard.events, opened.redraws.status("figure")]).toEqual([[], "review"]);
    opened.redraws.dispose();
    heard.stop();
  });
});

describe("stopping a drawing", () => {
  it("does not take a drawing that comes back just as it is stopped", async () => {
    const { redraws, asked, current, saved } = setup();
    const running = redraws.redraw("figure");
    const { finish } = await asked();
    finish(done(drawn("M0")));
    redraws.stop("figure");
    await running;
    expect([current(), saved, redraws.state("figure").running]).toEqual([null, [], null]);
  });
});

describe("drawing the pictures of a document", () => {
  const IDS = ["figure", "b", "c", "d"];
  const many = () => setup(null, [], IDS.slice(1));
  /** Answers the requests as they come, with a drawing named after the picture's turn unless told otherwise. */
  const answer = async ({ asked }: ReturnType<typeof setup>, ...results: FigureRedrawResult[]) => { for (const result of results) (await asked()).finish(result); };
  const finished = (redraws: FigureRedraws) => vi.waitFor(() => expect(redraws.batch()?.running).toBe(false));

  it("leaves the originals on the page until a drawing is used, two at a time", async () => {
    const made = many(), { redraws, api, current, view } = made, before = view.state.doc;
    redraws.drawAll(IDS);
    expect(IDS.map(id => redraws.state(id).waiting)).toEqual([false, false, true, true]);
    await vi.waitFor(() => expect(api.redraw).toHaveBeenCalledTimes(2));
    expect(redraws.batch()).toEqual({ total: 4, done: 0, running: true });
    await answer(made, done(drawn("A")), done(drawn("B")), { status: "unsupported", kind: "照片" }, { status: "failed" });
    await finished(redraws);
    expect(view.state.doc).toBe(before);
    expect([IDS.map(id => redraws.status(id)), redraws.batch()]).toEqual([["review", "review", "failed", "failed"], { total: 4, done: 4, running: false }]);
    expect([redraws.state("c").problem, made.notify.mock.calls.length, redraws.openId]).toEqual([expect.stringContaining("（照片）不容易画准"), 0, null]);

    expect([redraws.drawing("figure"), redraws.drawing("c")]).toEqual([{ redraw: drawn("A"), used: false }, null]);
    expect(redraws.use("figure")).toBe(true);
    expect([current(), redraws.status("figure"), redraws.use("figure")]).toEqual([drawn("A"), "used", false]);
    expect(redraws.keepOriginal("b")).toBe(true);
    expect([current("b"), redraws.status("b"), redraws.keepOriginal("b")]).toEqual([null, "original", false]);
    await redraws.bringBack("b");
    expect(current("b")).toEqual(drawn("B"));
  });

  it("counts what could not be drawn until it is, and tells when that is all there is", async () => {
    const made = many(), { redraws, notify } = made;
    redraws.drawAll(["figure", "b"]);
    await answer(made, done(drawn("A")), { status: "failed" });
    await finished(redraws);
    expect([redraws.failedCount(), redraws.pendingCount(), notify.mock.calls.length]).toEqual([1, 1, 0]);
    redraws.drawAll(["b"]);
    await answer(made, done(drawn("B")));
    await finished(redraws);
    expect([redraws.failedCount(), redraws.pendingCount()]).toEqual([0, 2]);

    const none = many();
    none.redraws.drawAll(["figure", "b"]);
    await answer(none, { status: "unsupported", kind: "照片" }, { status: "failed" });
    await finished(none.redraws);
    expect(none.notify.mock.calls).toEqual([[expect.stringContaining("2 张题图没有画成")]]);
  });

  it("goes from one that waits to the next, around to the start", async () => {
    const made = many(), { redraws } = made;
    redraws.drawAll(["figure", "c"]);
    await answer(made, done(drawn("A")), done(drawn("C")));
    await finished(redraws);
    expect([redraws.nextPending("figure"), redraws.nextPending("b"), redraws.nextPending("d"), redraws.nextPending("c")]).toEqual(["c", "c", "figure", "figure"]);
    redraws.use("c");
    expect([redraws.nextPending("c"), redraws.nextPending("figure")]).toEqual(["figure", null]);
  });

  it("changes a drawing that waits, back and forth as well, without touching the page", async () => {
    const made = many(), { redraws, view, revise, saved } = made, before = view.state.doc;
    redraws.drawAll(["figure"]);
    await answer(made, done(drawn("A")));
    await finished(redraws);
    const request = await revise("改成 B", drawn("B"));
    expect([request.revise!.redraw, redraws.drawing("figure"), redraws.state("figure").change?.text]).toEqual([drawn("A"), { redraw: drawn("B"), used: false }, "已修改，请对照原图"]);
    redraws.undo("figure");
    expect(redraws.drawing("figure")).toEqual({ redraw: drawn("A"), used: false });
    redraws.redo("figure");
    expect(redraws.drawing("figure")!.redraw).toEqual(drawn("B"));
    expect((await revise("再改", drawn("C"))).revise!.earlier).toMatchObject([{ said: "改成 B", outcome: "kept" }]);

    const again = redraws.redraw("figure");
    await answer(made, done(drawn("N")));
    await again;
    expect([redraws.drawing("figure"), redraws.status("figure")]).toEqual([{ redraw: drawn("N"), used: false }, "review"]);
    redraws.undo("figure");
    expect(redraws.drawing("figure")!.redraw).toEqual(drawn("C"));
    expect(view.state.doc).toBe(before);
    redraws.use("figure");
    expect(made.current()).toEqual(drawn("C"));
    expect(saved.map(step => [step.kind, step.redraw?.tikz])).toEqual([["draw", "\\draw A;"], ["revise", "\\draw B;"], ["revise", "\\draw C;"], ["draw", "\\draw N;"]]);
  });

  it("still has what waits after the document is opened again", async () => {
    const first = many();
    first.redraws.drawAll(["figure"]);
    await answer(first, done(drawn("A")));
    await finished(first.redraws);
    const second = setup(null, first.saved, ["b"]);
    expect([second.redraws.drawing("figure"), second.redraws.pendingCount()]).toEqual([null, 0]);
    // Without a picture being opened, and reading only those that have something to read.
    await second.redraws.restore();
    expect([second.redraws.pendingCount(), second.api.readSteps.mock.calls]).toEqual([1, [["figure"]]]);
    expect([second.redraws.status("figure"), second.redraws.drawing("figure")]).toEqual(["review", { redraw: drawn("A"), used: false }]);
  });

  it("stops what is drawn and what is in line, and keeps what is done", async () => {
    const made = many(), { redraws, api, notify } = made;
    redraws.drawAll(IDS);
    await answer(made, done(drawn("A")));
    await vi.waitFor(() => expect(redraws.status("figure")).toBe("review"));
    await vi.waitFor(() => expect(api.redraw.mock.calls).toHaveLength(3));
    redraws.stopAll();
    await finished(redraws);
    expect([IDS.map(id => redraws.status(id)), IDS.map(id => redraws.state(id).waiting)]).toEqual([["review", "none", "none", "none"], [false, false, false, false]]);
    expect([redraws.batch(), notify.mock.calls.length]).toEqual([{ total: 3, done: 3, running: false }, 0]);
    redraws.drawAll(["d"]);
    expect(redraws.batch()).toEqual({ total: 1, done: 0, running: true });
  });

  it("offers all the pictures asked for together to an outside app at once, without a model service", async () => {
    const handOff = vi.fn();
    const made = setup(null, [], IDS.slice(1), { handOff }), { redraws, api, asked, notify } = made;
    redraws.drawAll(IDS);
    (await asked()).finish({ status: "no-model" });
    await finished(redraws);
    expect(api.redraw).toHaveBeenCalledTimes(2);
    expect(handOff.mock.calls).toEqual([[{ figures: IDS.map(imageId => ({ imageId, question: null })) }]]);
    expect([notify.mock.calls.length, redraws.failedCount(), IDS.some(id => redraws.state(id).waiting || redraws.state(id).running)]).toEqual([0, 0, false]);
  });

  it("asks for no more once the service fails, and says so once", async () => {
    const made = many(), { redraws, api, asked, notify } = made;
    redraws.drawAll(IDS);
    (await asked()).fail(new Error("余额不足"));
    await finished(redraws);
    expect(api.redraw).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls).toEqual([[expect.stringMatching(/^已停止重画其余的图。.*余额不足/)]]);
    expect(IDS.map(id => redraws.status(id))).not.toContain("running");
  });

  it("draws a picture once only, and nothing once the document is closed", async () => {
    const { redraws, api } = many();
    redraws.drawAll(["figure", "figure", "b", "c"]);
    redraws.drawAll(["c"]);
    expect(redraws.batch()!.total).toBe(3);
    await vi.waitFor(() => expect(api.redraw).toHaveBeenCalledTimes(2));
    redraws.dispose();
    await new Promise(resolve => setTimeout(resolve, 20));
    redraws.drawAll(["d"]);
    expect(api.redraw).toHaveBeenCalledTimes(2);
  });

  it("keeps decided pictures in the open review pass so the teacher can step back and change their mind, then drops them once closed", async () => {
    const made = many(), { redraws, current } = made;
    redraws.drawAll(["figure", "b", "c"]);
    await answer(made, done(drawn("A")), done(drawn("B")), done(drawn("C")));
    await finished(redraws);

    redraws.reviewNext();
    expect([redraws.openId, redraws.reviewList()]).toEqual(["figure", ["figure", "b", "c"]]);
    expect(redraws.use("figure")).toBe(true);
    expect(redraws.nextReviewPending("figure")).toBe("b");
    redraws.open("b");
    expect(redraws.keepOriginal("b")).toBe(true);
    expect([redraws.status("b"), redraws.drawing("b"), redraws.compared("b")]).toEqual(["original", null, { redraw: drawn("B"), status: "original" }]);
    expect([redraws.reviewList(), redraws.nextReviewPending("b")]).toEqual([["figure", "b", "c"], "c"]);

    // Stepping back to an already-decided picture stays in the same pass and lets the teacher reverse the decision.
    redraws.open("b");
    await redraws.bringBack("b");
    expect([current("b"), redraws.status("b"), redraws.openId, redraws.reviewList()]).toEqual([drawn("B"), "used", "b", ["figure", "b", "c"]]);
    redraws.open("figure");
    await redraws.restoreOriginal("figure", true);
    expect([current("figure"), redraws.compared("figure"), redraws.openId, redraws.reviewList()]).toEqual([null, { redraw: drawn("A"), status: "original" }, "figure", ["figure", "b", "c"]]);
    expect(redraws.nextReviewPending("figure")).toBe("c");

    // Closing ends the pass; starting again only includes pictures still waiting.
    redraws.close();
    expect(redraws.reviewList()).toEqual([]);
    redraws.reviewNext();
    expect([redraws.openId, redraws.reviewList()]).toEqual(["c", ["c"]]);
  });

  it("appends newly finished drawings to the end of an open review pass without shifting earlier items", async () => {
    const made = many(), { redraws } = made;
    redraws.drawAll(["figure", "b", "c"]);
    await answer(made, done(drawn("A")), done(drawn("B")));
    await vi.waitFor(() => expect(redraws.pendingCount()).toBe(2));
    redraws.reviewNext();
    redraws.open("b");
    expect(redraws.reviewList()).toEqual(["figure", "b"]);
    await answer(made, done(drawn("C")));
    await finished(redraws);
    expect([redraws.openId, redraws.reviewList()]).toEqual(["b", ["figure", "b", "c"]]);
  });

  it("lets a kept-original drawing be revised, redrawn or stepped through while keeping the original on the page", async () => {
    const made = many(), { redraws, current, revise } = made;
    redraws.drawAll(["figure"]);
    await answer(made, done(drawn("A")));
    await finished(redraws);
    await revise("改成 B", drawn("B"));
    expect(redraws.keepOriginal("figure")).toBe(true);
    redraws.open("figure");
    expect(redraws.compared("figure")).toEqual({ redraw: drawn("B"), status: "original" });

    // Stepping back in history on a kept-original preview brings back the version being looked at.
    redraws.undo("figure");
    expect(redraws.compared("figure")).toEqual({ redraw: drawn("A"), status: "original" });
    await redraws.bringBack("figure");
    expect(current("figure")).toEqual(drawn("A"));

    await redraws.restoreOriginal("figure", true);
    expect(redraws.compared("figure")).toEqual({ redraw: drawn("A"), status: "original" });
    await revise("改成 C", drawn("C"));
    expect([current("figure"), redraws.status("figure"), redraws.compared("figure")]).toEqual([null, "review", { redraw: drawn("C"), status: "review" }]);

    expect(redraws.keepOriginal("figure")).toBe(true);
    const again = redraws.redraw("figure");
    await answer(made, done(drawn("D")));
    await again;
    expect([current("figure"), redraws.status("figure"), redraws.compared("figure")]).toEqual([null, "review", { redraw: drawn("D"), status: "review" }]);
  });
});

describe("what an AI does with the pictures", () => {
  const keep = (mark: string, rest: Partial<Extract<FigureAgentRequest, { operation: "keep" }>> = {}): FigureAgentRequest =>
    ({ operation: "keep", imageId: "figure", assetId: "asset", redraw: drawn(mark), before: null, changed: null, ...rest });

  it("sees the pictures with what was done to them, and one with its original and its drawing", async () => {
    const { redraws } = setup(null, [{ id: "s", assetId: "asset", at: 1, kind: "draw", from: null, redraw: drawn("A"), waits: true }], ["b"]);
    expect(await answerFigures(redraws, { operation: "list" })).toEqual([{ imageId: "figure", status: "review", question: "" }, { imageId: "b", status: "none", question: "" }]);
    const { original, drawing, ...look } = await answerFigures(redraws, { operation: "look", imageId: "figure" }) as FigureAgentLook;
    expect(look).toEqual({ imageId: "figure", status: "review", question: "", assetId: "asset", size: { width: 400, height: 300 }, widthPt: 200, earlier: [] });
    expect([original, drawing]).toEqual(["png:blob:origi", { redraw: drawn("A"), used: false, current: "png:data:image", difference: "png:difference" }]);
    expect(await answerFigures(redraws, { operation: "look", imageId: "b" })).not.toHaveProperty("drawing");
    await expect(answerFigures(redraws, { operation: "look", imageId: "none" })).rejects.toThrow("没有这张题图");
  });

  it("says which question a picture is in, also when that has several", async () => {
    const part = (type: string, content: unknown[]) => ({ type, content });
    const question = { type: "question", attrs: { id: "q" }, content: [part("questionStem", [paragraph("p", "如图，已知△ABC"), image("figure"), image("b")])] };
    const made = setup();
    const doc = schema.nodeFromJSON({ type: "doc", content: [question] });
    made.view.state = EditorState.create({ schema, doc });
    expect((await made.redraws.items()).map(item => item.question)).toEqual(["如图，已知△ABC", "如图，已知△ABC"]);
  });

  it("has its drawing wait for the teacher, who can use it, change it or turn it down", async () => {
    const { redraws, view, current, revise, saved } = setup(), before = view.state.doc;
    expect(await answerFigures(redraws, keep("A"))).toMatchObject({ status: "review", drawing: { redraw: drawn("A"), used: false } });
    await answerFigures(redraws, keep("B", { before: drawn("A").tikz }));
    await revise("改成 C", drawn("C"));
    expect(await answerFigures(redraws, { operation: "look", imageId: "figure" })).toMatchObject({ earlier: [{ said: "改成 C", outcome: "kept" }] });
    expect([view.state.doc, saved.map(step => [step.kind, step.waits])]).toEqual([before, [["draw", true], ["draw", true], ["revise", true]]]);
    expect(await answerFigures(redraws, { operation: "decide", imageId: "figure", use: true })).toMatchObject({ status: "used" });
    expect(current()).toEqual(drawn("C"));
    await expect(answerFigures(redraws, { operation: "decide", imageId: "figure", use: false })).rejects.toThrow("没有待核对");
  });

  it("changes a drawing on the page there, as one step the panel can take back", async () => {
    const { redraws, current } = setup(drawn("M0"));
    await answerFigures(redraws, keep("M1", { before: drawn("M0").tikz, said: "改成 M1", changed: "<svg/>" }));
    expect([current(), redraws.status("figure"), redraws.state("figure").change]).toEqual([drawn("M1"), "used", { svg: drawn("M1").svg, shown: "<svg/>", text: "已修改，请对照原图" }]);
    redraws.undo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("M0"), "已撤销“改成 M1”"]);
  });

  it("takes nothing for a picture that is another one by now, was changed meanwhile, is being drawn or cannot be changed", async () => {
    const { editor, redraws, current, asked, saved } = setup(drawn("M0"));
    await expect(answerFigures(redraws, keep("X", { assetId: "other", before: drawn("M0").tikz }))).rejects.toThrow("改过了");
    await expect(answerFigures(redraws, keep("X"))).rejects.toThrow("改过了");
    const running = redraws.revise("figure", "改", null);
    await expect(answerFigures(redraws, keep("X", { before: drawn("M0").tikz }))).rejects.toThrow("正在重画");
    (await asked()).finish({ status: "failed" });
    await running;
    editor.isEditable = false;
    await expect(answerFigures(redraws, keep("X", { before: drawn("M0").tikz }))).rejects.toThrow("暂时不能修改");
    expect([current(), saved.some(step => step.redraw?.tikz === drawn("X").tikz)]).toEqual([drawn("M0"), false]);
  });

  it("starts the pictures that were not drawn yet unless told which, and stops them", async () => {
    const { redraws, api } = setup(null, [{ id: "s", assetId: "asset", at: 1, kind: "draw", from: null, redraw: drawn("A"), waits: true }], ["b", "c"]);
    expect(await answerFigures(redraws, { operation: "start" })).toEqual({ total: 2, done: 0 });
    await vi.waitFor(() => expect(api.redraw).toHaveBeenCalledTimes(2));
    await expect(answerFigures(redraws, { operation: "start" })).rejects.toThrow("没有还没重画的题图");
    await expect(answerFigures(redraws, { operation: "start", imageIds: ["b"] })).rejects.toThrow("正在重画");
    await expect(answerFigures(redraws, { operation: "start", imageIds: ["figure", "none"] })).rejects.toThrow("没有其中的题图");
    await answerFigures(redraws, { operation: "stop" });
    await vi.waitFor(() => expect(redraws.batch()?.running).toBe(false));
    expect(["b", "c"].map(id => redraws.status(id))).toEqual(["none", "none"]);
  });

  it("opens a blank drawing to work on by hand without a model, and uses what was drawn at once", async () => {
    const { redraws, current, saved, api, view } = setup(), before = view.state.doc;
    await redraws.drawByHand("figure");
    const blank = redraws.draft("figure")!;
    expect([redraws.editing(), redraws.openId, current(), api.redraw.mock.calls.length, chalkLeeRedrawIssues(blank)]).toEqual([true, "figure", null, 0, []]);
    expect(blank.tikz).toContain("\\path (0,0) rectangle (12,-9);");
    expect([blank.fontSizePt, blank.lineScale! > 1, blank.spacingScale! > 1]).toEqual([13.7, true, true]);
    const written = blank.tikz.replace("\\end{tikzpicture}", "\\draw (1,-8) -- (10,-8);\n\\end{tikzpicture}");
    await redraws.change("figure", blank, written, "画一条线");
    expect([current()?.tikz, redraws.draft("figure"), redraws.status("figure"), saved.map(step => [step.kind, step.waits]), view.state.doc.eq(before)]).toEqual([written, null, "used", [["draw", undefined]], false]);
    redraws.endEdit();
    expect([redraws.editing(), redraws.openId, redraws.status("figure")]).toEqual([false, "figure", "used"]);
  });

  it("closes a blank drawing left untouched without writing anything down", async () => {
    const { redraws, current, saved, view } = setup(), before = view.state.doc;
    await redraws.drawByHand("figure");
    expect(redraws.draft("figure")).not.toBeNull();
    redraws.endEdit();
    expect([redraws.draft("figure"), redraws.editing(), redraws.openId, view.state.doc.eq(before), saved.length, current()]).toEqual([null, false, null, true, 0, null]);
  });
});

const tikz = (body: string) => `\\begin{tikzpicture}${body}\\end{tikzpicture}`;

describe("changing the look of all drawings", () => {
  const size = { width: 400, height: 300 }, free = figureFromSource(tikz("\\draw (0,0)--(8,6);\\draw (0,6)--(1,6);\\node at (7,1) {$A$};"), size, 200, null).redraw;
  const tight = figureFromSource(tikz("\\draw (0,0) rectangle (8,6);\\draw (3.8,2) rectangle (4.3,3);\\node at (4.05,2.5) {$A$};"), size, 200, null).redraw;
  const waiting = (redraw: ChalkLeeImageRedraw): FigureStep[] => [{ id: "s", assetId: "asset", at: 1, kind: "draw", from: null, redraw, waits: true }];

  it("is one step on the page that also can be taken back for each picture, and keeps sources as they are", async () => {
    const { redraws, view, current, saved } = setup(free, [], ["b"]);
    view.dispatch(view.state.tr.setNodeAttribute(findFigure(view.state.doc, "b")!.position, "redraw", { ...free, lineScale: 2 }));
    const before = view.state.doc, dispatch = vi.spyOn(view, "dispatch");
    expect(await answerFigures(redraws, { operation: "style", lines: 1.2, text: 1.1, said: "线粗一点，字大一点" })).toEqual({ changed: 2, unchanged: 0, crowded: 0, busy: 0 });
    expect(dispatch.mock.calls.filter(([transaction]) => transaction.docChanged)).toHaveLength(1);
    const now = current()!;
    expect([now.tikz, now.lineScale! / (free.lineScale ?? 1), now.fontSizePt! / (free.fontSizePt ?? 10.5)]).toEqual([free.tikz, expect.closeTo(1.2, 1), expect.closeTo(1.1, 1)]);
    expect([current("b")!.lineScale, chalkLeeRedrawIssues(now), saved.at(-1)!.said]).toEqual([2.4, [], "线粗一点，字大一点"]);
    redraws.undo("figure");
    expect([current(), current("b")!.lineScale, view.state.doc.eq(before)]).toEqual([free, 2.4, false]);
  });

  it("leaves the page alone for drawings that wait, text that would touch more, and what is as large as it may be", async () => {
    const made = setup(null, waiting(tight)), page = made.view.state.doc;
    expect(await made.redraws.restyle(1, 1.6, "字大一点")).toEqual({ changed: 0, unchanged: 1, crowded: 1, busy: 0 });
    expect(await made.redraws.restyle(1.3, 1, "线粗一点")).toEqual({ changed: 1, unchanged: 0, crowded: 0, busy: 0 });
    expect([made.redraws.drawing("figure"), made.view.state.doc]).toMatchObject([{ used: false }, page]);
    expect(made.redraws.drawing("figure")!.redraw.lineScale).toBeGreaterThan(tight.lineScale ?? 1);
    const most = setup({ ...free, lineScale: CHALKLEE_REDRAW_SCALES[1] });
    expect(await most.redraws.restyle(1.2, 1, "线粗一点")).toMatchObject({ changed: 0, unchanged: 1 });
    most.editor.isEditable = false;
    await expect(most.redraws.restyle(0.8, 1, "线细一点")).rejects.toThrow("不能修改");
  });

  it("passes over a picture that is being drawn", async () => {
    const { redraws, asked } = setup(free), running = redraws.revise("figure", "改", null), { finish } = await asked();
    expect(await redraws.restyle(1.2, 1, "线粗一点")).toEqual({ changed: 0, unchanged: 0, crowded: 0, busy: 1 });
    finish({ status: "failed" });
    await running;
  });
});

describe("changing a drawing by hand", () => {
  const before = figureFromSource(tikz("\\draw (0,0)--(8,6);\\draw (0,6)--(8,0);\\node at (4,3) {$A$};"), { width: 400, height: 300 }, 200, null).redraw;

  it("takes the source as it is, in the same frame and look, as one step to take back", async () => {
    const { redraws, current, saved } = setup(before), after = before.tikz.replace("\\draw (0,6)--(8,0);", "");
    await redraws.change("figure", before, after, "删除一处");
    const now = current()!;
    // The letter on the line is where the teacher left it.
    expect([now.tikz, now.lineScale, now.fontSizePt, now.svg.slice(0, 120).match(/(?:width|height)="\d+"/g)]).toEqual([after, before.lineScale, before.fontSizePt, ['width="400"', 'height="300"']]);
    // The teacher knows what they did, so it is not shown in red and blue.
    expect([redraws.state("figure").change, saved.at(-1)]).toMatchObject([null, { kind: "revise", said: "删除一处", redraw: { tikz: after } }]);
    redraws.undo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([before, "已撤销“删除一处”"]);
  });

  it("leaves the page alone while the drawing waits, and takes nothing that is old, looks the same or cannot be drawn", async () => {
    const { redraws, view } = setup(null, [{ id: "s", assetId: "asset", at: 1, kind: "draw", from: null, redraw: before, waits: true }]), page = view.state.doc;
    await redraws.load("figure");
    const after = before.tikz.replace("$A$", "$B$");
    await redraws.change("figure", before, after, "改字");
    expect([redraws.drawing("figure"), view.state.doc]).toMatchObject([{ redraw: { tikz: after }, used: false }, page]);
    await expect(redraws.change("figure", before, before.tikz.replace("$A$", "$C$"), "改字")).rejects.toThrow("改过了");
    const now = redraws.drawing("figure")!.redraw;
    // Changes that cancel each other out leave nothing to write down.
    await redraws.change("figure", now, `${now.tikz} `, "改字");
    await expect(redraws.change("figure", now, "\\draw", "改字")).rejects.toThrow();
    expect(redraws.drawing("figure")!.redraw).toBe(now);
  });
});

describe("changing a redrawn picture", () => {
  it("sends what was said with the marked picture, and keeps what it did for taking back", async () => {
    const { redraws, asked, current, type, text } = setup(drawn("M0"));
    const running = redraws.revise("figure", "把 D 改成 E", { on: "current", area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } });
    const { request, finish } = await asked();
    expect(request.original).not.toContain("marked");
    expect(request.revise).toMatchObject({ redraw: drawn("M0"), said: "把 D 改成 E", marked: true, current: expect.stringContaining("marked") });
    finish(done(drawn("M1"), { changed: "<svg/>" }));
    expect(await running).toBe(true);
    expect(current()).toEqual(drawn("M1"));
    expect(redraws.state("figure").change).toEqual({ svg: drawn("M1").svg, shown: "<svg/>", text: "已修改，请对照原图" });
    // Only the picture goes back, not what was typed after it. Its drawing from before there were steps counts as well.
    type("后来写的");
    redraws.undo("figure");
    expect([current(), text(), redraws.state("figure").change?.text]).toEqual([drawn("M0"), "后来写的正文", "已撤销“把 D 改成 E”"]);
  });

  it("keeps the drawing when it cannot be changed, with the reason beside it", async () => {
    const { redraws, asked, current, notify } = setup(drawn("M0"));
    const running = redraws.revise("figure", "改", null);
    (await asked()).finish({ status: "failed" });
    expect(await running).toBe(false);
    expect([current(), notify.mock.calls.length]).toEqual([drawn("M0"), 0]);
    expect(redraws.state("figure").problem).toContain("图没有变");
  });

  it("restores the original, which can be undone", async () => {
    const { redraws, current, run } = setup(drawn("M0"));
    redraws.open("figure");
    await redraws.restoreOriginal("figure");
    expect([current(), redraws.openId]).toEqual([null, null]);
    run(undo);
    expect(current()).toEqual(drawn("M0"));
  });
});

describe("going over what was done", () => {
  const around = (redraws: FigureRedraws) => { const { earlier, later } = redraws.around("figure"); return [earlier?.redraw ?? null, later?.redraw ?? null]; };

  it("goes back and forward step by step, also after a change that did not work out", async () => {
    const { redraws, current, revise, redrawAnew } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    await revise("二", drawn("M2"));
    await revise("三", null);
    expect(around(redraws)).toEqual([drawn("M1"), null]);
    redraws.undo("figure");
    redraws.undo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("M0"), "已撤销“一”"]);
    // The first drawing stays; the original has its own button.
    redraws.undo("figure");
    expect([current(), ...around(redraws)]).toEqual([drawn("M0"), null, drawn("M1")]);
    redraws.redo("figure");
    redraws.redo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("M2"), "已重做“二”"]);
    redraws.redo("figure");
    expect(current()).toEqual(drawn("M2"));
  });

  it("keeps its place when a drawing comes out the same as an earlier one", async () => {
    const { redraws, current, revise, redrawAnew } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    redraws.undo("figure");
    await revise("二", drawn("M2"));
    await revise("改回去", drawn("M0"));
    expect(around(redraws)).toEqual([drawn("M2"), null]);
    redraws.undo("figure");
    redraws.undo("figure");
    expect([current(), ...around(redraws)]).toEqual([drawn("M0"), null, drawn("M2")]);
  });

  it("follows undoing in the document, and works on a drawing it does not know", async () => {
    const { view, redraws, current, revise, redrawAnew, run } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    run(undo);
    expect([current(), ...around(redraws)]).toEqual([drawn("M0"), null, drawn("M1")]);
    redraws.redo("figure");
    run(undo);
    expect(current()).toEqual(drawn("M0"));

    view.dispatch(view.state.tr.setNodeAttribute(findFigure(view.state.doc, "figure")!.position, "redraw", drawn("M9")));
    expect(around(redraws)).toEqual([null, null]);
    await revise("九", drawn("M10"));
    expect(around(redraws)).toEqual([drawn("M9"), null]);
  });

  it("tells the model what was asked for before, and what came of it", async () => {
    const { redraws, revise, redrawAnew } = setup();
    await redrawAnew(done(drawn("M0")));
    expect((await revise("往左一点", drawn("M1"))).revise!.earlier).toEqual([]);
    await revise("加粗", drawn("M2"));
    redraws.undo("figure");
    await revise("听不懂", null);
    expect((await revise("再往左一点", drawn("M3"))).revise).toMatchObject({
      redraw: drawn("M1"),
      earlier: [
        { said: "往左一点", outcome: "kept", removed: "\\draw M0;", added: "\\draw M1;" },
        { said: "加粗", outcome: "undone", removed: "\\draw M1;", added: "\\draw M2;" },
        { said: "听不懂", outcome: "failed" }
      ]
    });
  });

  it("goes on where it was after the document is opened again", async () => {
    const first = setup();
    await first.redrawAnew(done(drawn("M0")));
    await first.revise("往左一点", drawn("M1"));
    expect(first.saved.map(step => [step.kind, step.said, step.redraw])).toEqual([["draw", undefined, drawn("M0")], ["revise", "往左一点", drawn("M1")]]);
    first.redraws.dispose();

    const again = setup(drawn("M1"), first.saved);
    again.redraws.open("figure");
    again.redraws.open("figure");
    await vi.waitFor(() => expect(around(again.redraws)).toEqual([drawn("M0"), null]));
    expect(again.api.readSteps).toHaveBeenCalledTimes(1);
    expect((await again.revise("再往左一点", drawn("M2"))).revise!.earlier).toMatchObject([{ said: "往左一点", outcome: "kept" }]);
    again.redraws.undo("figure");
    again.redraws.undo("figure");
    expect(again.current()).toEqual(drawn("M0"));
  });

  it("knows what was done before even when a change is the first thing asked for", async () => {
    const first = setup();
    await first.redrawAnew(done(drawn("M0")));
    await first.revise("往左一点", drawn("M1"));
    const again = setup(drawn("M1"));
    again.api.readSteps.mockImplementation(async () => { await new Promise(resolve => setTimeout(resolve, 20)); return first.saved; });
    expect((await again.revise("再往左一点", drawn("M2"))).revise!.earlier).toMatchObject([{ said: "往左一点", outcome: "kept" }]);
    expect(again.saved.map(step => step.from)).toEqual([first.saved[1].id]);
  });

  it("draws another one from the original, which can be taken back, or says beside the picture why not", async () => {
    const { redraws, current, notify, revise, redrawAnew } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    await redrawAnew(done(drawn("N0")));
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("N0"), "已重新画，请对照原图"]);
    expect((await revise("二", drawn("N1"))).revise!.earlier).toEqual([]);
    redraws.undo("figure");
    redraws.undo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("M1"), "已换回上一张"]);
    redraws.redo("figure");
    expect([current(), redraws.state("figure").change?.text]).toEqual([drawn("N0"), "已换回重新画的图"]);

    for (const [result, message] of [[{ status: "failed" }, "没有画成，图没有变"], [{ status: "unsupported", kind: "地图" }, "（地图）不容易画准，图没有变"]] as const) {
      await redrawAnew(result);
      expect([current(), redraws.state("figure").problem]).toEqual([drawn("N0"), expect.stringContaining(message)]);
    }
    expect(notify).not.toHaveBeenCalled();
  });

  it("brings back the drawing the original took the place of, without drawing it anew", async () => {
    const { redraws, current, api, revise, redrawAnew, saved } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    redraws.undo("figure");
    await redraws.restoreOriginal("figure");
    expect([current(), redraws.openId]).toEqual([null, null]);

    const again = setup(null, saved);
    await again.redraws.bringBack("figure");
    expect([again.current(), again.redraws.openId, again.api.redraw.mock.calls.length]).toEqual([drawn("M0"), "figure", 0]);
    expect(around(again.redraws)).toEqual([null, drawn("M1")]);
    expect(api.redraw.mock.calls).toHaveLength(2);
    // Asked for once more, it does not move the drawing that is shown by now.
    await again.redraws.bringBack("figure");
    again.redraws.redo("figure");
    again.redraws.undo("figure");
    await again.redraws.bringBack("figure");
    expect(again.current()).toEqual(drawn("M0"));
    again.run(undo);
    expect(again.current()).toEqual(drawn("M1"));

    const none = setup();
    await none.redraws.bringBack("figure");
    expect([none.current(), none.redraws.openId]).toEqual([null, null]);
  });

  it("starts afresh when another picture takes its place", async () => {
    const { view, redraws, current, revise, redrawAnew } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    const at = findFigure(view.state.doc, "figure")!.position;
    view.dispatch(view.state.tr.setNodeAttribute(at, "assetId", "another").setNodeAttribute(at, "redraw", null));
    await redraws.bringBack("figure");
    expect([current(), ...around(redraws)]).toEqual([null, null, null]);
  });

  it("leaves the picture alone while it is being changed or the document is locked", async () => {
    const { editor, redraws, asked, current, revise, redrawAnew, saved } = setup();
    await redrawAnew(done(drawn("M0")));
    await revise("一", drawn("M1"));
    const tries = async () => { redraws.undo("figure"); redraws.redo("figure"); await redraws.restoreOriginal("figure"); await redraws.bringBack("figure"); };
    const running = redraws.revise("figure", "二", null);
    const { finish } = await asked();
    await tries();
    expect(current()).toEqual(drawn("M1"));
    finish({ status: "cancelled" });
    await running;
    editor.isEditable = false;
    await tries();
    expect([current(), saved.length]).toEqual([drawn("M1"), 2]);
  });

  it("keeps a drawing whose steps cannot be read or saved", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { redraws, api, current, notify, revise } = setup(drawn("M0"));
    api.readSteps.mockRejectedValue(new Error("读不了"));
    api.addStep.mockRejectedValue(new Error("磁盘已满"));
    await revise("一", drawn("M1"));
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining("没有保存"), expect.anything()));
    redraws.undo("figure");
    expect([current(), redraws.state("figure").problem, notify.mock.calls.length]).toEqual([drawn("M0"), null, 0]);
    warn.mockRestore();
  });

  it("writes down what could not be drawn, but not what was stopped", async () => {
    const { redraws, asked, api, redrawAnew, saved } = setup();
    await redrawAnew({ status: "unsupported", kind: "地图" });
    const running = redraws.redraw("figure");
    await asked();
    redraws.stop("figure");
    await running;
    expect(api.redraw).toHaveBeenCalledTimes(2);
    expect(saved.map(({ kind, from, redraw }) => ({ kind, from, redraw }))).toEqual([{ kind: "draw", from: null, redraw: undefined }]);
  });
});

describe("the words sent along with a figure", () => {
  const text = (id: string, value: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text: value }] });
  const region = (type: string, id: string, ...content: unknown[]) => ({ type, attrs: { id }, content });
  const option = (id: string, label: string, ...content: unknown[]) => ({ type: "option", attrs: { id, label }, content });
  const question = (id: string, ...content: unknown[]) => ({ type: "question", attrs: { id }, content });
  const contextFor = (...content: unknown[]) => figureContextText(schema.nodeFromJSON({ type: "doc", content }), "figure");
  const answer = region("questionAnswer", "answer", text("a1", "答案是 B"));

  it("are the stem and options of its question, without the answer", () => {
    expect(contextFor(question("q", region("questionStem", "stem", text("s", "下列防腐措施中"), image("figure"), image("other")),
      region("optionGroup", "g", option("o1", "A", text("o1t", "连接锌块")), option("o2", "B", text("o2t", "外加电源"))), answer)))
      .toBe("下列防腐措施中\nA. 连接锌块\nB. 外加电源");
    expect(contextFor(question("q", region("questionStem", "stem", text("s", "下列装置中")),
      region("optionGroup", "g", option("o1", "A", image("figure")), option("o2", "B", text("o2t", "钢制管桩"))))))
      .toBe("下列装置中\nA.\nB. 钢制管桩");
  });

  it("take the material of a group, and an answer or analysis only when the figure is in it", () => {
    const sub = question("q1", region("questionStem", "stem", text("s", "求证 E 在 AC 上")), region("questionAnalysis", "an", text("an1", "连接 BE"), image("figure")));
    expect(contextFor({ type: "questionGroup", attrs: { id: "group" }, content: [region("questionMaterial", "m", text("m1", "如图，正方形 ABCD")), { type: "subQuestionList", attrs: { id: "list" }, content: [sub] }] }))
      .toBe("如图，正方形 ABCD\n求证 E 在 AC 上\n连接 BE");
  });

  it("are the text just around a figure outside any question, and are cut short when long", () => {
    expect(contextFor(text("p1", "第一段"), text("p2", "第二段"), text("p3", "第三段"), image("figure"), text("p4", "图注"), text("p5", "后面"))).toBe("第二段\n第三段\n图注");
    expect(contextFor(text("p1", "长".repeat(3000)), image("figure"))).toHaveLength(2000);
    expect(contextFor(image("figure"))).toBe("");
  });
});

describe("the question a figure belongs to", () => {
  const stem = (...content: unknown[]) => ({ type: "questionStem", attrs: { id: "stem" }, content });
  const question = (...content: unknown[]) => ({ type: "question", attrs: { id: "q" }, content });
  const words = { type: "paragraph", attrs: { id: "p" }, content: [{ type: "text", text: "如图，" }, { type: "mathInline", attrs: { latex: "\\triangle ABC" } }, { type: "text", text: " 中" }] };
  const textFor = (...content: unknown[]) => figureQuestionText(schema.nodeFromJSON({ type: "doc", content }), "figure");

  it("is its stem, formulas included", () => {
    expect(textFor(question(stem(words, image("figure"))))).toBe("如图，$\\triangle ABC$ 中");
  });

  it("is nothing for a picture that need not show every point", () => {
    expect(textFor(image("figure"))).toBeNull();
    expect(textFor(question(stem(words, image("figure"), image("second"))))).toBeNull();
    expect(textFor(question(stem(words), { type: "questionAnalysis", attrs: { id: "a" }, content: [image("figure")] }))).toBeNull();
    expect(textFor(question(stem(words), { type: "optionGroup", attrs: { id: "g" }, content: [{ type: "option", attrs: { id: "o", label: "A" }, content: [image("figure")] }] }))).toBeNull();
  });
});
