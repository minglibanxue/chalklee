import { getSchema, type Editor, type JSONContent } from "@tiptap/core";
import { closeHistory, history, undo } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { validateChalkLeeSemantics, type ChalkLeeDocument, type ChalkLeeManifest } from "@chalklee/format";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { createEmptyChalkLeeDocument } from "../../../shared/document/newDocument";
import type { QuestionOrigin } from "../../../shared/questionBank/questionCopy";
import { chalkLeeClipboardAttributes, type ChalkLeePasteDocument } from "./clipboardAttributes";
import { sanitizeChalkLeeEditorJson } from "./editing";
import { chalkLeeExtensions } from "./editorSchema";
import { ChalkLeeStableIdExtension } from "./extensions/questionNodes";
import { chalkLeeFixedNumberRunsPlugin } from "./fixedNumberRuns";
import { createChalkLeeImageClipboardSerializer, type ChalkLeeImageAsset } from "./imageDisplayUrls";
import { chalkLeeQuestionCategoryCursorPlugin } from "./questionCategoryCursor";

const schema = getSchema(chalkLeeExtensions as never);
const { document } = parseHTML("<html><body></body></html>");
const text = (value: string) => ({ type: "paragraph", content: [{ type: "text", text: value }] });
const question = (id: string, number: unknown, attrs: Record<string, unknown> = {}, content: JSONContent[] = []): JSONContent =>
  ({ type: "question", attrs: { id, number, ...attrs }, content: [{ type: "questionStem", content: [text(id)] }, ...content] });
const fixed = (label: string) => ({ mode: "fixed", label });
const AUTO = { mode: "auto" };

describe("questions on the clipboard", () => {
  const { appearance } = createEmptyChalkLeeDocument("讲义");
  const paper = (...content: JSONContent[]) => styledPaper(appearance, ...content);
  const styledPaper = (styles: ChalkLeeDocument["appearance"], ...content: JSONContent[]) => openPaper(styles, new Map(), content);
  const heldPaper = (styles: ChalkLeeDocument["appearance"], pictures: Map<string, ChalkLeeImageAsset>, ...content: JSONContent[]) => openPaper(styles, pictures, content);
  const openPaper = (styles: ChalkLeeDocument["appearance"], pictures: Map<string, ChalkLeeImageAsset>, content: JSONContent[], origins: Partial<ChalkLeePasteDocument> = {}) => {
    const editor = {
      state: EditorState.create({
        doc: schema.nodeFromJSON({ type: "doc", content: [...content, { type: "paragraph", attrs: { id: "end" } }] }),
        plugins: [history(), ...ChalkLeeStableIdExtension.config.addProseMirrorPlugins!.call({ editor: {} } as never), chalkLeeFixedNumberRunsPlugin(), chalkLeeQuestionCategoryCursorPlugin()]
      }),
      dispatch(transaction: Transaction) { editor.state = editor.state.apply(closeHistory(transaction)); }
    };
    const clipboard = chalkLeeClipboardAttributes(editor as unknown as Editor, schema, {
      appearance: () => styles, pictures: () => pictures,
      addPicture: picture => { const id = `added_${pictures.size}`; pictures.set(id, picture); return id; },
      ...origins
    });
    return { ...clipboard, serializer: createChalkLeeImageClipboardSerializer(schema, id => pictures.get(id), clipboard.serializer), editor };
  };
  const filed = (path: string, origins: Record<string, QuestionOrigin>, ...content: JSONContent[]) => {
    const noted: Record<string, QuestionOrigin> = {};
    return { ...openPaper(appearance, new Map(), content, { file: () => ({ path: `/w/${path}`, relativePath: path }), originOf: id => origins[id] ?? null, noteOrigin: (id, origin) => { noted[id] = origin; } }), noted };
  };
  type Paper = ReturnType<typeof paper>;
  const place = ({ editor }: Paper, id: string) => {
    let found = -1;
    editor.state.doc.descendants((node, position) => { if (node.attrs.id === id) found = position; });
    return found;
  };
  const write = (from: Paper, id: string, cut: boolean) => {
    const { editor, serializer, handleDOMEvents } = from;
    handleDOMEvents[cut ? "cut" : "copy"]!.call(undefined as never, undefined as unknown as EditorView, undefined as never);
    editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, place(from, id))));
    const wrap = document.createElement("div");
    wrap.appendChild(serializer.serializeFragment(editor.state.selection.content().content, { document: document as unknown as Document }));
    if (cut) editor.dispatch(editor.state.tr.deleteSelection());
    return wrap.innerHTML;
  };
  const paste = (into: Paper, html: string, at = "end") => {
    const { editor, clipboardParser } = into, line = place(into, at), wrap = document.createElement("div");
    wrap.innerHTML = html;
    const slice = clipboardParser.parseSlice(wrap as unknown as HTMLElement, { preserveWhitespace: true, context: editor.state.doc.resolve(line + 1) });
    const transaction = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, line + 1));
    editor.dispatch(transaction.replaceSelectionWith(slice.content.firstChild!, false).setMeta("paste", true));
  };
  const questions = ({ editor }: Paper) => {
    const found: ProseMirrorNode[] = [];
    editor.state.doc.descendants(node => { if (node.type.name === "question" || node.type.name === "questionGroup") found.push(node); });
    return found;
  };
  const pastePicture = ({ editor, clipboardParser, handlePaste }: Paper, html: string, at?: number) => {
    if (at != null) editor.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    const slice = clipboardParser.parseSlice(wrap as unknown as HTMLElement, { preserveWhitespace: true, context: editor.state.selection.$from });
    expect(handlePaste.call(undefined as never, editor as unknown as EditorView, undefined as never, slice)).toBe(true);
  };
  const numbers = (paper: Paper) => questions(paper).map(node => `${node.firstChild!.textContent}:${node.attrs.number.label ?? node.attrs.number.mode}`);

  const all = { score: 3, difficulty: "easy", typeName: "选择题", tags: ["轴对称"], citation: "2026 期中",
    region: "浙江/宁波", regionSource: { from: "folder", region: "上海" }, note: "讲评", answerSpace: "none", category: 2 };
  const parts = [
    { type: "optionGroup", attrs: { layout: "four" }, content: ["A", "B"].map(label => ({ type: "option", attrs: { label }, content: [text(label)] })) },
    { type: "questionAnswer", attrs: { origin: "ai" }, content: [{ ...text("甲"), attrs: { listType: "ordered", listStart: 2 } }] }
  ];

  it("moves a question cut and pasted with all it holds, its own number and its identity", () => {
    const page = paper(question("q", fixed("例1"), all, parts), question("other", AUTO));
    const before = page.editor.state.doc.firstChild!;
    paste(page, write(page, "q", true));
    const moved = questions(page)[1];
    expect(moved.attrs).toEqual(before.attrs);
    expect(moved.child(1).attrs.layout).toBe("four");
    expect(moved.child(1).content.content.map(option => option.attrs.label)).toEqual(["A", "B"]);
    expect(moved.child(2).attrs.origin).toBe("ai");
    expect(moved.child(2).firstChild!.attrs).toMatchObject({ listType: "ordered", listStart: 2 });
  });

  it("makes a copy a new question with an automatic number and everything else the same", () => {
    const page = paper(question("q", fixed("附加题"), all, parts), question("other", AUTO));
    paste(page, write(page, "q", false));
    const [original, , copy] = questions(page);
    expect(original.attrs.number).toEqual(fixed("附加题"));
    expect(copy.attrs).toMatchObject({ ...all, number: AUTO });
    expect(copy.attrs.id).not.toBe("q");
    expect(copy.child(2).attrs.origin).toBe("ai");
  });

  it("takes a second paste of what was cut as a copy, and a paste after undoing as the move again", () => {
    const page = paper(question("q", fixed("例1")), question("other", AUTO));
    const html = write(page, "q", true);
    paste(page, html);
    expect(numbers(page)).toEqual(["other:auto", "q:例1"]);
    undo(page.editor.state, page.editor.dispatch);
    expect(numbers(page)).toEqual(["other:auto"]);
    paste(page, html);
    expect(numbers(page)).toEqual(["other:auto", "q:例1"]);
    paste(page, html, String(page.editor.state.doc.lastChild!.attrs.id));
    expect(numbers(page)).toEqual(["other:auto", "q:例1", "q:例2"]);
    expect(new Set(questions(page).map(node => node.attrs.id)).size).toBe(3);
  });

  it("notes the document a question was copied from, not for one moved there or copied within its document", () => {
    const from = { relativePath: "原卷.chalklee", questionId: "o" };
    const source = filed("甲.chalklee", { taken: from }, question("own", AUTO), question("taken", AUTO), question("kept", AUTO));
    const target = filed("初三/乙.chalklee", {});
    paste(target, write(source, "own", false));
    paste(target, write(source, "taken", false));
    expect(Object.fromEntries(questions(target).map(node => [node.firstChild!.textContent, target.noted[String(node.attrs.id)]]))).toEqual({
      own: { relativePath: "甲.chalklee", questionId: "own" }, taken: { relativePath: "甲.chalklee", questionId: "taken" } });
    // Within its document, a copy only comes from where the question had come from.
    paste(source, write(source, "own", false));
    paste(source, write(source, "taken", false));
    expect(Object.values(source.noted)).toEqual([from]);
    // Moved, it is the same question, taken from no document but the one it had come from.
    const moved = filed("丙.chalklee", {});
    paste(moved, write(source, "kept", true));
    paste(moved, write(source, "taken", true));
    expect(moved.noted).toEqual({ taken: from });
  });

  it("names the group a subquestion was copied out of, and only the group where both were copied", () => {
    const group = { type: "questionGroup", attrs: { id: "g", number: AUTO }, content: [
      { type: "questionMaterial", content: [text("材料")] }, { type: "subQuestionList", content: [question("s1", fixed("(1)")), question("s2", fixed("(2)"))] }] };
    const source = filed("甲.chalklee", {}, group), whole = filed("乙.chalklee", {}), part = filed("丙.chalklee", {});
    paste(whole, write(source, "g", false));
    expect(Object.values(whole.noted)).toEqual([{ relativePath: "甲.chalklee", questionId: "g" }]);
    paste(part, write(source, "s2", false));
    expect(Object.values(part.noted)).toEqual([{ relativePath: "甲.chalklee", questionId: "s2", groupId: "g" }]);
  });

  it("begins numbers again at a pasted question only along with its section's heading", () => {
    const start = { mode: "auto", start: 1 };
    const page = paper(question("a", AUTO), question("b", start), question("c", AUTO));
    const html = write(page, "b", true);
    expect(questions(page)[1].attrs.number).toEqual(start);
    paste(page, html);
    expect(questions(page).map(node => node.attrs.number.start ?? null)).toEqual([null, 1, null]);
    const { clipboardParser, editor } = page, wrap = document.createElement("div");
    wrap.innerHTML = `<h2>第二节</h2>${write(page, "c", false)}`;
    const read = clipboardParser.parseSlice(wrap as unknown as HTMLElement, { context: editor.state.doc.resolve(0) }).content;
    expect(read.lastChild!.attrs.number).toEqual(start);
  });

  it("counts a question put among others numbered alike on from them, wherever it was cut", () => {
    const named = paper(question("a", fixed("例1")), question("b", fixed("例2")), question("c", fixed("例3")));
    paste(named, write(named, "a", true));
    expect(numbers(named)).toEqual(["b:例1", "c:例2", "a:例3"]);
    const excerpt = paper(question("a", fixed("4")), question("b", fixed("5")), { type: "paragraph", attrs: { id: "gap" } }, question("c", fixed("6")), question("d", fixed("7")));
    paste(excerpt, write(excerpt, "d", true), "gap");
    expect(numbers(excerpt)).toEqual(["a:4", "b:5", "d:6", "c:7"]);
  });

  it("keeps a name but not a place in the paper when a question is cut into another paper", () => {
    const from = paper(question("a", fixed("13")), question("b", fixed("例1")));
    const to = paper(question("x", AUTO));
    paste(to, write(from, "a", true));
    paste(to, write(from, "b", true), String(to.editor.state.doc.lastChild!.attrs.id));
    expect(numbers(to)).toEqual(["x:auto", "a:auto", "b:例1"]);
  });

  it("gives a question of no class the class around it only when it comes from another paper", () => {
    const page = paper(question("plain", AUTO), question("example", AUTO, { category: 2 }));
    const html = write(page, "plain", true);
    paste(page, html);
    expect(questions(page).map(node => node.attrs.category)).toEqual([2, null]);
    const handout = paper(question("example", AUTO, { category: 2 }));
    paste(handout, html);
    expect(questions(handout).map(node => node.attrs.category)).toEqual([2, 2]);
  });

  it("copies a group with its own numbers, and its questions still answer the blanks of its passage", () => {
    const group = (number: unknown): JSONContent => ({ type: "questionGroup", attrs: { id: "g", number, score: 10 }, content: [
      { type: "questionMaterial", content: [{ type: "paragraph", content: [{ type: "blank", attrs: { id: "blank" } }] }] },
      { type: "subQuestionList", content: [question("s", fixed("(1)"), { sourceBlankId: "blank", score: 2 })] }
    ] });
    const page = paper(group(AUTO));
    paste(page, write(page, "g", false));
    const [, , copy, sub] = questions(page);
    expect(copy.attrs).toMatchObject({ number: AUTO, score: 10 });
    expect(sub.attrs).toMatchObject({ number: fixed("(1)"), score: 2 });
    const blank = copy.firstChild!.firstChild!.firstChild!;
    expect(blank.attrs.id).not.toBe("blank");
    expect(sub.attrs.sourceBlankId).toBe(blank.attrs.id);
    // 31 and 32 are the paper's numbers, which the copy does not repeat.
    const running = paper({ ...group({ mode: "continue" }), content: [group(AUTO).content![0], { type: "subQuestionList", content: [question("s", fixed("31"))] }] });
    paste(running, write(running, "g", false));
    expect(questions(running).slice(2).map(node => node.attrs.number)).toEqual([{ mode: "continue" }, AUTO]);
  });

  it("leaves a picture and a blank in a line as they were", () => {
    const page = paper({ type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [{ type: "paragraph", content: [
      { type: "imageInline", attrs: { id: "figure", assetId: "a", widthPt: 69 } },
      { type: "imageInline", attrs: { id: "placed", assetId: "b", layout: "block" } }, { type: "blank", attrs: { id: "blank", widthPt: 40 } }
    ] }] }] });
    const line = () => questions(page)[0].firstChild!.firstChild!.content.toJSON();
    const before = line();
    paste(page, write(page, "q", true));
    expect(line()).toEqual(before);
  });

  it("pastes a standalone picture inline before its source and duplicates it at the next caret", () => {
    const page = paper({ type: "paragraph", attrs: { id: "line" }, content: [
      { type: "imageInline", attrs: { id: "a", assetId: "A" } }
    ] }, { type: "image", attrs: { id: "b", assetId: "B", widthPt: 70, layout: "block" } });
    const html = write(page, "b", false);
    pastePicture(page, html, place(page, "a") + 1);
    const { editor } = page;
    const line = () => editor.state.doc.firstChild!.children;
    expect(line().map(node => node.attrs.assetId)).toEqual(["A", "B"]);
    expect(line()[1].type.name).toBe("imageInline");
    expect(line()[1].attrs.widthPt).toBe(70);
    expect(editor.state.doc.child(1).attrs.id).toBe("b");
    pastePicture(page, html);
    expect(line().map(node => node.attrs.assetId)).toEqual(["A", "B", "B"]);
    expect(new Set([...line().map(node => node.attrs.id), "b"]).size).toBe(4);
    expect(undo(editor.state, editor.dispatch)).toBe(true);
    expect(line().map(node => node.attrs.assetId)).toEqual(["A", "B"]);
  });

  it("duplicates a copied selection, but pasting over a different picture keeps that picture's size and caption", () => {
    const page = paper({ type: "paragraph", content: [
      { type: "imageInline", attrs: { id: "a", assetId: "A" } },
      { type: "imageInline", attrs: { id: "b", assetId: "B", widthPt: 84, caption: "图二" } }
    ] });
    const html = write(page, "a", false);
    pastePicture(page, html);
    const { editor } = page;
    expect(editor.state.doc.firstChild!.children.map(node => node.attrs.assetId)).toEqual(["A", "A", "B"]);
    // The two pictures now share an asset, but only the source itself is duplicated.
    for (let i = 0; i < 2; i++) {
      editor.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, place(page, "b"))));
      pastePicture(page, html);
      expect(editor.state.doc.firstChild!.childCount).toBe(3);
      expect(editor.state.doc.firstChild!.lastChild!.attrs).toMatchObject({ id: "b", assetId: "A", widthPt: 84, caption: "图二" });
    }
  });

  const illustrated = () => ({ type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [
    { type: "image", attrs: { id: "figure", assetId: "A", freeFloat: true, layout: "wrap-right",
      pictureAnchor: { blockId: "sentence", textOffset: 2, side: "right", insetPt: 0, offsetPt: 0 } } },
    { ...text("原来的题干"), attrs: { id: "sentence" } }
  ] }] });

  it("moves a cut wrap to a character in another question without splitting its text", () => {
    const page = paper(illustrated(), { type: "question", attrs: { id: "other" }, content: [
      { type: "questionStem", content: [{ ...text("新的题干"), attrs: { id: "target" } }] }
    ] });
    const html = write(page, "figure", true);
    pastePicture(page, html, place(page, "target") + 3);
    const [source, target] = questions(page);
    expect(source.firstChild!.childCount).toBe(1);
    expect(target.firstChild!.childCount).toBe(2);
    expect(target.firstChild!.lastChild!.textContent).toBe("新的题干");
    expect(target.firstChild!.firstChild!.attrs).toMatchObject({
      id: "figure", assetId: "A", layout: "wrap-right", pictureAnchor: { blockId: "target", textOffset: 2 }
    });
  });

  it("keeps the original and copied question anchored to their own paragraphs", () => {
    const page = paper(illustrated());
    paste(page, write(page, "q", false));
    const [original, copy] = questions(page).map(q => q.firstChild!);
    expect(original.firstChild!.attrs.pictureAnchor.blockId).toBe("sentence");
    expect(copy.lastChild!.attrs.id).not.toBe("sentence");
    expect(copy.firstChild!.attrs.pictureAnchor.blockId).toBe(copy.lastChild!.attrs.id);
  });

  it("leaves a style the paper pasted into does not have to that paper's default", () => {
    const converted = structuredClone(appearance);
    converted.questionStyles["question.exam.keep-together"] = { gapPt: 6, breakInside: "avoid" };
    converted.optionStyles["option.own"] = { ...converted.optionStyles[converted.defaults.optionStyleRef] };
    converted.answerStyles["answer.own"] = { label: "答" };
    converted.analysisStyles["analysis.own"] = { label: "析" };
    const styled = question("q", AUTO, { styleRef: "question.exam.keep-together", score: 3 }, [
      { type: "optionGroup", attrs: { styleRef: "option.own" }, content: [{ type: "option", attrs: { label: "A", styleRef: "option.own" }, content: [text("A")] }] },
      { type: "questionAnswer", attrs: { styleRef: "answer.own" }, content: [text("甲")] },
      { type: "questionAnalysis", attrs: { styleRef: "analysis.own" }, content: [text("乙")] }
    ]);
    const from = styledPaper(converted, styled), handout = paper(), alike = styledPaper(converted);
    const refs = (into: Paper) => {
      const found: unknown[] = [];
      questions(into)[0].descendants(node => { if ("styleRef" in node.attrs && node.type.name !== "questionStem") found.push(node.attrs.styleRef); });
      return [questions(into)[0].attrs.styleRef, ...found];
    };
    const html = write(from, "q", false);
    paste(handout, html);
    expect(refs(handout)).toEqual([null, null, null, null, null]);
    expect(questions(handout)[0].attrs.score).toBe(3);
    paste(alike, html);
    expect(refs(alike)).toEqual(["question.exam.keep-together", "option.own", "option.own", "answer.own", "analysis.own"]);

    const saved = { ...createEmptyChalkLeeDocument("讲义"), content: sanitizeChalkLeeEditorJson(handout.editor.state.doc.toJSON()) } as ChalkLeeDocument;
    expect(validateChalkLeeSemantics(saved)).toEqual([]);
  });

  it("copies the displayed label in HTML and carries the editable original into a different document", () => {
    const svg = '<svg viewBox="0 0 80 30"><text>甲</text></svg>';
    const original = { mediaType: "image/svg+xml", data: new TextEncoder().encode(svg) };
    const from = heldPaper(appearance, new Map([["a", original]]),
      { type: "image", attrs: { id: "figure", assetId: "a", svgText: ["乙&丙"] } });
    const html = write(from, "figure", false), container = document.createElement("div");
    container.innerHTML = html;
    const displayed = container.querySelector("img")!.getAttribute("src")!;
    expect(Buffer.from(displayed.split(",")[1], "base64").toString()).toBe(svg.replace("甲", "乙&amp;丙"));
    const held = new Map<string, ChalkLeeImageAsset>([["other", original]]);
    const into = heldPaper(appearance, held);
    paste(into, html);
    expect(held.size).toBe(1);
    expect(into.editor.state.doc.firstChild!.attrs).toMatchObject({ assetId: "other", svgText: ["乙&丙"] });
    expect(new TextDecoder().decode(held.get("other")!.data)).toBe(svg);
  });

  it("brings a question's pictures into a paper without them, whatever that paper's own are called", () => {
    const png = (...bytes: number[]): ChalkLeeImageAsset => ({ mediaType: "image/png", data: new Uint8Array(bytes) });
    const from = heldPaper(appearance, new Map([["source_image_7", png(1, 2, 3)], ["source_image_8", png(4, 5, 6)]]), { type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [
      { type: "paragraph", content: [{ type: "imageInline", attrs: { id: "line", assetId: "source_image_7" } }] }, { type: "image", attrs: { id: "block", assetId: "source_image_8" } }
    ] }] });
    const shown = (into: Paper, pictures: Map<string, ChalkLeeImageAsset>) => {
      const found: unknown[] = [];
      into.editor.state.doc.descendants(node => { if (node.attrs.assetId) { expect(node.attrs.src).toBeNull(); found.push([...pictures.get(node.attrs.assetId)!.data]); } });
      return found;
    };
    const html = write(from, "q", false);
    // The same picture under another name, and another picture under the same one.
    const held = new Map([["own", png(1, 2, 3)], ["source_image_8", png(9, 9, 9)]]);
    const handout = heldPaper(appearance, held);
    paste(handout, html);
    expect(shown(handout, held)).toEqual([[1, 2, 3], [4, 5, 6]]);
    expect([...held.keys()]).toEqual(["own", "source_image_8", "added_2"]);
    expect([...held.get("source_image_8")!.data]).toEqual([9, 9, 9]);
    paste(handout, html, String(handout.editor.state.doc.lastChild!.attrs.id));
    expect(shown(handout, held)).toHaveLength(4);
    expect(held.size).toBe(3);

    const saved = { ...createEmptyChalkLeeDocument("讲义"), content: sanitizeChalkLeeEditorJson(handout.editor.state.doc.toJSON()) } as ChalkLeeDocument;
    expect(validateChalkLeeSemantics(saved, { assets: [...held.keys()].map(id => ({ id })) } as ChalkLeeManifest)).toEqual([]);
  });

  it("keeps the size, font and colours of copied words, and reads none of them from text copied elsewhere", () => {
    const style = { fontFamily: "KaiTi", fontSizePt: 16, color: "#ff0000", backgroundColor: "#ffff00", emphasis: "dot" };
    const words = (into: Paper) => {
      const found: unknown[] = [];
      into.editor.state.doc.descendants(node => { if (node.isText) found.push(node.marks.map(mark => Object.fromEntries(Object.entries(mark.attrs).filter(([, value]) => value !== null)))); });
      return found;
    };
    const html = write(paper({ type: "question", attrs: { id: "q" }, content: [{ type: "questionStem", content: [
      { type: "paragraph", content: [{ type: "text", text: "大字", marks: [{ type: "textStyle", attrs: style }] }] }
    ] }] }), "q", false);
    const page = paper();
    paste(page, html);
    expect(words(page)).toEqual([[style]]);
    const other = paper();
    paste(other, '<p><span style="font-size:20pt;color:red">网页上的字</span></p>');
    expect(words(other)).toEqual([[]]);
    const broken = paper();
    paste(broken, `<p><span data-chalklee-text='{"color":"red;x","fontSizePt":-1}'>坏的</span></p>`);
    expect(words(broken)).toEqual([[]]);
  });

  it("gives some columns of a table no widths of the whole", () => {
    const cells = ["甲", "乙", "丙"].map(value => ({ type: "tableCell", content: [text(value)] }));
    const page = paper({ type: "table", attrs: { id: "t", columnWidthsPt: [50, 60, 70] }, content: [{ type: "tableRow", content: cells }] });
    const pasted = (from: number, to: number) => {
      const { editor, serializer, clipboardParser, handleDOMEvents } = page, wrap = document.createElement("div");
      handleDOMEvents.copy!.call(undefined as never, undefined as unknown as EditorView, undefined as never);
      wrap.appendChild(serializer.serializeFragment(editor.state.doc.slice(from, to, true).content, { document: document as unknown as Document }));
      return clipboardParser.parseSlice(wrap as unknown as HTMLElement, { preserveWhitespace: true }).content.firstChild!;
    };
    const whole = page.editor.state.doc.firstChild!;
    expect(pasted(0, whole.nodeSize).attrs.columnWidthsPt).toEqual([50, 60, 70]);
    expect(pasted(0, whole.nodeSize).firstChild!.childCount).toBe(3);
    const part = pasted(4, 4 + whole.firstChild!.firstChild!.nodeSize + 1);
    expect(part.firstChild!.childCount).toBe(2);
    expect(part.attrs.columnWidthsPt).toBeNull();
  });

  it("puts nothing a teacher noted on a question into the clipboard", () => {
    const page = paper(question("q", AUTO, { note: "重点讲评", tags: ["轴对称"] }));
    expect(write(page, "q", false)).not.toMatch(/重点讲评|轴对称/);
  });
});
