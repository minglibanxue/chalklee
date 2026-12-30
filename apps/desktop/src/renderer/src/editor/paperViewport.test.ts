import { Editor, getSchema, Node } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { parseHTML } from "linkedom";
import { describe, expect, it, vi } from "vitest";
import { installNodeViewPortals } from "./nodeViewPortals";
import { ChalkLeeFrontSpacerExtension } from "./extensions/frontSpacer";
import { chalkLeeColumnBreakTransaction, ChalkLeePaginationGapsExtension } from "./extensions/pageGaps";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import { ChalkLeeTransientAnswerSpaceExtension } from "./transientAnswerSpace";
import { ChalkLeeSolutionsAppendixExtension } from "./solutionsAppendix";
import { createPaperMeasurer } from "./paperMeasurement";
import { paperSnapshot, preparePaperTarget } from "./paperSession";
import { paperBlockOffset, paperHeadingCounts } from "./paperRange";
import { paginateChalkLeeFlow } from "./pagination";
import { pageBufferBlocks, PaperTiles, resumePaperFlow } from "./paperTiles";
import { attachPaperViewport, deferPaperSelectionScroll, needsPaperViewport, paperViewport, subscribePaperPages, virtualizePaper, visiblePaperBlocks } from "./paperViewport";

const schema = getSchema([StarterKit]);
const paragraph = (id: number) => schema.nodes.paragraph.create(null, schema.text("第" + id + "段"));
const original = schema.nodes.doc.create(null, Array.from({ length: 120 }, (_, i) => paragraph(i)));

describe("paged editor", () => {
  it("preserves offsets before, within and after a view, including a suspended view", () => {
    for (const [from, to] of [[0, 0], [0, 16], [54, 58], [118, 120]]) {
      const { node, start, end } = visiblePaperBlocks(original, from, to);
      expect(node.content.size).toBe(original.content.size);
      expect(node.slice(start, end).eq(original.slice(start, end))).toBe(true);
      expect(node.childCount).toBe(to - from + Number(start > 0) + Number(end < original.content.size));
    }
  });

  it("windows image and formula heavy papers even when their questions contain most of the blocks", () => {
    const paper = (type: string, count: number) => ({
      type: "doc", content: Array.from({ length: 180 }, () => ({
        type: "question", content: [{ type: "questionStem", content: [
          { type: "paragraph", content: Array.from({ length: count }, () => ({ type })) }
        ] }]
      }))
    });
    expect(needsPaperViewport(paper("imageInline", 2))).toBe(true);
    expect(needsPaperViewport(paper("mathInline", 20))).toBe(true);
    expect(needsPaperViewport(paper("text", 1))).toBe(false);
    const placed = { type: "image", attrs: { pictureAnchor: { side: "left", insetPt: 0, offsetPt: 0 } } };
    expect(needsPaperViewport({ type: "doc", content: Array(80).fill(placed) })).toBe(true);
    expect(needsPaperViewport({ type: "doc", content: Array(8).fill(placed) })).toBe(false);
    const illustrated = paper("mathInline", 18).content.slice(0, 36);
    expect(needsPaperViewport({ type: "doc", content: illustrated })).toBe(false);
    for (const question of illustrated) question.content[0].content[0].content.push({ type: "imageInline" });
    expect(needsPaperViewport({ type: "doc", content: illustrated })).toBe(true);
  });

  it("recognizes long chapters, nested image collections and explicit pages before the first layout", () => {
    const chapter = { type: "paragraph", content: [{ type: "text", text: "正文".repeat(500) }] };
    const group = { type: "questionGroup", content: Array(8).fill({ type: "imageInline" }) };
    expect(needsPaperViewport({ content: Array(142).fill(chapter) })).toBe(true);
    expect(needsPaperViewport({ content: Array(18).fill(group) })).toBe(true);
    expect(needsPaperViewport({ content: Array(90).fill({ type: "pageBreak" }) })).toBe(true);
    expect(needsPaperViewport({ content: [chapter, group] })).toBe(false);
  });

  it("starts short exercises and chapters on demand when their styles request separate sheets", () => {
    const exercise = { type: "question", attrs: { runtimeStyle: { "--chalklee-break-before": "page" } } };
    expect(needsPaperViewport({ content: Array(142).fill(exercise) })).toBe(true);
    expect(needsPaperViewport({ content: Array(72).fill({ type: "questionGroup", content: [exercise] }) })).toBe(false);
    const attrs = { runtimeLayout: { styles: { paragraphs: { h1: { id: "h1", look: { pageBreakBefore: true } } } } } };
    const headings = (level: number) => Array(72).fill({ type: "heading", attrs: { level } });
    expect(needsPaperViewport({ attrs, content: headings(1) })).toBe(true);
    expect(needsPaperViewport({ attrs, content: headings(2) })).toBe(false);
  });

  it("recognizes framed exercises and only counts page breaks for the parts actually present", () => {
    const framed = { type: "question", attrs: { runtimeClassFrame: { name: "example" } } };
    expect(needsPaperViewport({ content: Array(180).fill(framed) })).toBe(true);
    expect(needsPaperViewport({ content: Array(10).fill(framed) })).toBe(false);
    const style = { id: "q.2.analysis", look: { pageBreakBefore: true } };
    const attrs = { runtimeLayout: { styles: { paragraphs: { [style.id]: style } } } };
    const exercise = (category: number, part: string) => Array(90).fill({
      type: "question", attrs: { category }, content: [{ type: part, content: [{ type: "paragraph" }] }]
    });
    expect(needsPaperViewport({ attrs, content: exercise(2, "questionAnalysis") })).toBe(true);
    expect(needsPaperViewport({ attrs, content: exercise(2, "questionAnswer") })).toBe(false);
    expect(needsPaperViewport({ attrs, content: exercise(3, "questionAnalysis") })).toBe(false);
  });

  it("reserves the cover and contents once in the full flow and outside paged body ranges", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const doc = Node.create({
      name: "doc", topNode: true, content: "block+",
      addAttributes: () => ({
        runtimeLayout: { default: { cover: {}, tableOfContents: {} }, rendered: false },
        runtimePage: { default: createEmptyChalkLeeDocument("教材").appearance.page, rendered: false }
      })
    });
    const content = original.toJSON();
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false,
      extensions: [StarterKit.configure({ document: false }), doc, ChalkLeeFrontSpacerExtension], content,
      onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
    });
    try {
      const view = editor.view, paper = paperSnapshot(editor);
      const spacer = () => view.dom.querySelector<HTMLElement>("[data-chalklee-front-spacer]")?.dataset.pages;
      expect(spacer()).toBeUndefined();
      paperViewport(editor)!.expand();
      expect(spacer()).toBe("2");
      attachPaperViewport(editor);
      paperViewport(editor)!.show(0, 8);
      expect(spacer()).toBeUndefined();
      expect(paperSnapshot(editor)).toBe(paper);
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("returns to a local view after a full layout without changing undo, selection or sheet subscriptions", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const editor = new Editor({ element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content: original.toJSON() });
    const observed: (number | undefined)[] = [];
    const unsubscribe = subscribePaperPages(editor, () => observed.push(paperViewport(editor)?.pages?.first));
    try {
      const view = editor.view, doc = editor.state.doc;
      const pos = paperBlockOffset(doc, 90) + 1;
      const tr = editor.state.tr.insertText("改", pos);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)));
      const edited = editor.state;
      for (let pass = 0; pass < 2; pass++) {
        attachPaperViewport(editor);
        const local = paperViewport(editor)!;
        local.showPages(70, 72);
        local.show(87, 94);
        expect(view.dom.textContent).toContain("改第90段");
        expect(view.dom.textContent).not.toContain("第1段");
        expect(editor.state).toBe(edited);
        if (!pass) {
          local.expand();
          expect(view.dom.textContent).toContain("第1段");
        }
      }
      expect(observed).toEqual([62, undefined, 62]);
      expect(editor.commands.undo()).toBe(true);
      expect(paperSnapshot(editor).eq(doc)).toBe(true);
      expect(editor.commands.redo()).toBe(true);
      expect(paperSnapshot(editor).eq(edited.doc)).toBe(true);
    } finally {
      unsubscribe();
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("measures a question together with its introduction across a dense formula boundary", () => {
    const math = Node.create({ name: "mathInline", group: "inline", inline: true, atom: true });
    const question = Node.create({ name: "question", group: "block", content: "paragraph+" });
    const schema = getSchema([StarterKit, math, question]);
    const formulas = (count: number) => schema.nodes.paragraph.create(null, [
      schema.text("观察下列各式"), ...Array.from({ length: count }, () => schema.nodes.mathInline.create())
    ]);
    const intro = [formulas(25), formulas(2)];
    const exercise = schema.nodes.question.create(null, formulas(2));
    const doc = schema.nodes.doc.create(null, [...intro, exercise]);
    const tiles = new PaperTiles();
    const first = tiles.range(doc, 0);
    expect(first.end).toBe(1);
    expect(first.right).toBe(doc.childCount);
    expect(tiles.range(doc, first.end).left).toBe(0);
    expect(tiles.range(doc, 2).left).toBe(0);
    tiles.remember(doc, 0, first.end, first.left, first.right, [], 0);
    expect(tiles.lookup(schema.nodes.doc.create(null, [...intro, formulas(2)]), 0)).toBeUndefined();
  });

  it("continues heading numbers across ranges and starts lower levels again at the next chapter", () => {
    const heading = (level: number) => schema.nodes.heading.create({ level }, schema.text("标题"));
    const doc = schema.nodes.doc.create(null, [heading(1), heading(2), paragraph(1), heading(3), heading(4), heading(3), heading(2)]);
    expect(paperHeadingCounts(doc, 5, 2)).toEqual([1, 1, 1]);
    expect(paperHeadingCounts(doc, 6, 2)).toEqual([1, 2, 0]);
    expect(paperHeadingCounts(doc, 7, 2)).toEqual([2, 0, 0]);
    expect(paperHeadingCounts(doc, 7, 1)).toEqual([1, 2, 0]);
  });

  it("defers offscreen formula groups on open without shortening the editable document", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const math = Node.create({ name: "mathInline", group: "inline", inline: true, atom: true, renderHTML: () => ["span", { "data-formula": "" }] });
    const content = { type: "doc", content: Array.from({ length: 40 }, (_, i) => ({ type: "paragraph", content: [
      { type: "text", text: "第" + i + "题" }, ...Array.from({ length: 60 }, () => ({ type: "mathInline" }))
    ] })) };
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit, math], content,
      onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
    });
    try {
      expect(editor.view.dom.querySelectorAll("[data-formula]")).toHaveLength(60);
      expect(editor.state.doc.childCount).toBe(40);
      paperViewport(editor)!.show(39, 40);
      expect(editor.view.dom.textContent).toContain("第39题");
      expect(editor.state.doc.firstChild?.textContent).toBe("第0题");
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("updates a manual break in the same mounted range without changing the caret or history", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const pageBreak = Node.create({ name: "pageBreak", group: "block", renderHTML: () => ["div", { "data-chalklee-page-break": "" }] });
    const content = original.toJSON();
    content.content.splice(37, 0, { type: "pageBreak" });
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit, pageBreak, ChalkLeePaginationGapsExtension], content,
      onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
    });
    try {
      const viewport = paperViewport(editor)!, { doc } = editor.state;
      const pos = paperBlockOffset(doc, 38);
      viewport.show(34, 43);
      editor.commands.setTextSelection(pos + 1);
      for (const emptyColumns of [1, 2, 0]) {
        const decorations = chalkLeeColumnBreakTransaction(editor, [{ pos, emptyColumns }]);
        viewport.show(34, 43, false, { decorations, beforeSelection() {} });
        expect(editor.view.dom.querySelectorAll(".chalklee-column-page-skip > span")).toHaveLength(emptyColumns);
        expect(editor.state.selection.head).toBe(pos + 1);
      }
      expect(editor.state.doc).toBe(doc);
      expect(editor.can().undo()).toBe(false);
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the overlapping page and its text positions mounted in either scroll direction", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const content = original.toJSON();
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
      onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
    });
    try {
      const viewport = paperViewport(editor)!, view = editor.view;
      viewport.show(10, 50);
      const pos = paperBlockOffset(view.state.doc, 35);
      editor.commands.setTextSelection(pos + 2);
      const paragraph = view.nodeDOM(pos)!;
      for (const from of [30, 10]) {
        viewport.show(from, from + 40);
        expect(view.nodeDOM(pos)).toBe(paragraph);
        expect(view.posAtDOM(paragraph, 0)).toBe(pos + 1);
        expect(view.state.selection.head).toBe(pos + 2);
        expect(view.dom.querySelectorAll("p")).toHaveLength(40);
      }
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("measures a background batch at the zoom applied while it was waiting to paint", async () => {
    const { window, document } = parseHTML('<html><body><div class="chalklee-paper" data-zoom="1"><main class="chalklee-editor-surface"></main></div></body></html>');
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const paper = document.querySelector<HTMLElement>(".chalklee-paper")!;
    vi.stubGlobal("requestAnimationFrame", (paint: FrameRequestCallback) => {
      paper.dataset.zoom = "0.65";
      paint(0);
    });
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit],
      content: original.toJSON(), onBeforeCreate: ({ editor }) => installNodeViewPortals(editor)
    });
    try {
      const batch = createPaperMeasurer(editor, editor.state.doc);
      Object.defineProperty(batch.content, "getClientRects", { value: () => [] });
      const visible = editor.state.doc;
      expect(await batch.readRange(visible, 1000, () => true)).toBe(.65);
      batch.destroy();
      expect(editor.state.doc).toBe(visible);
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps automatic room and collected answers at their original offsets in a measurement batch", async () => {
    const { window, document } = parseHTML('<html><body><main class="chalklee-editor-surface"></main></body></html>');
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    const block = (name: string) => Node.create({
      name, group: "block", content: "block*", renderHTML: () => ["div", 0],
      addAttributes: () => ({ runtimeAuto: { default: null }, id: { default: null } })
    });
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, content: original.toJSON(),
      extensions: [StarterKit, block("questionStem"), block("answerLines"), block("outputAppendix"),
        ChalkLeeTransientAnswerSpaceExtension, ChalkLeeSolutionsAppendixExtension],
      onBeforeCreate: ({ editor }) => installNodeViewPortals(editor)
    });
    try {
      const range = editor.schema.nodeFromJSON({ type: "doc", content: [
        { type: "questionStem", attrs: { id: "s" }, content: [
          { type: "paragraph" }, { type: "answerLines", attrs: { runtimeAuto: 1 }, content: [{ type: "paragraph" }] }
        ] },
        { type: "paragraph" }, { type: "outputAppendix", content: [{ type: "paragraph" }] }
      ] });
      const batch = createPaperMeasurer(editor, range);
      await Promise.resolve();
      expect(batch.measure.state.doc.eq(range)).toBe(true);
      expect(batch.measure.view.nodeDOM(range.firstChild!.nodeSize)?.nodeName).toBe("P");
      batch.destroy();
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("mounts the requested review position and drops a previous check while pagination catches up", async () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    vi.stubGlobal("requestAnimationFrame", (paint: FrameRequestCallback) => queueMicrotask(() => paint(0)));
    Object.defineProperty(document, "getSelection", { value: () => null });
    const content = original.toJSON();
    const editor = new Editor({
      element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
      onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
    });
    try {
      const range = paperViewport(editor)!;
      range.show(0, 5);
      const next = paperBlockOffset(editor.state.doc, 105);
      range.reveal = pos => {
        if (pos !== next) return false;
        range.show(104, 108);
        return true;
      };
      const previous = preparePaperTarget(editor, paperBlockOffset(editor.state.doc, 75));
      expect(await preparePaperTarget(editor, next)).toBe(true);
      expect(await previous).toBe(false);
      expect(editor.view.nodeDOM(next)?.textContent).toBe("第105段");
      expect(preparePaperTarget(editor, next)).toBeUndefined();
    } finally {
      editor.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("defers scrolling to an unmounted question through replacement and undo", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let editor: Editor | undefined;
    try {
      const content = original.toJSON();
      editor = new Editor({
        element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
        editorProps: { handleScrollToSelection: deferPaperSelectionScroll },
        onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
      });
      const view = editor.view, doc = view.state.doc, viewport = paperViewport(editor)!;
      const at = paperBlockOffset(doc, 5);
      editor.commands.setNodeSelection(at);
      expect(deferPaperSelectionScroll(view)).toBe(false);
      viewport.show(80, 90);
      const reveal = vi.fn(() => false);
      viewport.reveal = reveal;
      const tr = view.state.tr.replaceWith(at, at + doc.child(5).nodeSize,
        view.state.schema.nodes.paragraph.create(null, view.state.schema.text("第999段")));
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)).scrollIntoView());
      expect(deferPaperSelectionScroll(view)).toBe(true);
      expect(reveal).toHaveBeenCalledWith(at);
      expect(view.state.doc.child(5).textContent).toBe("第999段");
      expect(editor.commands.undo()).toBe(true);
      expect(view.state.doc.eq(doc)).toBe(true);
      expect(deferPaperSelectionScroll(view)).toBe(true);
      viewport.show(5, 9);
      expect(deferPaperSelectionScroll(view)).toBe(false);
      viewport.show(0, 5);
      expect(deferPaperSelectionScroll(view)).toBe(true);
      viewport.expand();
      expect(deferPaperSelectionScroll(view)).toBe(false);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("reveals the original caret when undoing an insertion at the end of a long paper", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let editor: Editor | undefined;
    try {
      const content = original.toJSON();
      editor = new Editor({
        element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
        editorProps: { handleScrollToSelection: deferPaperSelectionScroll },
        onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
      });
      const view = editor.view, viewport = paperViewport(editor)!;
      const { doc, selection } = view.state;
      const at = doc.content.size;
      const tr = view.state.tr.insert(at, view.state.schema.nodes.paragraph.create());
      view.dispatch(tr.setSelection(NodeSelection.create(tr.doc, at)));
      viewport.show(115, 121);
      const reveal = vi.fn(() => false);
      viewport.reveal = reveal;
      expect(editor.commands.undo()).toBe(true);
      expect(view.state.doc.eq(doc)).toBe(true);
      expect(view.state.selection.eq(selection)).toBe(true);
      expect(deferPaperSelectionScroll(view)).toBe(true);
      expect(reveal).toHaveBeenCalledWith(selection.head);
      viewport.show(0, 10);
      expect(deferPaperSelectionScroll(view)).toBe(false);
      expect(editor.commands.redo()).toBe(true);
      expect(view.state.doc.eq(tr.doc)).toBe(true);
      expect(reveal).toHaveBeenCalledWith(at);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the whole revision, selection and history when views are replaced and folded", () => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let editor: Editor | undefined;
    try {
      const content = original.toJSON();
      editor = new Editor({
        element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit], content,
        onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
      });
      const view = editor.view, doc = paperSnapshot(editor);
      const mounted = paperViewport(editor)!;
      expect(doc.childCount).toBe(120);
      mounted.show(90, 100);
      expect(view.dom.querySelectorAll("p")).toHaveLength(10);
      const at = paperBlockOffset(doc, 90);
      expect(view.posAtDOM(view.dom.querySelector("p")!, 0)).toBe(at + 1);
      view.dispatch(view.state.tr.insertText("改", at + 1));
      const edited = paperSnapshot(editor);
      expect(edited.child(90).textContent).toBe("改第90段");
      mounted.show(0, 0);
      expect(view.dom.querySelectorAll("p")).toHaveLength(0);
      expect(paperSnapshot(editor)).toBe(edited);
      mounted.show(3, 8);
      expect(editor.commands.undo()).toBe(true);
      expect(paperSnapshot(editor).eq(doc)).toBe(true);
      expect(editor.commands.redo()).toBe(true);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
      const range = TextSelection.create(view.state.doc, paperBlockOffset(edited, 5) + 1, paperBlockOffset(edited, 96) + 1);
      view.dispatch(view.state.tr.setSelection(range));
      mounted.show(94, 100);
      expect(view.state.selection.content().eq(range.content())).toBe(true);
      view.dispatch(view.state.tr.deleteSelection());
      expect(paperSnapshot(editor).childCount).toBe(29);
      expect(editor.commands.undo()).toBe(true);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
      mounted.expand();
      expect(view.dom.querySelectorAll("p")).toHaveLength(120);
      expect(paperSnapshot(editor).eq(edited)).toBe(true);
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it.each([true, false])("keeps the caret mounted when deleting before a group spanning another page (%s)", spansNextPage => {
    const { window, document } = parseHTML("<html><body><main></main></body></html>");
    vi.stubGlobal("window", window);
    vi.stubGlobal("document", document);
    vi.stubGlobal("innerHeight", 0);
    Object.defineProperty(document, "getSelection", { value: () => null });
    let editor: Editor | undefined;
    try {
      const group = Node.create({
        name: "questionGroup", group: "block", content: "paragraph+", renderHTML: () => ["section", 0]
      });
      const content = { type: "doc", content: [...[0, 1, 2, 3].map(i => ({ type: "questionGroup", content: [paragraph(i).toJSON()] })), paragraph(4).toJSON()] };
      editor = new Editor({
        element: document.querySelector("main")!, injectCSS: false, extensions: [StarterKit, group], content,
        onBeforeCreate: ({ editor }) => virtualizePaper(editor, content)
      });
      const view = editor.view, doc = view.state.doc, mounted = paperViewport(editor)!;
      mounted.show(1, 3, spansNextPage);
      const at = doc.child(0).nodeSize;
      const tr = view.state.tr.delete(at, at + doc.child(1).nodeSize);
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)));
      expect(view.dom.textContent).toBe(spansNextPage ? "第2段" : "第2段第3段");
      view.dispatch(view.state.tr.insertText("写"));
      expect(view.dom.textContent).toContain("写第2段");
      mounted.show(1, 3);
      expect(view.dom.textContent).toBe("写第2段第3段");
      expect(paperSnapshot(editor).textContent).toBe("第0段写第2段第3段第4段");
    } finally {
      editor?.destroy();
      vi.unstubAllGlobals();
    }
  });

  it("never drops the visible group when the next page break is inside it too", () => {
    const group = Node.create({ name: "questionGroup", group: "block", content: "paragraph+" });
    const schema = getSchema([StarterKit, group]);
    const doc = schema.nodeFromJSON({ type: "doc", content: [
      { type: "questionGroup", content: Array.from({ length: 160 }, (_, i) => paragraph(i).toJSON()) },
      ...Array.from({ length: 25 }, (_, i) => paragraph(i).toJSON())
    ] });
    const first = doc.resolve(3).index(0), next = doc.resolve(400).index(0);
    expect(pageBufferBlocks(doc, first + 1, next, 1)).toBe(0);
    expect(pageBufferBlocks(doc, first, doc.childCount, 1)).toBe(0);
    expect(pageBufferBlocks(doc, first, doc.childCount, -1)).toBeGreaterThan(0);
  });

  it("resumes before a changed page and backs up past a continued frame", () => {
    const lines = Array.from({ length: 110 }, (_, i) => ({ pos: i, top: i * 10, bottom: (i + 1) * 10, frameTopPx: i === 50 ? 20 : 0 }));
    const original = paginateChalkLeeFlow(lines, 100);
    const after = lines.filter(row => row.pos !== 81).map(row => row.pos <= 81 ? row :
      { ...row, pos: row.pos - 1, top: row.top - 10, bottom: row.bottom - 10 });
    const { prefix, remaining, start } = resumePaperFlow(after, original, 81);
    expect(prefix.length).toBeGreaterThan(0);
    expect(prefix.concat(paginateChalkLeeFlow(remaining, 100, remaining.length, start))).toEqual(paginateChalkLeeFlow(after, 100));
    expect(resumePaperFlow(after, original, 71).prefix.at(-1)?.pos).toBe(40);
    expect(resumePaperFlow(after, original, 1).prefix).toHaveLength(0);
  });

  it("restores page breaks and line positions only for equivalent content at the measured scale", () => {
    const tiles = new PaperTiles();
    const offsets = Array.from({ length: original.childCount + 1 }, (_, i) => paperBlockOffset(original, i));
    const first = tiles.remember(original, 0, 60, 0, 61, [{ pos: 1, top: 0, bottom: 20 }], 1200);
    const last = tiles.remember(original, 60, 120, 59, 120, [{ pos: 1, top: 0, bottom: 20 }], 0);
    const breaks = [{ pos: offsets[60], startPx: 1200, fillPx: 1 }];
    tiles.rememberLayout({ content: original.content, scale: .83, offsets, breaks, tiles: [first, last] }, 0);
    const changed = original.replace(offsets[60], offsets[61], original.slice(offsets[61], offsets[62]));
    expect(tiles.restoreLayout(changed, .83)).toBeUndefined();
    tiles.remember(changed, 0, 60, 0, 61, [], 1199);
    const restored = schema.nodeFromJSON(original.toJSON());
    expect(tiles.restoreLayout(restored, 1)).toBeUndefined();
    expect(tiles.restoreLayout(restored, .83)?.breaks).toEqual(breaks);
    expect(tiles.lookup(restored, 0)?.height).toBe(1200);
    expect(tiles.lookup(restored, 60)?.rows).toEqual(last.rows);
    tiles.clearHistory();
    expect(tiles.restoreLayout(restored, .83)).toBeUndefined();
  });

  it("reuses measured lines after an earlier deletion and invalidates edits in their spacing context", () => {
    const tiles = new PaperTiles();
    const tile = tiles.remember(original, 35, 40, 33, 42, [{ pos: 1, top: 0, bottom: 20 }], 100);
    const after = original.cut(original.child(0).nodeSize);
    expect(tiles.lookup(after, 34)).toBe(tile);
    expect(tiles.range(after, 1).end).toBe(34);
    for (const index of [32, 36, 40]) {
      const at = paperBlockOffset(after, index);
      const edited = after.replace(at, at + after.child(index).nodeSize, original.slice(0, original.child(0).nodeSize));
      expect(tiles.lookup(edited, 34)).toBeUndefined();
    }
  });
});
