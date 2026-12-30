import { getSchema } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { closeHistory, history, redo, undo } from "@tiptap/pm/history";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { CHALKLEE_STANDARD_APPEARANCE, createChalkLeeArchive, readChalkLeeArchive, validateChalkLeeSemantics, type ChalkLeePageAppearance, type ChalkLeeRootNode } from "@chalklee/format";
import { createEmptyChalkLeeDocument, sanitizeChalkLeeEditorJson } from "./editing";
import { ChalkLeeDocumentNode, ChalkLeeParagraphNode } from "./extensions/nodes";
import { chalkLeeStructuralExtensions } from "./extensions/questionNodes";
import { chalkLeeHasTitleAcross, chalkLeeMeasurementTitlePreview, chalkLeeTitleAcrossDecorations, ChalkLeeTitleAcrossExtension, chalkLeeTitlePreviewTransaction } from "./titleAcross";
import { CHALKLEE_PAPERS, chalkLeeMarginPreset, chalkLeePageSettingsTransaction, chalkLeePaperOf, chalkLeePaperPatch, chalkLeePaperSidePatch } from "./pageSettings";
import { chalkLeeBodySettingsTransaction, chalkLeeShownBody, chalkLeeTypedFontSize, chalkLeeTypedLineHeight } from "./bodySettings";
import { chalkLeeDocumentFontFamilies } from "./latinFont";
import { chalkLeeColumnLayout, chalkLeePageSizePt } from "./pagination";

const schema = getSchema([StarterKit.configure({ document: false, paragraph: false }), ChalkLeeDocumentNode, ChalkLeeParagraphNode, ...chalkLeeStructuralExtensions]);
function setup() {
  const document = createEmptyChalkLeeDocument("纸张测试");
  document.content = { type: "doc", content: [{ type: "paragraph", attrs: { id: "body" }, content: [{ type: "text", text: "现有内容" }] }] };
  const doc = schema.nodeFromJSON({ ...document.content, attrs: { runtimePage: document.appearance.page } });
  const state = EditorState.create({ schema, doc, plugins: [history()], selection: TextSelection.atStart(doc) });
  return { document, state };
}

describe("editable paper properties", () => {
  it("sets the title across the columns a one-column paper is given, and marks it with the lines under it", () => {
    const { document } = setup();
    const heading = (id: string, level: number, text: string) => ({ type: "heading", attrs: { id, level }, content: [{ type: "text", text }] });
    const line = (id: string, text: string) => ({ type: "paragraph", attrs: { id }, content: [{ type: "text", text }] });
    const doc = schema.nodeFromJSON({ type: "doc", attrs: { runtimePage: document.appearance.page }, content: [
      heading("title", 1, "期中测试"), line("name", "班级：____ 姓名：____"), heading("part", 2, "一、选择题"), line("body", "正文")] });
    let state = EditorState.create({ schema, doc, plugins: [history(), ...ChalkLeeTitleAcrossExtension.config.addProseMirrorPlugins!.call({} as never)] });
    const marked = () => chalkLeeTitleAcrossDecorations(state).find().map(mark => state.doc.nodeAt(mark.from)!.textContent);
    const set = (patch: Parameters<typeof chalkLeePageSettingsTransaction>[1]) => { state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, patch)!)); };
    expect(marked()).toEqual([]);
    set({ columnCount: 2 });
    expect(marked()).toEqual(["期中测试", "班级：____ 姓名：____"]);
    set({ titleAcrossColumns: false });
    expect(marked()).toEqual([]);
    // What the teacher chose holds when the columns are taken off and set again.
    set({ columnCount: 1 });
    set({ columnCount: 3 });
    expect(marked()).toEqual([]);
    for (let step = 0; step < 4; step += 1) undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.attrs.runtimePage).toEqual(document.appearance.page);
  });

  it("previews the title and its name line in either direction without editing the paper or taking an undo step", () => {
    const document = createEmptyChalkLeeDocument("期中测试");
    const page = document.appearance.page;
    const doc = schema.nodeFromJSON({ ...document.content, attrs: { runtimePage: page } });
    let state = EditorState.create({ doc, plugins: [history(), ...ChalkLeeTitleAcrossExtension.config.addProseMirrorPlugins!.call({} as never)] });
    state = state.apply(state.tr.insertText("姓名：____", doc.content.size - 1));
    const preview = (shown?: ChalkLeePageAppearance) => {
      const original = state.doc;
      state = state.apply(chalkLeeTitlePreviewTransaction(state, shown)!);
      expect(state.doc).toBe(original);
      return chalkLeeTitleAcrossDecorations(state).find().map(mark => state.doc.nodeAt(mark.from)!.textContent);
    };
    expect(preview({ ...page, columnCount: 2, titleAcrossColumns: true })).toEqual(["期中测试", "姓名：____"]);
    expect(chalkLeeHasTitleAcross(state)).toBe(true);
    let measured = EditorState.create({ doc: state.doc, plugins: state.plugins });
    measured = measured.apply(chalkLeeMeasurementTitlePreview(state, measured)!);
    expect(chalkLeeTitleAcrossDecorations(measured).find()).toHaveLength(2);
    expect(preview()).toEqual([]);
    measured = measured.apply(chalkLeeMeasurementTitlePreview(state, measured)!);
    expect(chalkLeeHasTitleAcross(measured)).toBe(false);
    state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, { columnCount: 2 })!));
    expect(preview({ ...page, columnCount: 2 })).toEqual([]);
    expect(chalkLeeHasTitleAcross(state)).toBe(false);
    expect(preview()).toEqual(["期中测试", "姓名：____"]);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.attrs.runtimePage).toEqual(page);
    expect(chalkLeeHasTitleAcross(state)).toBe(false);
    undo(state, transaction => { state = state.apply(transaction); });
    expect(state.doc.eq(doc)).toBe(true);
  });

  it("defaults older documents to one column and calculates A3 column widths", () => {
    const { document } = setup();
    expect(chalkLeeColumnLayout(document.appearance.page).count).toBe(1);
    expect(chalkLeeColumnLayout(document.appearance.page).gapPt).toBe(24);
    const page = { ...document.appearance.page, size: "A3", orientation: "landscape", columnCount: 3, columnGapPt: 30 } as ChalkLeePageAppearance;
    expect(chalkLeeColumnLayout(page).widthPt).toBeCloseTo((1190.55 - page.marginsPt.left - page.marginsPt.right - 60) / 3);
  });

  it("saves and reopens columns and spacing, retaining caret, content and undo", async () => {
    let { document, state } = setup();
    const original = state.doc;
    state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, { size: "A3", orientation: "landscape", columnCount: 4, columnGapPt: 18 })!));
    const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance;
    expect(state.doc.content.eq(original.content)).toBe(true);
    expect(state.selection.from).toBe(1);
    const saved = { ...document, appearance: { ...document.appearance, page }, content: sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode };
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(saved, []));
    expect(archive.document.appearance.page).toMatchObject({ columnCount: 4, columnGapPt: 18 });
    expect(validateChalkLeeSemantics(archive.document, archive.manifest)).toEqual([]);
    expect(JSON.stringify(archive.document.content)).not.toContain("column");
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(original)).toBe(true);
    expect(redo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimePage).toEqual(page);
  });

  it("takes each paper, saves it by its size and knows it again when reopened", async () => {
    for (const paper of CHALKLEE_PAPERS) {
      const { document, state } = setup();
      const before = state.doc.attrs.runtimePage as ChalkLeePageAppearance, transaction = chalkLeePageSettingsTransaction(state, chalkLeePaperPatch(before, paper.id)!);
      const page = (transaction ? state.apply(transaction) : state).doc.attrs.runtimePage as ChalkLeePageAppearance;
      const archive = await readChalkLeeArchive(await createChalkLeeArchive({ ...document, appearance: { ...document.appearance, page } }, []));
      expect(validateChalkLeeSemantics(archive.document, archive.manifest), paper.label).toEqual([]);
      expect(chalkLeePaperOf(archive.document.appearance.page)?.id, paper.label).toBe(paper.id);
    }
  });

  it("turns a page lying down with the paper changed, and leaves no size behind a named one", () => {
    const { state } = setup();
    const wide = state.apply(chalkLeePageSettingsTransaction(state, { orientation: "landscape" })!);
    const eight = wide.apply(chalkLeePageSettingsTransaction(wide, chalkLeePaperPatch(wide.doc.attrs.runtimePage, "8k")!)!);
    const size = chalkLeePageSizePt(eight.doc.attrs.runtimePage);
    expect([size.width, size.height].map(value => Math.round(value * 25.4 / 72))).toEqual([368, 260]);
    const named = eight.apply(chalkLeePageSettingsTransaction(eight, chalkLeePaperPatch(eight.doc.attrs.runtimePage, "A4")!)!);
    expect(named.doc.attrs.runtimePage).toEqual(wide.doc.attrs.runtimePage);
  });

  it("takes a size typed in, standing or lying by its sides, and keeps the columns that fit", () => {
    const { state } = setup();
    const a3 = state.apply(chalkLeePageSettingsTransaction(state, { size: "A3", orientation: "landscape", columnCount: 4 })!);
    const page = a3.doc.attrs.runtimePage as ChalkLeePageAppearance;
    expect(chalkLeePaperSidePatch(page, "width", 20)).toBeNull();
    const narrow = a3.apply(chalkLeePageSettingsTransaction(a3, chalkLeePaperSidePatch(page, "width", 150)!)!).doc.attrs.runtimePage as ChalkLeePageAppearance;
    expect(narrow).toMatchObject({ size: "custom", orientation: "portrait" });
    expect(Math.round(chalkLeePageSizePt(narrow).width * 25.4 / 72)).toBe(150);
    expect(narrow.columnCount).toBeLessThan(4);
    expect(narrow.columnCount).toBe(chalkLeeColumnLayout(narrow).maxCount);
  });

  it("reads sizes and line heights as teachers write them", () => {
    expect(["13", "13.5 磅", "小三", "１３", "四号"].map(chalkLeeTypedFontSize)).toEqual([13, 13.5, 15, 13, 14]);
    expect(["", "大", "100", "3", "12 倍"].map(chalkLeeTypedFontSize)).toEqual([null, null, null, null, null]);
    expect(["1.8", "1.8 倍", "20", "20 磅", "固定值 20磅"].map(text => chalkLeeTypedLineHeight(text, 10))).toEqual([1.8, 1.8, 2, 2, 2]);
    expect(["", "宽", "0.5", "5 倍", "60"].map(text => chalkLeeTypedLineHeight(text, 10))).toEqual([null, null, null, null, null]);
  });

  it("rejects invalid counts, gaps and layouts too narrow to edit", () => {
    const { state } = setup();
    for (const columnCount of [0, -1, 1.5, NaN, Infinity, 13]) expect(chalkLeePageSettingsTransaction(state, { columnCount })).toBeNull();
    for (const columnGapPt of [-1, NaN, Infinity]) expect(chalkLeePageSettingsTransaction(state, { columnGapPt })).toBeNull();
    expect(chalkLeePageSettingsTransaction(state, { columnCount: 2, columnGapPt: 1000 })).toBeNull();
    const wide = state.apply(chalkLeePageSettingsTransaction(state, { size: "A3", orientation: "landscape", columnCount: 8 })!);
    expect(chalkLeePageSettingsTransaction(wide, { size: "A4", orientation: "portrait" })).toBeNull();
    expect(chalkLeePageSettingsTransaction(wide, { columnCount: 1 })?.doc.attrs.runtimePage.columnCount).toBe(1);
  });

  it("updates page layout without moving the caret or changing question content", () => {
    const { state } = setup();
    const transaction = chalkLeePageSettingsTransaction(state, { orientation: "landscape", size: "A3" })!;
    expect(transaction.docChanged).toBe(true);
    expect(transaction.selection.eq(state.selection)).toBe(true);
    expect(transaction.doc.content.eq(state.doc.content)).toBe(true);
    expect(chalkLeePageSizePt(transaction.doc.attrs.runtimePage)).toEqual({ width: 1190.55, height: 841.89 });
    expect(transaction.doc.attrs.runtimePage.marginsPt).toEqual(state.doc.attrs.runtimePage.marginsPt);
  });

  it("undoes page changes independently of text edits and redoes them in order", () => {
    let { state } = setup();
    const initialPage = state.doc.attrs.runtimePage;
    state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, { orientation: "landscape" })!));
    state = state.apply(closeHistory(state.tr.insertText("正文")));
    const edited = state.doc;
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.textContent).not.toContain("正文");
    expect(state.doc.attrs.runtimePage.orientation).toBe("landscape");
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimePage).toEqual(initialPage);
    expect(redo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(redo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(edited)).toBe(true);
  });

  it("persists actual page appearance while omitting the editor's runtime attribute", async () => {
    const { document, state } = setup();
    const next = state.apply(chalkLeePageSettingsTransaction(state, { marginsPt: { left: 36 }, background: { type: "solid", color: "#fffaf0" }, printBackground: false })!);
    const saved = { ...document, appearance: { ...document.appearance, page: next.doc.attrs.runtimePage as ChalkLeePageAppearance }, content: sanitizeChalkLeeEditorJson(next.doc.toJSON()) as ChalkLeeRootNode };
    expect(JSON.stringify(saved.content)).not.toContain("runtimePage");
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(saved, []));
    expect(archive.document.appearance.page).toEqual(next.doc.attrs.runtimePage);
    expect(archive.document.content).toEqual(document.content);
    expect(validateChalkLeeSemantics(archive.document, archive.manifest)).toEqual([]);
  });

  it("preserves custom margins, supports partial changes, and rejects unusable values", () => {
    const { state } = setup();
    const custom = chalkLeePageSettingsTransaction(state, { marginsPt: { top: 42 } })!;
    const page = custom.doc.attrs.runtimePage as ChalkLeePageAppearance;
    expect(page.marginsPt).toEqual({ ...state.doc.attrs.runtimePage.marginsPt, top: 42 });
    expect(chalkLeeMarginPreset(page)).toBe("custom");
    expect(chalkLeeMarginPreset({ ...page, marginsPt: { top: 36, right: 36, bottom: 36, left: 36 } })).toBe("narrow");
    for (const top of [-1, NaN, Infinity, 10000]) expect(chalkLeePageSettingsTransaction(state, { marginsPt: { top } })).toBeNull();
    expect(chalkLeePageSettingsTransaction(state, {})).toBeNull();
  });

  it("retains image backgrounds through layout changes and restores them on undo", () => {
    let { state } = setup();
    const background = { type: "image", assetId: "paper", fit: "cover", opacity: .5, fallbackColor: "#fff" } as const;
    state = state.apply(chalkLeePageSettingsTransaction(state, { background })!);
    state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, { orientation: "landscape" })!));
    expect(state.doc.attrs.runtimePage.background).toEqual(background);
    state = state.apply(closeHistory(chalkLeePageSettingsTransaction(state, { background: { type: "solid", color: "#fffaf0" } })!));
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.attrs.runtimePage.background).toEqual(background);
    expect(state.doc.attrs.runtimePage.orientation).toBe("landscape");
  });
});

describe("the body text of the whole document", () => {
  const withBody = (css?: string) => {
    const { document, state } = setup();
    const doc = schema.nodeFromJSON({ ...document.content, attrs: { runtimePage: document.appearance.page, runtimeBody: document.appearance.body, runtimeDesign: css ? { name: "橙色", css } : null } });
    return { document, state: EditorState.create({ schema, doc, plugins: [history()], selection: TextSelection.atStart(doc) }) };
  };

  it("saves size, line height and space after as one undoable step without touching the content", async () => {
    let { document, state } = withBody();
    const original = state.doc;
    state = state.apply(closeHistory(chalkLeeBodySettingsTransaction(state, { fontSizePt: 12, lineHeight: 1.5, paragraphSpaceAfterPt: 6 })!));
    expect(state.doc.content.eq(original.content)).toBe(true);
    const saved = { ...document, appearance: { ...document.appearance, body: state.doc.attrs.runtimeBody }, content: sanitizeChalkLeeEditorJson(state.doc.toJSON()) as ChalkLeeRootNode };
    const archive = await readChalkLeeArchive(await createChalkLeeArchive(saved, []));
    expect(archive.document.appearance.body).toMatchObject({ fontSizePt: 12, lineHeight: 1.5, paragraphSpaceAfterPt: 6 });
    expect(JSON.stringify(archive.document.content)).not.toContain("runtimeBody");
    state = state.apply(chalkLeeBodySettingsTransaction(state, { paragraphSpaceAfterPt: 0 })!);
    expect(state.doc.attrs.runtimeBody.paragraphSpaceAfterPt).toBeUndefined();
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(undo(state, tr => { state = state.apply(tr); })).toBe(true);
    expect(state.doc.eq(original)).toBe(true);
  });

  it("changes the paper even where the template's CSS set the line height, keeping the rest of it", () => {
    const css = ":root { --design-primary: #e8710a; line-height: 1.65 !important; }\nh2 { line-height: 1.5; }";
    let { state } = withBody(css);
    expect(chalkLeeShownBody(state.doc.attrs.runtimeBody, css).lineHeight).toBe(1.65);
    state = state.apply(chalkLeeBodySettingsTransaction(state, { lineHeight: 2 })!);
    const next = state.doc.attrs.runtimeDesign.css as string;
    expect(chalkLeeShownBody(state.doc.attrs.runtimeBody, next).lineHeight).toBe(2);
    expect(next).toContain("--design-primary: #e8710a");
    expect(next).toContain("h2 { line-height: 1.5; }");
    expect(chalkLeeBodySettingsTransaction(state, { lineHeight: 2 })).toBeNull();
  });

  it("changes the fonts even where the template's CSS set them on the whole page", () => {
    const css = ':root { --design-primary: #1f4e8c; font-family: "Songti SC", serif !important; }';
    let { state } = withBody(css);
    // 正文 says so until a face is chosen.
    expect(chalkLeeShownBody(state.doc.attrs.runtimeBody, css).cssFontFaces).toEqual(['"Songti SC"', "serif"]);
    const fontFamilies = chalkLeeDocumentFontFamilies(state.doc.attrs.runtimeBody.fontFamilies, { chinese: "kaiti" });
    state = state.apply(chalkLeeBodySettingsTransaction(state, { fontFamilies })!);
    const next = state.doc.attrs.runtimeDesign.css as string;
    expect(next).not.toContain("font-family");
    expect(chalkLeeShownBody(state.doc.attrs.runtimeBody, next).cssFontFaces).toBeNull();
    expect(next).toContain("--design-primary: #1f4e8c");
    expect(state.doc.attrs.runtimeBody.fontFamilies).toEqual(fontFamilies);
  });

  it("reads and takes apart a font shorthand the CSS set on the whole page", () => {
    const css = ':root { font: bold 12pt/1.6 "Songti SC", serif !important; }';
    let { state } = withBody(css);
    const shown = chalkLeeShownBody(state.doc.attrs.runtimeBody, css);
    expect(shown).toMatchObject({ fontSizePt: 12, lineHeight: 1.6, cssFontFaces: ['"Songti SC"', "serif"] });
    // Choosing a face takes the faces off; the size and line height the CSS gave stay, still winning over the paper.
    state = state.apply(chalkLeeBodySettingsTransaction(state, { fontFamilies: chalkLeeDocumentFontFamilies(state.doc.attrs.runtimeBody.fontFamilies, { chinese: "kaiti" }) })!);
    const next = state.doc.attrs.runtimeDesign.css as string;
    expect(next).not.toMatch(/font-family|font:/);
    expect(next).toContain("font-size: 12pt !important");
    expect(next).toContain("line-height: 1.6 !important");
    expect(next).toContain("font-weight: bold !important");
  });

  it("reads faces the CSS names through its own variables", () => {
    const css = ':root { --design-font: "Songti SC", serif; font-family: var(--design-font) !important; }';
    expect(chalkLeeShownBody(withBody(css).state.doc.attrs.runtimeBody, css).cssFontFaces).toEqual(['"Songti SC"', "serif"]);
    // Without !important the paper's own body font shows, and so 正文 shows that.
    const unimportant = ':root { font-family: "Kaiti SC", serif; }';
    expect(chalkLeeShownBody(withBody(unimportant).state.doc.attrs.runtimeBody, unimportant).cssFontFaces).toBeNull();
  });

  it("rejects sizes and line heights no paper can use", () => {
    const { state } = withBody();
    for (const fontSizePt of [0, -1, NaN, 200]) expect(chalkLeeBodySettingsTransaction(state, { fontSizePt })).toBeNull();
    for (const lineHeight of [0, NaN, 10]) expect(chalkLeeBodySettingsTransaction(state, { lineHeight })).toBeNull();
  });

  it("takes both faces a document chooses itself, Times New Roman and 宋体 on purpose the longest of them", () => {
    const { state } = withBody();
    const fontFamilies = chalkLeeDocumentFontFamilies(chalkLeeDocumentFontFamilies(CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies, { latin: "times" }), { chinese: "song" });
    const next = state.apply(chalkLeeBodySettingsTransaction(state, { fontFamilies })!);
    expect(next.doc.attrs.runtimeBody.fontFamilies).toEqual(fontFamilies);
    expect(chalkLeeBodySettingsTransaction(state, { fontFamilies: [] })).toBeNull();
  });
});
