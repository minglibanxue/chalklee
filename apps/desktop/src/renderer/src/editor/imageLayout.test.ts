import { getSchema, type Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { DOMParser, DOMSerializer } from "@tiptap/pm/model";
import { parseHTML } from "linkedom";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { EditorView, type DecorationSet } from "@tiptap/pm/view";
import { describe, expect, it, vi } from "vitest";
import { type ChalkLeePictureAnchor, createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics } from "@chalklee/format";
import { ChalkLeeDocumentNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeePageBreakNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { ChalkLeeBoxNode } from "./extensions/boxNodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeAlignAllImagesTransaction, chalkLeeAlignImageTransaction, chalkLeeAutomaticRowOf, chalkLeeCanPairImages, chalkLeeDropImageTransaction, chalkLeeImageAlignment, chalkLeeImageFollowsCss, chalkLeeImageLayoutTransaction, chalkLeeImagePairs, chalkLeeImageRole, chalkLeeImageMode, chalkLeeImageOnOwnLine, chalkLeeNudgeImageTransaction, chalkLeeMoveImageTransaction, chalkLeePairImagesTransaction, chalkLeeRepairImagePairs, findChalkLeeImage } from "./imageLayout";
import { placeImageAt } from "./imagePlacement";
import { pictureFloatOffsets } from "./imageFloats";
import { paperRange } from "./paperRange";
import { goToQuestionPicture, outsideQuestionPictures } from "./questionPictures";
import { chalkLeeAutomaticImageRows } from "./imageRows";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { pictureAnchorPlugin } from "./imageAnchors";
import { pictureDependencies, picturePagePosition, picturesInWindow, pictureVisibility, studentPictureTargets, unchangedPaperBlocks } from "./imageTargets";
import { chalkLeeNudgeSelectedImage, locateChalkLeeImageDrop } from "./imageDrag";
import { captureFigureInsertion, insertFigures, pasteFigureFiles, replaceFigureAsset } from "./figureEditing";
import { chalkLeeImageFlowDecorations, chalkLeeImageFlowPlugin, chalkLeeLiftedPictures } from "./imageFlow";
import { CHALKLEE_IMAGE_LAYOUT_EVENT, chalkLeeImagePairPlugin, chalkLeeImageRowRange, observeChalkLeeImageSlot } from "./imagePairs";
import { createEmptyChalkLeeDocument, regenerateChalkLeeNodeIds, sanitizeChalkLeeEditorJson } from "./editing";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ChalkLeeImageNode, ChalkLeeInlineImageNode, ChalkLeePageBreakNode, ChalkLeeBoxNode, ...chalkLeeStructuralExtensions]);
const p = (text = "", id = "p") => schema.nodes.paragraph.create({ id, textAlign: "right" }, text ? schema.text(text) : undefined);
const img = (id = "img") => schema.nodes.image.create({ id, assetId: "asset", widthPt: 120, heightPt: 60, caption: "示意图" });
const q = (id: string) => schema.nodes.question.create({ id }, schema.nodes.questionStem.create({ id: `${id}-stem` }, [p("题干", `${id}-p`), img(`${id}-img`)]));
const stateFor = (...children: Parameters<typeof schema.nodes.doc.create>[1][]) => EditorState.create({ schema, plugins: [history(), chalkLeeImagePairPlugin()], doc: schema.nodes.doc.create(null, children.flat() as never) });
const apply = (state: EditorState, tr: Transaction | null) => { expect(tr).not.toBeNull(); return state.apply(tr!); };

it("follows current pairing slots after suspension, replacement and unmount", () => {
  const { document, window } = parseHTML("<main><div data-image-pair><i data-chalklee-image-slot='one'></i></div><b data-chalklee-image-slot='two'></b></main>");
  const content = document.querySelector("main") as unknown as HTMLElement;
  const pair = content.firstElementChild as HTMLElement;
  let frame: FrameRequestCallback | undefined;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
  const paint = () => { const next = frame; frame = undefined; next?.(0); };
  const announce = () => content.dispatchEvent(new window.Event(CHALKLEE_IMAGE_LAYOUT_EVENT));
  const one = vi.fn(), two = vi.fn();
  const stopOne = observeChalkLeeImageSlot(content, "one", one);
  const stopTwo = observeChalkLeeImageSlot(content, "two", two);
  try {
    paint();
    expect(one).toHaveBeenLastCalledWith(pair.firstElementChild);
    expect(two).toHaveBeenLastCalledWith(content.lastElementChild);
    pair.dataset.suspended = "true";
    announce(); paint();
    expect(one).toHaveBeenLastCalledWith(null);

    delete pair.dataset.suspended;
    pair.innerHTML = "<em data-chalklee-image-slot='one'></em>";
    stopTwo();
    announce(); paint();
    expect(one).toHaveBeenLastCalledWith(pair.firstElementChild);
    expect(two).toHaveBeenCalledTimes(2);
  } finally {
    stopOne();
    stopTwo();
    vi.unstubAllGlobals();
  }
});

describe("picture insertion and layout modes", () => {
  const file = { fileName: "图.png", mediaType: "image/png", data: new Uint8Array([1]), widthPt: 96 };
  const setup = (initial: EditorState, at: number) => {
    let state = initial.apply(initial.tr.setSelection(TextSelection.create(initial.doc, at)));
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    return { get state() { return state; }, schema, isEditable: true, view: { dispatch, focus: vi.fn() } } as unknown as Editor;
  };

  it("queues consecutive screenshot pastes at the same caret and undoes each paste separately", async () => {
    const editor = setup(stateFor(p("甲乙")), 2);
    const original = editor.state.doc;
    const paste = (...names: string[]) => pasteFigureFiles(editor, names.map(name => new File(["image"], name, { type: "image/png" })),
      image => image.fileName, { current: 0 }, vi.fn());
    const line = () => editor.state.doc.firstChild!.children.map(node => node.text ?? node.attrs.assetId);
    await Promise.all([paste("a"), paste("b")]);
    expect(line()).toEqual(["甲", "a", "b", "乙"]);
    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.from).toBe(4);
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(line()).toEqual(["甲", "a", "乙"]);
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.state.doc.eq(original)).toBe(true);
    await paste("a", "b");
    expect(line()).toEqual(["甲", "a", "b", "乙"]);
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.state.doc.eq(original)).toBe(true);
  });

  it("replaces a deliberately selected picture with one file and keeps every file in a batch", async () => {
    const editor = setup(stateFor(schema.nodes.paragraph.create({ id: "p" }, schema.nodes.imageInline.create(img().attrs))), 1);
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 1)));
    const original = editor.state.doc;
    const paste = (...names: string[]) => pasteFigureFiles(editor, names.map(name => new File(["image"], name, { type: "image/png" })),
      image => image.fileName, { current: 0 }, vi.fn());
    await paste("a");
    expect(editor.state.doc.firstChild!.childCount).toBe(1);
    expect(editor.state.doc.nodeAt(1)!.attrs).toMatchObject({ id: "img", assetId: "a", widthPt: 120, caption: "示意图" });
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.state.doc.eq(original)).toBe(true);
    await paste("b", "c");
    expect(editor.state.doc.firstChild!.children.map(n => n.attrs.assetId)).toEqual(["asset", "b", "c"]);
  });

  it("inserts a batch at the captured character position, then undoes the batch as a unit", () => {
    const editor = setup(stateFor(p("甲乙")), 2);
    const original = editor.state.doc;
    const target = captureFigureInsertion(editor, 1);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(original, 3)));
    expect(insertFigures(editor, [file, { ...file, fileName: "乙.png" }], image => image.fileName, target, 1)).toBeTruthy();
    const { doc, selection } = editor.state;
    expect(doc.childCount).toBe(1);
    expect(doc.firstChild!.content.content.map(n => n.text ?? n.attrs.assetId)).toEqual(["甲", "图.png", "乙.png", "乙"]);
    expect(selection).toBeInstanceOf(NodeSelection);
    expect((selection as NodeSelection).node).toBe(doc.firstChild!.child(2));
    expect(chalkLeeImageMode((selection as NodeSelection).node)).toBe("inline");
    expect(undo(editor.state, editor.view.dispatch)).toBe(true);
    expect(editor.state.doc.eq(original)).toBe(true);
  });

  it("follows an unchanged paragraph after earlier edits and refuses a stale offset in edited text", () => {
    const editor = setup(stateFor(p("甲乙")), 2);
    const first = captureFigureInsertion(editor, 1);
    editor.view.dispatch(editor.state.tr.insert(0, p("标题", "title")));
    expect(insertFigures(editor, [file], () => "a", first, 2)).toBeTruthy();
    expect(editor.state.doc.lastChild!.child(1).attrs.assetId).toBe("a");
    const next = captureFigureInsertion(editor, 3);
    editor.view.dispatch(editor.state.tr.insertText("丙", editor.state.selection.to));
    const saved = editor.state.doc, add = vi.fn(() => "b");
    expect(insertFigures(editor, [file], add, next, 4)).toBe(false);
    expect(add).not.toHaveBeenCalled();
    expect(editor.state.doc).toBe(saved);
  });

  it("keeps a lone picture embedded after insertion, reload, replacement and a drag into text", async () => {
    const editor = setup(stateFor(schema.nodes.paragraph.create({ id: "line" }), p("甲乙", "text")), 1);
    expect(insertFigures(editor, [file], () => "a", captureFigureInsertion(editor, 1), 1)).toBeTruthy();
    const selected = editor.state.selection as NodeSelection;
    const id = selected.node.attrs.id;
    expect(selected.node.type.name).toBe("imageInline");
    expect(editor.state.doc.firstChild!.attrs).toMatchObject({ id: "line", textAlign: "center" });
    expect(chalkLeeNudgeSelectedImage(editor, 1, 0)).toBe(false);
    expect(replaceFigureAsset(editor, id, "b")).toBe(true);
    const paper = createEmptyChalkLeeDocument("插图");
    paper.content = sanitizeChalkLeeEditorJson(editor.state.doc.toJSON()) as typeof paper.content;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(paper));
    const state = EditorState.create({ doc: schema.nodeFromJSON(reopened.document.content), plugins: [history()] });
    expect(state.doc.eq(editor.state.doc)).toBe(true);
    const { document } = parseHTML('<section class="chalklee-paper"><main></main></section>');
    const dom = document.querySelector("main")!;
    dom.getBoundingClientRect = () => ({ left: 0, right: 600, top: 0, bottom: 400 }) as DOMRect;
    document.elementFromPoint = () => dom;
    const view = { dom, state, posAtCoords: () => ({ pos: 5, inside: 3 }), coordsAtPos: () => ({ left: 25, top: 100, bottom: 120 }) } as unknown as EditorView;
    const result = locateChalkLeeImageDrop(view, state, id, 25, 110, { width: 128, height: 80 })!;
    expect(result.hint.kind).toBe("caret");
    const moved = apply(state, chalkLeeDropImageTransaction(state, id, result.drop));
    expect(moved.doc.childCount).toBe(1);
    expect(moved.doc.firstChild!.content.content.map(n => n.text ?? n.attrs.id)).toEqual(["甲", id, "乙"]);
    expect((moved.selection as NodeSelection).node.attrs).toMatchObject({ id, assetId: "b", widthPt: 96 });
    expect(undo(moved, tr => expect(moved.apply(tr).doc.eq(state.doc)).toBe(true))).toBe(true);
  });

  it("makes an inline picture its own centred paragraph without changing the text on either side", () => {
    const picture = schema.nodes.imageInline.create(img().attrs);
    const original = stateFor(schema.nodes.paragraph.create({ id: "before", textAlign: "right" }, [schema.text("甲"), picture, schema.text("乙")]));
    const separated = apply(original, chalkLeeImageOnOwnLine(original, "img"));
    expect(separated.doc.content.content.map(n => [n.textContent, n.attrs.textAlign])).toEqual([["甲", "right"], ["", "center"], ["乙", "right"]]);
    expect(separated.doc.child(1).firstChild!.type.name).toBe("imageInline");
    expect(new Set(separated.doc.content.content.map(n => n.attrs.id)).size).toBe(3);
    expect(undo(separated, tr => expect(separated.apply(tr).doc.eq(original.doc)).toBe(true))).toBe(true);
  });

  it("keeps a sentence intact and restores the character position when switching back from wrapping", () => {
    const image = schema.nodes.imageInline.create({ ...img().attrs, layout: "block" });
    const paragraph = schema.nodes.paragraph.create({ id: "sentence", textAlign: "right" }, [schema.text("三角形"), image, schema.text("的顶点")]);
    const original = stateFor(p("前一段"), paragraph);
    const wrapped = apply(original, chalkLeeImageLayoutTransaction(original, "img", "wrap-right"));
    expect(wrapped.doc.lastChild!.textContent).toBe("三角形的顶点");
    expect(wrapped.doc.child(1).attrs.pictureAnchor).toMatchObject({ blockId: "sentence", textOffset: 3 });
    const restored = EditorState.create({ doc: schema.nodeFromJSON(wrapped.doc.toJSON()) });
    expect(apply(restored, chalkLeeImageLayoutTransaction(restored, "img", "inline")).doc.eq(original.doc)).toBe(true);
    const separated = apply(wrapped, chalkLeeImageOnOwnLine(wrapped, "img"));
    expect(separated.doc.child(1).firstChild!.attrs).toMatchObject({ id: "img", assetId: "asset", pictureAnchor: null, freeFloat: null });
    expect(separated.doc.lastChild!.eq(wrapped.doc.lastChild!)).toBe(true);
  });
});

describe("image flow and ownership", () => {
  it.each(["wrapping", "shared flow", "slot", "offset"])("settles a picture at a question boundary after %s changes the measured text", cause => {
    const { window, document } = parseHTML('<html><body><main class="chalklee-paper"></main></body></html>');
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("Event", window.Event);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => { frame = next; return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
    Object.defineProperty(document, "getSelection", { value: () => null });
    const first = schema.nodes.question.create({ id: "first" }, [
      schema.nodes.questionStem.create({ id: "stem" }, p("题目")),
      schema.nodes.questionAnswer.create({ id: "answer" }, p("答案", "a")),
      schema.nodes.questionAnalysis.create({ id: "analysis" }, p("解析", "b"))
    ]);
    const anchor = { blockId: "first", side: "right", offsetPt: 75, insetPt: 0 };
    const picture = schema.nodes.image.create({ ...img().attrs, layout: "wrap-right", freeFloat: true, pictureAnchor: anchor });
    const other = schema.nodes.image.create({ ...picture.attrs, id: "other", pictureAnchor: { ...anchor, blockId: "p", offsetPt: 6 } });
    const stem = [picture, ...(cause === "shared flow" ? [other] : []), p("下一题", "next")];
    const second = schema.nodes.question.create({ id: "second" }, schema.nodes.questionStem.create({ id: "s" }, stem));
    const doc = schema.nodes.doc.create(null, [first, second]);
    const pos = first.nodeSize + 2;
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, pos), plugins: [history(), chalkLeeImageFlowPlugin(), pictureAnchorPlugin()] });
    let editor: EditorView | undefined;
    try {
      const view = editor = new EditorView(document.querySelector("main"), { state });
      const question = (pos: number) => view.nodeDOM(pos) as HTMLElement;
      const slot = (id = "img") => view.dom.querySelector<HTMLElement>(`[data-chalklee-image-slot="${id}"]`);
      const drop = () => parseFloat(slot()?.style.getPropertyValue("--chalklee-image-drop") ?? "0");
      const inFirst = () => question(0).contains(slot());
      // The image belongs to the second question but sits in the gap above it.
      // A change of wrapping mode, or a style sensitive to the widget itself,
      // can pull the start of the second question back across that gap.
      const secondTop = () => (cause === "wrapping" || cause === "shared flow" ? question(0).hasAttribute("data-image-flow")
        : cause === "slot" && inFirst()) ? 98 : 102;
      const firstTop = () => cause === "offset" && drop() === 6 ? 1 : 0;
      const line = question(2);
      Object.defineProperty(line, "getClientRects", { value: () => [line.getBoundingClientRect()] });
      line.getBoundingClientRect = () => ({ top: 0, bottom: 20, height: 20 }) as DOMRect;
      for (const at of [0, first.nodeSize]) {
        const el = question(at);
        Object.defineProperty(el, "getClientRects", { value: () => [el.getBoundingClientRect()] });
        el.getBoundingClientRect = () => (at
          ? { top: secondTop(), bottom: 200, height: 200 - secondTop() }
          : { top: firstTop(), bottom: secondTop() - 8, height: secondTop() - 8 - firstTop() }) as DOMRect;
      }
      // A moved widget mounts the figure again and requests a new measurement.
      const measure = () => view.dom.dispatchEvent(new window.Event("chalklee:image-layout-ready"));
      const moved = vi.fn(() => {
        slot()!.getBoundingClientRect = () => ({ top: inFirst() ? 94 : secondTop() }) as DOMRect;
        measure();
      });
      view.dom.addEventListener("chalklee:image-layout", moved);
      const settle = () => {
        for (let i = 0; frame && i < 10; i++) {
          const paint = frame;
          frame = undefined;
          paint(i);
        }
        expect(frame).toBeUndefined();
      };
      settle();
      const checkPlacement = () => {
        if (cause === "shared flow") {
          expect(question(0).contains(slot("other"))).toBe(true);
          expect(inFirst()).toBe(false);
        } else {
          expect(inFirst()).toBe(true);
          expect(drop()).toBeCloseTo(6, 0);
        }
      };
      checkPlacement();
      if (cause === "wrapping") expect(moved).toHaveBeenCalledTimes(1);
      moved.mockClear();
      const settled = drop();
      measure();
      settle();
      expect(moved).not.toHaveBeenCalled();
      expect(drop()).toBe(settled);
      expect(view.state.doc).toBe(doc);
      expect(view.state.selection.eq(state.selection)).toBe(true);
      // A real move must still cross the boundary, and undo must restore the anchor.
      view.dispatch(view.state.tr.setNodeAttribute(pos, "pictureAnchor", { ...anchor, offsetPt: 90 }));
      settle();
      expect(inFirst()).toBe(false);
      expect(drop()).toBe(120 - secondTop());
      expect(undo(view.state, view.dispatch)).toBe(true);
      settle();
      expect(view.state.doc.eq(doc)).toBe(true);
      checkPlacement();
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps repeated pictures by the same options stable through paste and undo", () => {
    const { window, document } = parseHTML('<html><body><main class="chalklee-paper"></main></body></html>');
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("Event", window.Event);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("requestAnimationFrame", (next: FrameRequestCallback) => { frame = next; return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
    Object.defineProperty(document, "getSelection", { value: () => null });
    const picture = (id: string) => schema.nodes.image.create({ ...img(id).attrs, layout: "wrap-left", freeFloat: true,
      pictureAnchor: { blockId: "choices", offsetPt: -1.5, side: "left", insetPt: 0 } });
    const stem = schema.nodes.questionStem.create({ id: "stem" }, [picture("first"), picture("second"), p("题干")]);
    const options = schema.nodes.optionGroup.create({ id: "choices" });
    const doc = schema.nodes.doc.create(null, schema.nodes.question.create({ id: "q" }, [stem, options]));
    let editor: EditorView | undefined;
    try {
      const state = EditorState.create({ doc, plugins: [history(), pictureAnchorPlugin()] });
      const view = editor = new EditorView(document.querySelector("main"), { state });
      const slots = () => [...view.dom.querySelectorAll<HTMLElement>(".chalklee-image-lift")];
      const drop = (slot: HTMLElement) => parseFloat(slot.style.getPropertyValue("--chalklee-image-drop"));
      // A nearby float pushes the choices below it. Once it starts below
      // the choices, they fit back on their original line.
      const choicesTop = () => slots().some(slot => slot.style.display !== "none" && drop(slot) <= 62) ? 160 : 62;
      const check = (count: number) => {
        const before = view.state.doc;
        for (const pos of [0, 1, 1 + before.firstChild!.firstChild!.nodeSize]) {
          const el = view.nodeDOM(pos) as HTMLElement;
          Object.defineProperty(el, "getClientRects", { configurable: true, value: () => [el.getBoundingClientRect()] });
          el.getBoundingClientRect = () => ({ top: pos > 1 ? choicesTop() : 0, bottom: 400, height: 400, width: 600 }) as DOMRect;
        }
        for (let i = 0; i < 6 && frame; i++) {
          const paint = frame;
          frame = undefined;
          paint(i);
        }
        expect(slots().map(drop)).toEqual(Array(count).fill(60));
        expect(choicesTop()).toBe(160);
        expect(frame).toBeUndefined();
        expect(view.state.doc).toBe(before);
      };
      check(2);
      view.dispatch(view.state.tr.insert(4, picture("third")));
      check(3);
      expect(undo(view.state, view.dispatch)).toBe(true);
      check(2);
      expect(view.state.doc.eq(doc)).toBe(true);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("preserves mounted pictures and follows their drop boundaries through earlier edits and undo", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("document", document);
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => {});
    Object.defineProperty(document, "getSelection", { value: () => null });
    const stem = schema.nodes.questionStem.create({ id: "stem" }, [p("Body"), img("a"), img("b")]);
    const state = stateFor(p("Title", "title"), schema.nodes.question.create({ id: "q" }, stem));
    let editor: EditorView | undefined;
    try {
      const view = editor = new EditorView(document.querySelector("main"), { state });
      const row = () => view.dom.querySelector<HTMLElement>("[data-automatic-image-row]")!;
      const slot = row().firstElementChild!;
      const check = () => {
        const range = chalkLeeImageRowRange(row())!;
        expect(view.state.doc.slice(range.from, range.to).content.content.map(node => node.attrs.id)).toEqual(["a", "b"]);
        expect(row().firstElementChild).toBe(slot);
        return range.from;
      };
      const start = check();
      view.dispatch(view.state.tr.insertText("new ", 1));
      expect(check()).toBe(start + 4);
      expect(undo(view.state, view.dispatch)).toBe(true);
      expect(check()).toBe(start);
      const previous = row();
      view.dispatch(view.state.tr.setNodeAttribute(start, "widthPt", 85));
      expect((row().firstElementChild as HTMLElement).style.width).toBe("85pt");
      expect(chalkLeeImageRowRange(previous)).toBeUndefined();
      view.dispatch(chalkLeeNudgeImageTransaction(view.state, "a", "right")!);
      expect([...row().children].map(cell => cell.getAttribute("data-chalklee-image-slot"))).toEqual(["b", "a"]);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("embeds into preceding text, moves between characters, splits back preserving text/format/metadata and undo", () => {
    let state = stateFor(p("甲乙丙"), img());
    const original = state.doc;
    state = apply(state, chalkLeeImageLayoutTransaction(state, "img", "inline"));
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild!.lastChild!.type.name).toBe("imageInline");
    state = state.apply(closeHistory(state.tr));
    state = apply(state, chalkLeeMoveImageTransaction(state, "img", 2));
    expect(state.doc.firstChild!.child(0).text).toBe("甲");
    state = state.apply(closeHistory(state.tr));
    state = apply(state, chalkLeeImageLayoutTransaction(state, "img", "block"));
    expect(state.doc.childCount).toBe(3);
    expect(state.doc.child(0).textContent).toBe("甲");
    expect(state.doc.child(2).textContent).toBe("乙丙");
    expect(state.doc.child(0).attrs.textAlign).toBe("right");
    expect(state.doc.child(2).attrs.textAlign).toBe("right");
    expect(state.doc.child(0).attrs.id).not.toBe(state.doc.child(2).attrs.id);
    expect(state.doc.child(1).attrs.assetId).toBe("asset");
    expect(state.doc.child(1).attrs.caption).toBe("示意图");
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    undo(state, dispatch); undo(state, dispatch); undo(state, dispatch);
    expect(state.doc.eq(original)).toBe(true);
    redo(state, dispatch);
    expect(findChalkLeeImage(state.doc, "img")!.node.type.name).toBe("imageInline");
  });

  it("wraps the preceding paragraph within its original question", () => {
    let state = stateFor(q("a"), q("b"));
    state = apply(state, chalkLeeImageLayoutTransaction(state, "b-img", "wrap-right"));
    expect(state.doc.firstChild!.eq(q("a"))).toBe(true);
    expect(state.doc.lastChild!.firstChild!.firstChild!.attrs.id).toBe("b-img");
    expect(findChalkLeeImage(state.doc, "b-img")!.node.attrs.layout).toBe("wrap-right");
  });

  it("creates a paragraph for a lone image and converts back without empty extra paragraphs", () => {
    let state = stateFor(img());
    state = apply(state, chalkLeeImageLayoutTransaction(state, "img", "inline"));
    expect(state.doc.firstChild!.type.name).toBe("paragraph");
    state = apply(state, chalkLeeImageLayoutTransaction(state, "img", "block"));
    expect(state.doc.childCount).toBe(1);
    expect(state.doc.firstChild!.type.name).toBe("image");
  });

  it("shows paired pictures in their own columns and restores their row when returning to one column", () => {
    const plugin = chalkLeeImagePairPlugin();
    const page = createEmptyChalkLeeDocument("插图").appearance.page;
    let state = EditorState.create({ doc: schema.nodes.doc.create({ runtimePage: page }, [q("a"), q("b")]), plugins: [plugin] });
    state = apply(state, chalkLeePairImagesTransaction(state, "b-img", "a-img"));
    const slots = () => (plugin.props.decorations!.call(plugin, state) as DecorationSet).find();
    const original = state.doc;
    expect(slots()).toHaveLength(1);
    state = state.apply(state.tr.setDocAttribute("runtimePage", { ...page, columnCount: 2 }));
    expect(slots()).toHaveLength(0);
    expect(chalkLeeImagePairs(state.doc)).toHaveLength(1);
    state = state.apply(state.tr.setDocAttribute("runtimePage", page));
    expect(slots()).toHaveLength(1);
    expect(state.doc.eq(original)).toBe(true);
  });

  it("pairs adjacent questions without moving assets; detaches an orphan after deletion and preserves undo", () => {
    let state = stateFor(q("a"), q("b"), q("c"));
    state = apply(state, chalkLeePairImagesTransaction(state, "b-img", "a-img"));
    expect(chalkLeeImagePairs(state.doc)).toHaveLength(1);
    expect(state.doc.firstChild!.firstChild!.lastChild!.attrs.id).toBe("a-img");
    const paired = state.doc;
    state = state.apply(closeHistory(state.tr).delete(state.doc.firstChild!.nodeSize, state.doc.firstChild!.nodeSize + state.doc.child(1).nodeSize));
    expect(chalkLeeRepairImagePairs(state)).toBeNull();
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs.imagePairId).toBeNull();
    // Repairs are part of the deletion's history event.
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(paired)).toBe(true);
  });

  it("rejects nonadjacent, same-question and boxed pairs; clears copied row references", () => {
    let state = stateFor(q("a"), p("隔开"), q("b"));
    expect(chalkLeePairImagesTransaction(state, "a-img", "b-img")).toBeNull();
    expect(chalkLeePairImagesTransaction(state, "a-img", "a-img")).toBeNull();
    state = stateFor(schema.nodes.box.create({ id: "box" }, q("a")), q("b"));
    expect(chalkLeePairImagesTransaction(state, "a-img", "b-img")).toBeNull();
    state = stateFor(q("a"), q("b"));
    state = apply(state, chalkLeePairImagesTransaction(state, "a-img", "b-img"));
    const copy = regenerateChalkLeeNodeIds(state.doc.firstChild!.toJSON());
    expect(copy.content![0].content![1].attrs!.imagePairId).toBeUndefined();
    expect(copy.content![0].content![1].attrs!.assetId).toBe("asset");
  });

  it("re-pairs without leaving multiple rows on a question and repairs nonadjacency", () => {
    let state = stateFor(q("a"), q("b"), q("c"));
    state = apply(state, chalkLeePairImagesTransaction(state, "a-img", "b-img"));
    state = apply(state, chalkLeePairImagesTransaction(state, "b-img", "c-img"));
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs.imagePairId).toBeNull();
    expect(chalkLeeImagePairs(state.doc)[0].images.map(i => i.node.attrs.id)).toEqual(["b-img", "c-img"]);
    state = state.apply(state.tr.insert(state.doc.child(0).nodeSize + state.doc.child(1).nodeSize, p("隔开")));
    expect(chalkLeeRepairImagePairs(state)).toBeNull();
    expect(chalkLeeImagePairs(state.doc)).toHaveLength(0);
  });

  it("lines up the pictures of up to four questions in one row, joined from either end", () => {
    let state = stateFor(q("a"), q("b"), q("c"), q("d"), q("e"));
    const row = () => chalkLeeImagePairs(state.doc).map(pair => pair.images.map(i => i.node.attrs.id.slice(0, 1)).join(""));
    state = apply(state, chalkLeePairImagesTransaction(state, "b-img", "c-img"));
    // Any picture of the row takes in the question just before or after it.
    expect(chalkLeeCanPairImages(state.doc, "d-img", "b-img")).toBe(true);
    expect(chalkLeeCanPairImages(state.doc, "e-img", "c-img")).toBe(false);
    state = apply(state, chalkLeePairImagesTransaction(state, "d-img", "c-img"));
    state = apply(state, chalkLeePairImagesTransaction(state, "a-img", "b-img"));
    expect(row()).toEqual(["abcd"]);
    // A row holds four; a fifth starts nothing, and pairs only after leaving room.
    expect(chalkLeePairImagesTransaction(state, "e-img", "d-img")).toBeNull();
    // Taking one out keeps the longest run of the rest together; a picture left alone loses its row.
    state = apply(state, chalkLeeImageLayoutTransaction(state, "b-img", "block"));
    expect(row()).toEqual(["cd"]);
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs.imagePairId).toBeNull();
    state = apply(state, chalkLeePairImagesTransaction(state, "e-img", "d-img"));
    expect(row()).toEqual(["cde"]);
  });

  it("keeps images reachable by keyboard and refuses moves outside the document", () => {
    let state = stateFor(p("甲"), img(), p("乙", "next"));
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "up"));
    expect(state.doc.firstChild!.attrs.id).toBe("img");
    expect(chalkLeeNudgeImageTransaction(state, "img", "up")).toBeNull();
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "down"));
    expect(state.doc.child(1).attrs.id).toBe("img");
    expect(chalkLeeMoveImageTransaction(state, "img", -1)).toBeNull();
  });

  it("aligns a picture line with left and right arrows and switches a wrapped picture's side", () => {
    let state = stateFor(p("甲"), img(), p("乙", "next"));
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "right"));
    expect(findChalkLeeImage(state.doc, "img")!.node.attrs.textAlign).toBe("right");
    expect(chalkLeeNudgeImageTransaction(state, "img", "right")).toBeNull();
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "left"));
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "left"));
    expect(findChalkLeeImage(state.doc, "img")!.node.attrs.textAlign).toBe("left");
    state = apply(state, chalkLeeImageLayoutTransaction(state, "img", "wrap-right"));
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "left"));
    expect(findChalkLeeImage(state.doc, "img")!.node.attrs.layout).toBe("wrap-left");
    expect(chalkLeeNudgeImageTransaction(state, "img", "left")).toBeNull();
    expect(chalkLeeAlignImageTransaction(state, "img", "center")).toBeNull();
    // Wrapping put it before the text it wraps; moving it down keeps it wrapped beside the next text.
    expect(state.doc.child(0).attrs.id).toBe("img");
    state = apply(state, chalkLeeNudgeImageTransaction(state, "img", "down"));
    expect([state.doc.child(0).attrs.id, state.doc.child(1).attrs.id, state.doc.child(2).attrs.id]).toEqual(["p", "img", "next"]);
    expect(findChalkLeeImage(state.doc, "img")!.node.attrs.layout).toBe("wrap-left");
  });
  it("aligns the other pictures as one is in one undoable step, leaving those placed beside something", () => {
    const line = (id: string, ...pictures: string[]) => schema.nodes.paragraph.create({ id, textAlign: "center" }, pictures.map(name => schema.nodes.imageInline.create({ ...img(name).attrs })));
    const picture = (id: string, attrs: object) => schema.nodes.image.create({ ...img(id).attrs, ...attrs });
    let state = stateFor(
      picture("chosen", { textAlign: "left" }), p("", "gap"), picture("plain", {}), line("figure", "fig"), line("row", "r1", "r2"),
      picture("wrap", { layout: "wrap-right" }), picture("dragged", { textAlign: "right", insetPt: 30, offsetYPt: 8 }),
      schema.nodes.paragraph.create({ id: "text", textAlign: "center" }, [schema.text("甲"), schema.nodes.imageInline.create({ ...img("intext").attrs })]),
      schema.nodes.question.create({ id: "q" }, [
        schema.nodes.questionStem.create({ id: "stem" }, [p("题干", "words"), img("side-a"), img("side-b")]),
        schema.nodes.optionGroup.create({ id: "options" }, ["A", "B"].map(label => schema.nodes.option.create({ id: label, label }, [line(`${label}-line`, `${label}-img`)])))
      ])
    );
    const original = state.doc, rows = () => chalkLeeAutomaticImageRows(state.doc).map(row => row.images.map(image => image.node.attrs.id));
    expect(rows()).toEqual([["side-a", "side-b"]]);
    const aligned = chalkLeeAlignAllImagesTransaction(state, "chosen")!;
    expect(aligned.changed).toBe(4);
    state = apply(state, aligned.transaction);
    const alignment = (id: string) => chalkLeeImageAlignment(state.doc, findChalkLeeImage(state.doc, id)!.pos);
    expect(["plain", "fig", "r1", "r2"].map(alignment)).toEqual(["left", "left", "left", "left"]);
    for (const id of ["wrap", "dragged", "intext", "side-a", "side-b", "A-img"]) expect(findChalkLeeImage(state.doc, id)!.node.eq(findChalkLeeImage(original, id)!.node)).toBe(true);
    expect([alignment("A-img"), rows()]).toEqual(["center", [["side-a", "side-b"]]]);
    expect(chalkLeeAlignAllImagesTransaction(state, "chosen")).toBeNull();
    expect(chalkLeeAlignAllImagesTransaction(state, "wrap")).toBeNull();
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(original)).toBe(true);
  });
  it("gives a picture the alignment chosen even where the document's CSS hides that it had it", () => {
    const line = (id: string, textAlign: string | null) => schema.nodes.paragraph.create({ id, textAlign }, schema.nodes.imageInline.create({ ...img(`${id}-img`).attrs }));
    const paper = (css: string | null) => EditorState.create({ schema, plugins: [history()], doc: schema.nodes.doc.create({ runtimeDesign: css ? { css } : null }, [line("plain", null), img("block"), line("left", "left")]) });
    // Without CSS a line starts at the left as it is.
    expect(chalkLeeAlignImageTransaction(paper(null), "plain-img", "left")).toBeNull();
    let state = paper("[data-chalklee-image] { display: block !important; margin: 0 auto !important; }");
    expect(chalkLeeImageFollowsCss(state.doc, findChalkLeeImage(state.doc, "plain-img")!.pos)).toBe(true);
    state = apply(state, chalkLeeAlignImageTransaction(state, "plain-img", "left"));
    expect(state.doc.child(0).attrs.textAlign).toBe("left");
    expect(chalkLeeImageFollowsCss(state.doc, findChalkLeeImage(state.doc, "plain-img")!.pos)).toBe(false);
    expect(chalkLeeAlignImageTransaction(state, "plain-img", "left")).toBeNull();
    expect(chalkLeeAlignAllImagesTransaction(state, "plain-img")!.changed).toBe(1);
  });
});

describe("moving picture lines", () => {
  const picture = (id: string) => schema.nodes.imageInline.create({ id, assetId: `asset-${id}`, widthPt: 120, heightPt: 60, layout: "block" });
  const line = (id: string, ...pictures: string[]) => schema.nodes.paragraph.create({ id, textAlign: "center" }, pictures.map(picture));
  const text = (content: string, id: string) => schema.nodes.paragraph.create({ id }, schema.text(content));
  const ids = (state: EditorState) => { const out: string[] = []; state.doc.forEach(node => out.push(node.attrs.id ?? node.type.name)); return out; };
  const undoAll = (state: EditorState) => { let next = state; while (undo(next, tr => { next = next.apply(tr); })); return next; };

  it("removes stale pair links pasted into a line and locates its picture after undo", () => {
    let state = stateFor(text("甲", "a"), line("fig", "f"));
    const original = findChalkLeeImage(state.doc, "f")!;
    state = state.apply(state.tr.insertText("乙", 1));
    const moved = findChalkLeeImage(state.doc, "f")!;
    expect(moved.pos).toBe(original.pos + 1);
    const pasted = picture("copy");
    state = state.apply(state.tr.insert(moved.pos, pasted.type.create({ ...pasted.attrs, imagePairId: "missing" })));
    expect(findChalkLeeImage(state.doc, "copy")!.node.attrs.imagePairId).toBeNull();
    expect(findChalkLeeImage(state.doc, "f")!.pos).toBe(moved.pos + pasted.nodeSize);
    expect(findChalkLeeImage(undoAll(state).doc, "f")).toEqual(original);
  });

  it("tells figure lines, picture rows and pictures in text apart", () => {
    const state = stateFor(line("fig", "f"), line("row", "r1", "r2"), schema.nodes.paragraph.create({ id: "t" }, [schema.text("甲"), picture("t1")]), img("b"));
    expect(["f", "r1", "t1", "b"].map(id => chalkLeeImageRole(state.doc, findChalkLeeImage(state.doc, id)!.pos))).toEqual(["figure", "row", "text", "block"]);
  });

  it("moves a figure line whole, keeping its alignment, and refuses a move to where it already is", () => {
    let state = stateFor(text("甲", "a"), line("fig", "f"), text("乙", "b"));
    const original = state.doc;
    expect(chalkLeeDropImageTransaction(state, "f", { kind: "line", pos: 3 })).toBeNull();
    expect(chalkLeeDropImageTransaction(state, "f", { kind: "line", pos: 6 })).toBeNull();
    state = apply(state, chalkLeeDropImageTransaction(state, "f", { kind: "line", pos: state.doc.content.size }));
    expect(ids(state)).toEqual(["a", "b", "fig"]);
    expect(state.doc.lastChild!.attrs.textAlign).toBe("center");
    expect(state.selection.from).toBe(findChalkLeeImage(state.doc, "f")!.pos);
    expect(undoAll(state).doc.eq(original)).toBe(true);
  });

  it("keeps wrapping when moving a wrapped picture to a block boundary", () => {
    let state = stateFor(text("甲", "a"), line("fig", "f"), text("乙", "b"));
    const original = state.doc;
    state = apply(state, chalkLeeDropImageTransaction(state, "f", { kind: "wrap", pos: 6, side: "right" }));
    expect(ids(state)).toEqual(["a", "f", "b"]);
    const wrapped = findChalkLeeImage(state.doc, "f")!;
    expect(wrapped.node.type.name).toBe("image");
    expect(wrapped.node.attrs).toMatchObject({ layout: "wrap-right", assetId: "asset-f", widthPt: 120 });
    expect(chalkLeeDropImageTransaction(state, "f", { kind: "wrap", pos: wrapped.pos + 1, side: "right" })).toBeNull();
    state = apply(state, chalkLeeDropImageTransaction(state, "f", { kind: "line", pos: state.doc.content.size }));
    expect(findChalkLeeImage(state.doc, "f")!.node.attrs.layout).toBe("wrap-right");
    expect(undoAll(state).doc.eq(original)).toBe(true);
  });

  it("reorders a picture row, takes a picture out of it and lets another picture join it", () => {
    let state = stateFor(line("row", "r1", "r2"), text("乙", "b"), img("blk"));
    state = apply(state, chalkLeeNudgeImageTransaction(state, "r1", "right"));
    expect(state.doc.firstChild!.content.content.map(node => node.attrs.id)).toEqual(["r2", "r1"]);
    expect(chalkLeeNudgeImageTransaction(state, "r1", "right")).toBeNull();
    state = apply(state, chalkLeeNudgeImageTransaction(state, "r1", "down"));
    expect(state.doc.firstChild!.childCount).toBe(1);
    expect(state.doc.child(1).attrs).toMatchObject({ textAlign: "center" });
    expect(state.doc.child(1).attrs.id).not.toBe("row");
    expect(state.doc.child(1).firstChild!.attrs.id).toBe("r1");
    state = apply(state, chalkLeeDropImageTransaction(state, "blk", { kind: "inline", pos: 1 }));
    expect(state.doc.firstChild!.content.content.map(node => [node.type.name, node.attrs.id])).toEqual([["imageInline", "blk"], ["imageInline", "r2"]]);
  });

  it("starts a picture row from two pictures on their own lines, keeping their look and alignment", () => {
    const standalone = (id: string) => schema.nodes.image.create({ id, assetId: `asset-${id}`, widthPt: 120, heightPt: 60, layout: "block", textAlign: "left", spaceBeforePt: 2 });
    let state = stateFor(text("甲", "a"), standalone("x"), standalone("y"), line("fig", "f"), text("乙", "b"));
    const original = state.doc;
    state = apply(state, chalkLeeDropImageTransaction(state, "y", { kind: "beside", with: "x", after: true }));
    expect(ids(state)[0]).toBe("a");
    expect(state.doc.child(1).attrs.textAlign).toBe("left");
    expect(state.doc.child(1).content.content.map(node => [node.type.name, node.attrs.id, node.attrs.assetId, node.attrs.widthPt])).toEqual([["imageInline", "x", "asset-x", 120], ["imageInline", "y", "asset-y", 120]]);
    expect(chalkLeeImageRole(state.doc, findChalkLeeImage(state.doc, "y")!.pos)).toBe("row");
    expect(state.selection.from).toBe(findChalkLeeImage(state.doc, "y")!.pos);
    expect(undoAll(state).doc.eq(original)).toBe(true);
    // A figure line goes in before; a wrapped picture is not a line of its own.
    state = stateFor(standalone("x"), line("fig", "f"), schema.nodes.image.create({ id: "w", assetId: "asset-w", layout: "wrap-right" }), text("乙", "b"));
    state = apply(state, chalkLeeDropImageTransaction(state, "f", { kind: "beside", with: "x", after: false }));
    expect(state.doc.firstChild!.content.content.map(node => node.attrs.id)).toEqual(["f", "x"]);
    expect(ids(state).includes("fig")).toBe(false);
    expect(chalkLeeDropImageTransaction(state, "x", { kind: "beside", with: "w", after: true })).toBeNull();
  });

  it("moves a picture within its automatic row with left and right, and out of it with up and down", () => {
    const stem = (state: EditorState) => { const out: string[] = []; state.doc.firstChild!.firstChild!.forEach(node => out.push(node.attrs.id)); return out; };
    let state = stateFor(schema.nodes.question.create({ id: "q" }, schema.nodes.questionStem.create({ id: "s" }, [text("题干", "t"), img("a"), img("b"), text("后文", "z")])));
    expect(chalkLeeAutomaticRowOf(state.doc, "a")?.images.map(image => image.node.attrs.id)).toEqual(["a", "b"]);
    state = apply(state, chalkLeeNudgeImageTransaction(state, "a", "right"));
    expect(stem(state)).toEqual(["t", "b", "a", "z"]);
    expect(chalkLeeNudgeImageTransaction(state, "a", "right")).toBeNull();
    // Its alignment is the row's: left and right never take it out of the row.
    expect(findChalkLeeImage(state.doc, "a")!.node.attrs.textAlign ?? "center").toBe("center");
    state = apply(state, chalkLeeNudgeImageTransaction(state, "a", "up"));
    expect(stem(state)).toEqual(["a", "t", "b", "z"]);
    expect(chalkLeeAutomaticRowOf(state.doc, "a")).toBeNull();
  });

  it("keeps a paragraph in a stem that loses its only figure", () => {
    const question = schema.nodes.question.create({ id: "q" }, schema.nodes.questionStem.create({ id: "q-stem" }, line("fig", "f")));
    let state = stateFor(question, text("正文", "b"));
    state = apply(state, chalkLeeDropImageTransaction(state, "f", { kind: "line", pos: state.doc.content.size }));
    const stem = state.doc.firstChild!.firstChild!;
    expect(stem.childCount).toBe(1);
    expect(stem.firstChild!.type.name).toBe("paragraph");
    expect(stem.firstChild!.childCount).toBe(0);
    expect(ids(state)).toEqual(["q", "b", "fig"]);
  });

  it("pairs converted figure lines of adjacent questions, keeping each picture in its own question", () => {
    const question = (id: string) => schema.nodes.question.create({ id }, schema.nodes.questionStem.create({ id: `${id}-stem` }, [p("题干", `${id}-p`), line(`${id}-line`, `${id}-f`)]));
    let state = stateFor(question("a"), question("b"));
    state = apply(state, chalkLeePairImagesTransaction(state, "b-f", "a-f"));
    const pairs = chalkLeeImagePairs(state.doc);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].images.map(image => [image.node.type.name, image.question.attrs.id])).toEqual([["image", "a"], ["image", "b"]]);
    expect(state.doc.child(0).firstChild!.childCount).toBe(2);
    expect(state.doc.child(1).firstChild!.lastChild!.attrs.assetId).toBe("asset-b-f");
  });

  it("keeps a single picture in its aligned paragraph when the current mode is selected again", () => {
    let state = stateFor(text("甲乙", "a"), line("fig", "f"), text("丙", "b"));
    state = apply(state, chalkLeeAlignImageTransaction(state, "f", "right"));
    expect(state.doc.child(1).attrs.textAlign).toBe("right");
    expect(chalkLeeAlignImageTransaction(state, "f", "right")).toBeNull();
    expect(chalkLeeImageLayoutTransaction(state, "f", "inline")).toBeNull();
    expect(ids(state)).toEqual(["a", "fig", "b"]);
    const alone = stateFor(line("fig", "f"));
    expect(chalkLeeImageLayoutTransaction(alone, "f", "inline")).toBeNull();
  });
});

describe("free image placement", () => {
  it.each(["left", "right"])("keeps staggered pictures at the requested distance from the %s edge", side => {
    const first = { side, top: 174, bottom: 274, inset: 3, width: 103 };
    const next = { side, top: 255, bottom: 355, inset: 107, width: 103 };
    const offsets = pictureFloatOffsets([first, next]);
    // A second float starts past the first. Its correction must leave it exactly one unit away.
    expect(first.inset + first.width + next.inset - offsets.get(1)!).toBe(107);
    const reverse = pictureFloatOffsets([next, first]);
    expect(next.inset + next.width + first.inset - reverse.get(1)!).toBe(3);
    expect(pictureFloatOffsets([first, { ...next, inset: 80 }]).size).toBe(0);
    expect(pictureFloatOffsets([first, { ...next, top: 274 }]).size).toBe(0);
    expect(pictureFloatOffsets([first, { ...next, side: "center" }]).size).toBe(0);
  });

  const placement = { layout: "wrap-right", textAlign: "right", insetPt: 21.5, offsetYPt: 9.25 } as const;

  it("places a question picture on earlier and later sheets, keeping it whole and owned by the same stem", () => {
    const initial = stateFor(q("a"), q("b"), q("c"));
    const state = initial.apply(initial.tr.setNodeAttribute(findChalkLeeImage(initial.doc, "b-img")!.pos, "layout", "wrap-right"));
    const { document } = parseHTML('<section class="chalklee-paper"><main></main></section>');
    const paper = document.querySelector("section")!, dom = document.querySelector("main")!;
    const pageHeight = 800, pitch = pageHeight + DOCUMENT_PAGE_GAP_PX;
    const box = (top: number, height: number) => ({ top, bottom: top + height, height, left: 0, right: 600, width: 600 }) as DOMRect;
    dom.getBoundingClientRect = paper.getBoundingClientRect = () => box(0, pitch * 2 + pageHeight);
    paper.style.cssText = "--chalklee-page-height:800px;--chalklee-page-top-margin:60px;--chalklee-page-content-height:680px";
    const nodes = new Map<number, HTMLElement>();
    const add = (pos: number, rect: DOMRect) => {
      const el = document.createElement("div");
      el.getBoundingClientRect = () => rect;
      Object.defineProperty(el, "getClientRects", { value: () => [rect] });
      nodes.set(pos, el);
    };
    state.doc.forEach((_, pos, index) => {
      const top = pitch * index + 80;
      add(pos, box(top, 200));
      add(pos + 1, box(top, 200));
      add(pos + 2, box(top, 40));
    });
    const other = document.createElement("figure");
    other.dataset.chalkleeImage = "";
    other.dataset.nodeId = "a-img";
    other.getBoundingClientRect = () => ({ ...box(100, 100), left: 500, width: 100 });
    document.elementFromPoint = () => other;
    const view = { dom, state, nodeDOM: (pos: number) => nodes.get(pos), coordsAtPos: (pos: number) =>
      box(pitch * state.doc.resolve(pos).index(0) + 80, 40) } as unknown as EditorView;
    const drop = (y: number) => locateChalkLeeImageDrop(view, state, "b-img", 530, y, { width: 100, height: 100 })!;
    vi.stubGlobal("getComputedStyle", () => paper.style);
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    try {
      for (const [page, blockId] of [[0, "a-p"], [2, "c-p"]] as const) {
        const result = drop(pitch * page + 150);
        expect(result.hint.box.top).toBe(pitch * page + 100);
        const changed = apply(state, chalkLeeDropImageTransaction(state, "b-img", result.drop));
        const placed = findChalkLeeImage(changed.doc, "b-img")!;
        expect(chalkLeeImageMode(placed.node)).toBe("wrap");
        expect(placed.node.attrs.imagePairId).toBeNull();
        expect(changed.doc.resolve(placed.pos).node(1).attrs.id).toBe("b");
        expect(placed.node.attrs.pictureAnchor).toMatchObject({ blockId, offsetPt: 15 });
        const embedded = apply(changed, chalkLeeImageLayoutTransaction(changed, "b-img", "inline"));
        const picture = findChalkLeeImage(embedded.doc, "b-img")!;
        expect(embedded.doc.resolve(picture.pos).parent.attrs.id).toBe("b-p");
        expect(chalkLeeImageMode(picture.node)).toBe("inline");
      }
      expect(drop(-500).hint.box.top).toBe(60);
      expect(drop(2 * pitch + 10).hint.box.top).toBe(2 * pitch + 60);
      expect(drop(3 * pitch + 500).hint.box.top).toBe(2 * pitch + 640);
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(["block", "wrap-right"])("moves a %s image past text while the pointer is still over the original image", layout => {
    const down = layout === "block";
    const picture = schema.nodes.image.create({ ...img().attrs, layout, textAlign: "right" });
    const stem = schema.nodes.questionStem.create({ id: "stem" }, [p("甲", "a"), p("乙", "b"), picture, p("丙", "c"), p("丁", "d")]);
    const state = stateFor(schema.nodes.question.create({ id: "one" }, stem), q("two"));
    const { document } = parseHTML('<main><p></p><p></p><div><figure data-chalklee-image data-node-id="img"><img></figure></div><p></p><p></p></main>');
    const dom = document.querySelector("main")!, image = dom.querySelector("img")!;
    const box = (top: number, height: number, left = 0) => ({ left, right: 600, top, bottom: top + height, width: 600 - left, height }) as DOMRect;
    document.elementFromPoint = () => image;
    dom.getBoundingClientRect = () => box(0, 600);
    image.getBoundingClientRect = () => box(140, 100, 480);
    const blocks = new Map<number, Element>();
    let top = 100;
    stem.forEach((node, offset, index) => {
      const element = dom.children[index];
      const rect = box(top, node === picture ? (down ? 100 : 0) : 20);
      element.getBoundingClientRect = () => rect;
      Object.defineProperty(element, "getClientRects", { value: () => [rect] });
      blocks.set(2 + offset, element);
      top = rect.bottom;
    });
    const pos = findChalkLeeImage(state.doc, "img")!.pos;
    const view = { dom, nodeDOM: (at: number) => blocks.get(at), posAtCoords: () => ({ pos, inside: pos }) } as unknown as EditorView;
    const preview = locateChalkLeeImageDrop(view, state, "img", 540, down ? 198 : 177, { width: 120, height: 100, grabY: down ? .25 : .7 });
    expect(preview?.hint.box.top).toBe(down ? 180 : 100);
    const changed = apply(state, chalkLeeDropImageTransaction(state, "img", preview!.drop));
    const children = changed.doc.firstChild!.firstChild!.content.content;
    expect(children.map(child => child.attrs.id)).toEqual(down ? ["a", "b", "c", "d", "img"] : ["img", "a", "b", "c", "d"]);
    expect(findChalkLeeImage(changed.doc, "img")!.node.attrs).toMatchObject({ layout, offsetYPt: null, assetId: "asset" });
    expect(changed.doc.lastChild).toBe(state.doc.lastChild);
    undo(changed, tr => expect(changed.apply(tr).doc.eq(state.doc)).toBe(true));
  });

  it("keeps the grab point at any zoom and snaps only near an alignment", () => {
    const column = { left: 100, right: 900 };
    const size = { width: 200, height: 100, grabX: .25, grabY: .8 };
    const move = (x: number, y: number, wrap = true) => placeImageAt(x, y, size, column, 100, wrap, 1.5, 980, []);
    expect(move(670, 223)).toEqual({
      placement: { layout: "wrap-right", textAlign: "right", insetPt: 40, offsetYPt: 21.5 },
      box: { left: 620, top: 143, width: 200, height: 100 }
    });
    expect(move(152, 182).placement).toMatchObject({ layout: "wrap-left", insetPt: 0, offsetYPt: 0 });
    expect(move(448, 201, false).placement).toMatchObject({ textAlign: "center", insetPt: 0 });
    expect(move(436, 201, false).placement).toMatchObject({ textAlign: "left", insetPt: 143 });
    expect(move(850, 85).box).toMatchObject({ left: 700, top: 100 });
    const other = { left: 226, right: 346, width: 120, top: 148, bottom: 208 } as DOMRect;
    expect(placeImageAt(279, 226, size, column, 100, true, 1.5, 980, [other]).box).toMatchObject({ left: 226, top: 148 });
  });

  it("repositions a lone picture without adding paragraphs and moves it between questions in one undo step", () => {
    const only = schema.nodes.question.create({ id: "a" }, schema.nodes.questionStem.create({ id: "a-stem" }, img()));
    let state = stateFor(only, q("b"));
    const original = state.doc;
    state = apply(state, chalkLeeDropImageTransaction(state, "img", { kind: "place", pos: 2, placement: { ...placement, layout: "block" } }));
    const moved = state.doc;
    expect(moved.firstChild!.firstChild!.childCount).toBe(1);
    expect(moved.nodeAt(2)!.attrs).toMatchObject({ offsetYPt: 9.25, insetPt: 21.5, assetId: "asset" });
    state = apply(state, chalkLeeDropImageTransaction(state, "img", { kind: "place", pos: only.nodeSize + 2, placement }));
    expect(state.doc.firstChild!.firstChild!.firstChild!.type.name).toBe("paragraph");
    expect(state.doc.lastChild!.firstChild!.firstChild!.attrs).toMatchObject({ ...placement, id: "img", caption: "示意图" });
    const dispatch = (tr: Transaction) => { state = state.apply(tr); };
    undo(state, dispatch);
    expect(state.doc.eq(moved)).toBe(true);
    undo(state, dispatch);
    expect(state.doc.eq(original)).toBe(true);
    redo(state, dispatch);
    expect(state.doc.eq(moved)).toBe(true);
  });

  it("lets a picture placed past its stem reach the questions after it, up to a heading, until it is set in a line", () => {
    const heading = schema.nodes.heading.create({ level: 2 }, schema.text("二、填空题"));
    const initial = stateFor(q("a"), q("b"), heading, q("c"));
    const stem = initial.doc.firstChild!.firstChild!;
    let state = apply(initial, chalkLeeDropImageTransaction(initial, "a-img", { kind: "place", pos: 2 + stem.content.size, placement: { ...placement, free: true } }));
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs).toMatchObject({ ...placement, freeFloat: true });
    // The picture stays in its own stem.
    expect(state.doc.firstChild!.firstChild!.lastChild!.attrs.id).toBe("a-img");
    const flow = (doc: typeof state.doc) => chalkLeeImageFlowDecorations(doc).find().map(decoration => [doc.nodeAt(decoration.from)!.attrs.id, (decoration as unknown as { type: { attrs: Record<string, string> } }).type.attrs["data-image-flow"]]);
    expect(flow(state.doc)).toEqual([["a", "own"], ["b", "beside"]]);
    state = apply(state, chalkLeeImageLayoutTransaction(state, "a-img", "block"));
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs).toMatchObject({ freeFloat: null, offsetYPt: null });
    expect(flow(state.doc)).toEqual([]);
  });

  it("keeps the figure's spacing and clears offsets when embedded or paired", () => {
    const figure = schema.nodes.paragraph.create({ id: "fig", spaceAfterPt: 16 }, schema.nodes.imageInline.create(img().attrs));
    const initial = stateFor(schema.nodes.question.create({ id: "a" }, schema.nodes.questionStem.create({ id: "s" }, [p("字"), figure])), q("b"));
    const state = apply(initial, chalkLeeDropImageTransaction(initial, "img", { kind: "place", pos: 2, placement }));
    expect(state.doc.nodeAt(2)!.attrs).toMatchObject({ ...placement, spaceAfterPt: 16, caption: "示意图" });
    const aligned = apply(state, chalkLeeAlignImageTransaction(state, "img", "right"));
    expect(aligned.doc.nodeAt(2)!.attrs).toMatchObject({ insetPt: null, offsetYPt: 9.25 });
    for (const tr of [chalkLeeImageLayoutTransaction(state, "img", "inline"), chalkLeePairImagesTransaction(state, "img", "b-img")]) {
      expect(findChalkLeeImage(apply(state, tr).doc, "img")!.node.attrs).toMatchObject({ insetPt: null, offsetYPt: null, assetId: "asset" });
    }
  });

  it("draws a picture beside the question before its own until something comes between, and keeps it so in copies", async () => {
    let state = stateFor(q("a"), q("b"));
    const end = state.doc.child(0).nodeSize + 2 + state.doc.child(1).firstChild!.content.size;
    state = apply(state, chalkLeeDropImageTransaction(state, "b-img", { kind: "place", pos: end, placement: { ...placement, free: true, besideQuestionId: "a" } }));
    expect(findChalkLeeImage(state.doc, "b-img")!.node.attrs).toMatchObject({ ...placement, freeFloat: true, besideQuestionId: "a" });
    expect(chalkLeeLiftedPictures(state.doc).map(item => [item.node.attrs.id, item.beside.attrs.id])).toEqual([["b-img", "a"]]);
    // Both questions lay out in the paper's flow, the first holding the picture.
    const flows = chalkLeeImageFlowDecorations(state.doc).find().map(decoration => (decoration as unknown as { type: { attrs: Record<string, string> } }).type.attrs["data-image-flow"]);
    expect(flows).toEqual(["own", "own"]);
    const lifted = state.doc;
    // Copied with the question before it, the picture stays beside that question's copy; copied alone, it goes home.
    const both = regenerateChalkLeeNodeIds({ type: "doc", content: [state.doc.child(0).toJSON(), state.doc.child(1).toJSON()] });
    expect(both.content![1].content![0].content![1].attrs!.besideQuestionId).toBe(both.content![0].attrs!.id);
    const alone = regenerateChalkLeeNodeIds(state.doc.child(1).toJSON());
    expect(alone.content![0].content![1].attrs).toMatchObject({ besideQuestionId: null, offsetYPt: null, freeFloat: true });
    const file = createEmptyChalkLeeDocument("题图");
    file.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as typeof file.content;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(file, [{ id: "asset", path: "assets/asset.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }]));
    expect(schema.nodeFromJSON(reopened.document.content).eq(state.doc)).toBe(true);
    // A paragraph between the two sends it back to its own question, in the same step as the paragraph.
    state = state.apply(closeHistory(state.tr).insert(state.doc.child(0).nodeSize, p("隔开", "between")));
    expect(findChalkLeeImage(state.doc, "b-img")!.node.attrs).toMatchObject({ besideQuestionId: null, offsetYPt: null, freeFloat: true });
    undo(state, tr => { state = state.apply(tr); });
    expect(state.doc.eq(lifted)).toBe(true);
  });

  it("links a picture extending beyond the frame, even when attached to the question's own text", () => {
    const initial = stateFor(q("a"), q("b"));
    const pos = findChalkLeeImage(initial.doc, "a-img")!.pos;
    const anchor: ChalkLeePictureAnchor = { blockId: "a-p", side: "right", insetPt: 0, offsetPt: 45 };
    const state = apply(initial, chalkLeeDropImageTransaction(initial, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    const { document } = parseHTML(`<main class="chalklee-paper" data-zoom="1.5"><article>
      <section class="chalklee-question-object" data-node-id="a"></section>
      <section class="chalklee-question-object" data-node-id="b">
        <figure data-chalklee-image data-node-id="a-img"><span class="chalklee-image-surface"></span></figure>
      </section>
    </article></main>`);
    const dom = document.querySelector("article")!;
    const editor = { state, view: { state, dom } } as unknown as Editor;
    const bounds = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 120, height: bottom - top } as DOMRect);
    dom.querySelector("section")!.getBoundingClientRect = () => bounds(50, 150);
    const picture = dom.querySelector("span")!;
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.stubGlobal("getComputedStyle", () => ({ top: "-4px", bottom: "-4px", left: "-10px", right: "-10px" }));
    try {
      picture.getBoundingClientRect = () => bounds(84, 156);
      expect(outsideQuestionPictures(editor, new Set(["a"])).size).toBe(0);
      picture.getBoundingClientRect = () => bounds(100, 172);
      expect(outsideQuestionPictures(editor, new Set(["b"])).size).toBe(0);
      expect([...outsideQuestionPictures(editor, new Set(["a", "b"]))]).toEqual([["a-img", "a"]]);
      dom.querySelector("section")!.remove();
      expect(outsideQuestionPictures(editor, new Set(["a"])).get("a-img")).toBe("a");
    } finally { vi.unstubAllGlobals(); }
  });

  it("locates a picture on an unmounted page and returns to its owner without editing the document", () => {
    const initial = stateFor(q("a"), q("b"));
    const pos = findChalkLeeImage(initial.doc, "a-img")!.pos;
    const anchor: ChalkLeePictureAnchor = { blockId: "b-p", side: "right", insetPt: 0, offsetPt: 0 };
    let state = apply(initial, chalkLeeDropImageTransaction(initial, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    const { document, window } = parseHTML(`<main class="chalklee-paper"><article>
      <section class="chalklee-question-object" data-node-id="a"></section>
    </article></main>`);
    const dom = document.querySelector("article")!;
    const view = { dom, get state() { return state; }, focus() {}, dispatch(tr: Transaction) { state = state.apply(tr); } };
    const editor = { view, get state() { return state; } } as unknown as Editor;
    vi.stubGlobal("CSS", { escape: (value: string) => value });
    vi.stubGlobal("CustomEvent", window.CustomEvent);
    vi.stubGlobal("requestAnimationFrame", (callback: () => void) => callback());
    vi.stubGlobal("getComputedStyle", () => ({}));
    try {
      expect(outsideQuestionPictures(editor, new Set(["a"])).get("a-img")).toBe("a");
      state = state.apply(state.tr.setSelection(NodeSelection.create(state.doc, 0)));
      state = state.apply(state.tr.insert(0, p("新增内容", "before")));
      const doc = state.doc;
      goToQuestionPicture(editor, "a", "a-img");
      expect(doc.nodeAt(state.selection.from)?.attrs.id).toBe("a-img");
      goToQuestionPicture(editor, "a");
      expect(doc.nodeAt(state.selection.from)?.attrs.id).toBe("a");
      expect(state.selection.to - state.selection.from).toBe(doc.child(1).nodeSize);
      expect(state.doc).toBe(doc);
    } finally { vi.unstubAllGlobals(); }
  });

  it("renders once at the visible end of a long-distance placement and follows it on redo", () => {
    const first = q("a"), middle = q("b"), last = q("c");
    const at = first.nodeSize + middle.nodeSize;
    const initial = stateFor(first, middle, last);
    const anchor: ChalkLeePictureAnchor = { blockId: "c-p", textOffset: 1, offsetPt: 4, side: "left", insetPt: 8 };
    const pos = findChalkLeeImage(initial.doc, "a-img")!.pos;
    let state = apply(initial, chalkLeeDropImageTransaction(initial, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    const { doc } = state;
    const hidden = { hidden: new Set<string>() };
    expect(picturesInWindow(doc, 0, at, 0, hidden)).toEqual({ visible: [], outside: [pos] });
    const end = picturesInWindow(doc, at, doc.content.size, 0, hidden);
    expect(end.visible).toHaveLength(1);
    expect(end.visible[0]).toMatchObject({ pos, remote: true, owner: { pos: at } });
    const measured = picturesInWindow(doc, at, doc.content.size, at, hidden);
    expect(measured.visible[0].owner.pos).toBe(0);
    expect(pictureDependencies(doc, 1, 2)).toEqual([]);
    expect(pictureDependencies(doc, 2, 3)).toEqual([doc.nodeAt(pos)]);
    undo(state, tr => { state = state.apply(tr); });
    expect(picturePagePosition(state.doc, pos, hidden)).toBe(pos);
    expect(pictureDependencies(state.doc, 2, 3)).toEqual([]);
    redo(state, tr => { state = state.apply(tr); });
    expect(picturePagePosition(state.doc, pos, hidden)).toBe(at + 4);
    const { document } = parseHTML('<main data-column-count="2"></main>');
    const paper = document.querySelector("main")!;
    expect(picturePagePosition(state.doc, pos, pictureVisibility(paper))).toBe(pos);
    paper.dataset.columnCount = "1";
    expect(picturePagePosition(state.doc, pos, pictureVisibility(paper))).toBe(at + 4);
    expect(findChalkLeeImage(state.doc, "a-img")!.pos).toBe(pos);
  });

  it("keeps the section's wrapping in later column measurements until a page break", () => {
    const free = schema.nodes.image.create({ ...img().attrs, layout: "wrap-left", freeFloat: true });
    const page = { ...createEmptyChalkLeeDocument("看图").appearance.page, columnCount: 2 };
    const doc = schema.nodes.doc.create({ runtimePage: page }, [free, p(), q("a"), schema.nodes.pageBreak.create(), q("b")]);
    const range = paperRange(doc, 2, 5);
    const marks = chalkLeeImageFlowDecorations(range.doc).find();
    expect(marks.map(m => [m.from, m.to])).toEqual([[0, q("a").nodeSize]]);
    expect(chalkLeeImageFlowDecorations(paperRange(doc, 4, 5).doc).find()).toHaveLength(0);
  });

  it("falls back to the original question only when a distant solution is hidden", () => {
    const solution = schema.nodes.questionAnalysis.create({ id: "analysis" }, [p("解答", "solution")]);
    const target = schema.nodes.question.create({ id: "target" }, [q("other").firstChild!, solution]);
    const initial = stateFor(target, q("source"));
    const pos = findChalkLeeImage(initial.doc, "source-img")!.pos;
    const anchor: ChalkLeePictureAnchor = { blockId: "solution", textOffset: 1, offsetPt: 0, side: "right", insetPt: 0 };
    const { doc } = apply(initial, chalkLeeDropImageTransaction(initial, "source-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    const student = { hidden: new Set(["questionAnalysis"]) };
    const teacher = { hidden: new Set<string>() };
    expect(picturesInWindow(doc, 0, target.nodeSize, 0, student).visible).toHaveLength(0);
    expect(picturesInWindow(doc, target.nodeSize, doc.content.size, 0, student).visible[0]).toMatchObject({ pos, hidden: true });
    expect(picturesInWindow(doc, 0, target.nodeSize, 0, teacher).visible[0]).toMatchObject({ pos, remote: true });
    expect(picturePagePosition(doc, pos, student)).toBe(target.nodeSize);
    expect(picturePagePosition(doc, pos, teacher)).toBeLessThan(target.nodeSize);
    expect(doc.nodeAt(pos)?.attrs.pictureAnchor).toEqual(anchor);
    expect(unchangedPaperBlocks(initial.doc, doc)).toBe(0);
    expect(unchangedPaperBlocks(doc, initial.doc)).toBe(0);
    expect(unchangedPaperBlocks(doc, doc)).toBe(2);
  });

  it("keeps whole-question offsets on one student page even when only the other question is mounted", () => {
    const solution = schema.nodes.questionAnalysis.create({ id: "analysis" }, [p("解答", "solution")]);
    const other = schema.nodes.question.create({ id: "other" }, [q("other").firstChild!, solution]);
    const initial = stateFor(q("a"), other);
    const pos = findChalkLeeImage(initial.doc, "a-img")!.pos;
    const anchor: ChalkLeePictureAnchor = { blockId: "other", side: "right", insetPt: 6, offsetPt: 120 };
    const { doc } = apply(initial, chalkLeeDropImageTransaction(initial, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    const { document } = parseHTML('<main class="hide-analysis hide-answers"></main>');
    const paper = document.querySelector("main")!;
    const heights = new WeakMap<typeof doc, number>();
    const end = doc.firstChild!.nodeSize;
    const targets = studentPictureTargets(paper, doc, heights);
    expect([...targets].map(block => block.pos)).toEqual([end]);
    const student = pictureVisibility(paper);
    heights.set(other, 85);
    expect(picturePagePosition(doc, pos, student)).toBe(0);
    expect(picturesInWindow(doc, end, doc.content.size, end, student).visible).toHaveLength(0);
    expect(picturesInWindow(doc, 0, end, 0, student).visible[0]).toMatchObject({ pos, hidden: true });
    heights.set(other, 150);
    expect(picturePagePosition(doc, pos, student)).toBe(end);
    expect(picturesInWindow(doc, 0, end, 0, student).outside).toEqual([pos]);
    expect(picturesInWindow(doc, end, doc.content.size, end, student).visible[0]).toMatchObject({ remote: true });
    expect(doc.nodeAt(pos)?.attrs.pictureAnchor).toEqual(anchor);
    expect(unchangedPaperBlocks(doc, stateFor(doc.firstChild!, q("other")).doc)).toBe(0);
  });

  it("keeps text references inside and after a question when its figure leaves a paragraph", () => {
    const line = schema.nodes.paragraph.create({ id: "figure-line" }, schema.nodes.imageInline.create({ id: "figure", assetId: "asset" }));
    const middle = schema.nodes.question.create({ id: "b" }, schema.nodes.questionStem.create({ id: "b-stem" }, [line, p("读图", "b-p")]));
    const { doc } = stateFor(q("a"), middle, q("c"));
    let state = EditorState.create({ schema, doc, plugins: [history(), pictureAnchorPlugin()] });
    const place = (id: string, blockId: string) => {
      const image = findChalkLeeImage(state.doc, id)!;
      const pos = image.node.isInline ? state.doc.resolve(image.pos).before() : image.pos;
      const anchor: ChalkLeePictureAnchor = { blockId, textOffset: 1, offsetPt: 0, side: "right", insetPt: 4 };
      state = apply(state, chalkLeeDropImageTransaction(state, id, { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    };
    const target = (id: string) => {
      const { pos } = findChalkLeeImage(state.doc, id)!;
      return picturePagePosition(state.doc, pos, { hidden: new Set() });
    };
    place("a-img", "c-p");
    place("c-img", "figure-line");
    const before = target("a-img"), start = doc.firstChild!.nodeSize;
    expect(target("c-img")).toBe(start + 4);
    place("figure", "b-p");
    expect(target("figure")).toBe(start + 5);
    expect(target("a-img")).toBe(before - 2);
    // The removed paragraph can no longer host another picture. Fall back to its owner.
    expect(target("c-img")).toBe(start + state.doc.child(1).nodeSize);
    expect(pictureDependencies(state.doc, 2, 3)).toEqual([findChalkLeeImage(state.doc, "a-img")!.node]);
  });

  it("shows each picture once when both versions, local pictures and distant owners share a page", () => {
    const { doc } = stateFor(q("a"), q("b"), q("c"), q("d"));
    let state = EditorState.create({ schema, doc, plugins: [history(), pictureAnchorPlugin()] });
    const move = (from: string, to: string, student = false) => {
      const id = from + "-img", pos = findChalkLeeImage(state.doc, id)!.pos;
      const anchor: ChalkLeePictureAnchor = { blockId: to + "-p", textOffset: 1, offsetPt: 2, side: "left", insetPt: 4 };
      state = apply(state, chalkLeeDropImageTransaction(state, id, { kind: "place", pos, placement: { ...placement, free: true, anchor, student } }));
    };
    const start = doc.child(0).nodeSize + doc.child(1).nodeSize;
    const onThird = (student = false) => picturesInWindow(state.doc, start, start + state.doc.child(2).nodeSize, start,
      { hidden: new Set(student ? ["questionAnswer", "questionAnalysis"] : []) }).visible.map(item => item.node.attrs.id);
    move("a", "c");
    move("a", "c", true);
    move("c", "c");
    move("d", "c");
    expect(onThird()).toEqual(["a-img", "c-img", "d-img"]);
    expect(onThird(true)).toEqual(onThird());
    move("a", "b");
    expect(onThird()).toEqual(["c-img", "d-img"]);
    expect(onThird(true)).toEqual(["a-img", "c-img", "d-img"]);
    state = state.apply(state.tr.insertText("新增", start + 3));
    for (const id of ["c-img", "d-img"]) expect(findChalkLeeImage(state.doc, id)!.node.attrs.pictureAnchor.textOffset).toBe(3);
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs).toMatchObject({
      pictureAnchor: { blockId: "b-p", textOffset: 1 }, studentAnchor: { blockId: "c-p", textOffset: 3 }
    });
  });

  it("tracks text in the next question without transferring the picture or copying an external reference", () => {
    const initial = stateFor(q("a"), q("b"));
    let state = EditorState.create({ schema, doc: initial.doc, plugins: [history(), pictureAnchorPlugin()] });
    const anchor: ChalkLeePictureAnchor = { blockId: "b-p", textOffset: 1, offsetPt: 4, side: "left", insetPt: 8 };
    const pos = findChalkLeeImage(state.doc, "a-img")!.pos;
    state = apply(state, chalkLeeDropImageTransaction(state, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor } }));
    state = state.apply(state.tr.insertText("新增", state.doc.firstChild!.nodeSize + 3));
    expect(findChalkLeeImage(state.doc, "a-img")!.node.attrs.pictureAnchor.textOffset).toBe(3);
    const single = regenerateChalkLeeNodeIds(state.doc.firstChild!.toJSON());
    const image = single.content![0].content![1];
    expect(image.attrs!.assetId).toBe("asset");
    expect(image.attrs!.pictureAnchor?.blockId).toBeUndefined();
    const together = regenerateChalkLeeNodeIds(state.doc.toJSON()).content!;
    expect(together[0].content![0].content![1].attrs!.pictureAnchor.blockId).toBe(together[1].content![0].content![0].attrs!.id);
  });

  it("keeps the picture with its owner and restores the two positions after edits, copying and reopening", async () => {
    const initial = stateFor(q("a"), q("b"));
    let state = EditorState.create({ schema, doc: initial.doc, plugins: [history(), pictureAnchorPlugin()] });
    const place = (anchor: ChalkLeePictureAnchor, student = false) => {
      const pos = findChalkLeeImage(state.doc, "a-img")!.pos;
      state = apply(state, chalkLeeDropImageTransaction(state, "a-img", { kind: "place", pos, placement: { ...placement, free: true, anchor, student } }));
    };
    const main: ChalkLeePictureAnchor = { blockId: "a-p", textOffset: 1, offsetPt: -2, side: "right", insetPt: 21.5 };
    const other: ChalkLeePictureAnchor = { offsetPt: 240, side: "left", insetPt: 10 };
    const image = () => findChalkLeeImage(state.doc, "a-img")!.node.attrs;
    place(main);
    place(other, true);
    expect(image()).toMatchObject({ pictureAnchor: main, studentAnchor: other });
    state = state.apply(closeHistory(state.tr).insertText("新增", 3));
    expect(image().pictureAnchor.textOffset).toBe(3);
    undo(state, tr => { state = state.apply(tr); });
    expect(image().pictureAnchor).toEqual(main);
    // Removing a neighbour changes neither the placement nor the image's owner.
    state = state.apply(closeHistory(state.tr).delete(state.doc.firstChild!.nodeSize, state.doc.content.size));
    expect(image().studentAnchor).toEqual(other);
    const copy = regenerateChalkLeeNodeIds(state.doc.firstChild!.toJSON());
    const stem = copy.content![0].content!;
    expect(stem[1].attrs!.pictureAnchor.blockId).toBe(stem[0].attrs!.id);
    expect(stem[1].attrs!.studentAnchor).toEqual(other);
    const { document } = parseHTML("<html><body></body></html>");
    document.body.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(state.doc.content, { document: document as never }) as never);
    const pasted = DOMParser.fromSchema(schema).parse(document.body as never);
    expect(findChalkLeeImage(pasted, "a-img")!.node.attrs).toMatchObject({ pictureAnchor: main, studentAnchor: other });
    const file = createEmptyChalkLeeDocument("题图");
    file.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as typeof file.content;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(file, [{ id: "asset", path: "assets/asset.png", mediaType: "image/png", data: new Uint8Array([1]) }]));
    expect(schema.nodeFromJSON(reopened.document.content).eq(state.doc)).toBe(true);
    state = apply(state, chalkLeeImageLayoutTransaction(state, "a-img", "block"));
    expect(image()).toMatchObject({ pictureAnchor: null, studentAnchor: null, freeFloat: null });
  });

  it("round-trips positioned pictures through the clipboard and an archive", async () => {
    const initial = stateFor(img(), p("图旁文字"));
    const state = apply(initial, chalkLeeDropImageTransaction(initial, "img", { kind: "place", pos: 0, placement: { ...placement, free: true } }));
    const { document } = parseHTML("<html><body></body></html>");
    const fragment = DOMSerializer.fromSchema(schema).serializeFragment(state.doc.content, { document: document as never });
    document.body.appendChild(fragment as never);
    const pasted = DOMParser.fromSchema(schema).parse(document.body as never);
    expect(pasted.firstChild!.attrs).toMatchObject({ ...placement, freeFloat: true });
    const file = createEmptyChalkLeeDocument("题图");
    file.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as typeof file.content;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(file, [{ id: "asset", path: "assets/asset.png", mediaType: "image/png", data: new Uint8Array([1, 2, 3]) }]));
    expect(schema.nodeFromJSON(reopened.document.content).eq(state.doc)).toBe(true);
    expect(reopened.assets.asset).toEqual(new Uint8Array([1, 2, 3]));
  });
});

describe("image persistence", () => {
  it.each(["image", "imageInline"])("preserves %s clipboard metadata without copying row membership", type => {
    const { document } = parseHTML("<html><body></body></html>");
    const node = schema.nodes[type].create({ ...img().attrs, src: "data:image/png;base64,AAAA", imagePairId: "pair-source" });
    const parent = type === "imageInline" ? schema.nodes.paragraph.create(null, node) : node;
    const dom = DOMSerializer.fromSchema(schema).serializeNode(parent, { document: document as never });
    document.body.appendChild(dom as never);
    const parsed = DOMParser.fromSchema(schema).parse(document.body as never);
    const image = findChalkLeeImage(parsed, "img")!.node;
    expect(image.attrs.assetId).toBe("asset");
    expect(image.attrs.widthPt).toBe(120);
    expect(image.attrs.caption).toBe("示意图");
    expect(image.attrs.src).toBe("data:image/png;base64,AAAA");
    expect(image.attrs.layout).toBe(type === "image" ? null : "block");
    expect(image.attrs.imagePairId).toBeNull();
    expect(image.type.name).toBe(type);
  });

  it("round-trips inline, wrap and paired attributes; semantic validation checks inline assets/ids", async () => {
    let state = stateFor(q("a"), q("b"), p("正文", "body"), img("inline"), img("wrap"));
    state = apply(state, chalkLeePairImagesTransaction(state, "a-img", "b-img"));
    state = apply(state, chalkLeeImageLayoutTransaction(state, "inline", "inline"));
    state = apply(state, chalkLeeImageLayoutTransaction(state, "wrap", "wrap-left"));
    const document = createEmptyChalkLeeDocument("图片排版");
    document.content = sanitizeChalkLeeEditorJson(state.doc.toJSON()) as typeof document.content;
    const reopened = await readChalkLeeArchive(await createChalkLeeArchive(document));
    const doc = schema.nodeFromJSON(reopened.document.content);
    expect(doc.eq(state.doc)).toBe(true);
    expect(validateChalkLeeSemantics(reopened.document)).toEqual([]);
    expect(validateChalkLeeSemantics(reopened.document, reopened.manifest).some(i => i.code === "missing-asset" && i.path.includes("content"))).toBe(true);
  });
});
