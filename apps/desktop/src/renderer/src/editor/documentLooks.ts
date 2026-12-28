import type { JSONContent } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCssDeclarations, chalkLeeDesignNumberRules, chalkLeeDesignWithoutVariables, type ChalkLeeCategoryNumberBadge, type ChalkLeeDesign, type ChalkLeeDesignedLook, type ChalkLeeDocument,
  type ChalkLeePageAppearance, type ChalkLeeQuestionCategory, type ChalkLeeStyleTable, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { chalkLeeDesignedLooks, chalkLeeDesignWithNumberRules, chalkLeeKeepingDesigned, chalkLeeStylesForHeadingLook, chalkLeeSubNumberChoice, withPaperNumberDesign, type SubNumberChoice, type ChalkLeeDesignedSource } from "../../../shared/document/designedLooks";
import { CHALKLEE_NO_LAYOUT, CHALKLEE_RESERVED_LAYOUT_NAMES, chalkLeeDocumentBoxStyle, chalkLeeEditorDocumentInLayout, chalkLeeLayoutNameNow, chalkLeePlainTitle, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeDesignWithHeadingLevelColour, chalkLeeDesignWithHeadingLevelLook, chalkLeeDesignWithHeadingLevelPreset, chalkLeeDesignWithHeadingPreset, type ChalkLeeHeadingLevelLook, type ChalkLeeHeadingLevelPreset, type ChalkLeeHeadingPreset } from "../../../shared/document/headingPresets";
import { chalkLeeColourVariables, chalkLeeDocumentInPalette, type ChalkLeePalette } from "../../../shared/document/palettes";
import { chalkLeeDesignWithClassSolutionPreset, chalkLeeDesignWithDesignedSolutions, chalkLeeDesignWithSolutionPreset, type ChalkLeeSolutionPreset } from "../../../shared/document/solutionPresets";
import { chalkLeeDecorationsWithoutMarks } from "../../../shared/document/paperMarks";
import { chalkLeeAgentAppearanceTransaction, chalkLeeAgentDocumentTransaction, replaceChalkLeeContent } from "./agentTransaction";
import { CHALKLEE_BOX_STYLE_PREVIEW_NAME, type ChalkLeeBoxStylePreview } from "./boxStyles";
import { chalkLeeBoxStyleName, chalkLeeEditorLayout, chalkLeeQuestionFrameName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeCategoryNumberTransaction, chalkLeeLayoutTransaction as layoutChange } from "./paragraphStyleEdits";

/** A whole look shown on the paper while its thumbnail is pointed at: the CSS, the page geometry, the paper parts, every box and the body text. */
export interface ChalkLeeLookPreview {
  css: string;
  page?: ChalkLeePageAppearance;
  body?: ChalkLeeTextAppearance;
  layout?: ChalkLeeEditorLayout;
  boxes?: ChalkLeeBoxStylePreview;
}

/** Whether taking a template is going back to it: the document is in it already. A document in 无 has none to go back to. */
export const chalkLeeRestoresLayout = (layout: ChalkLeeLayout, previous: ChalkLeeLayout | undefined): boolean => layout.name === previous?.name && layout.name !== CHALKLEE_NO_LAYOUT;

/** How the document would look with the layout, drawn without writing anything; `previous` is the layout it is in. */
export const chalkLeeLayoutLookPreview = (document: ChalkLeeDocument, layout: ChalkLeeLayout, previous?: ChalkLeeLayout): ChalkLeeLookPreview =>
  withTitleLook(lookPreviewOf(document, chalkLeeEditorDocumentInLayout(document, layout, "preview", previous, chalkLeeRestoresLayout(layout, previous))), document);

/**
 * A title still carrying the application's own spacing and size loses them with the template, so the preview draws it
 * the template's way over them. The paper's own title is 16pt on lines 1.95 high.
 */
function withTitleLook(preview: ChalkLeeLookPreview, document: ChalkLeeDocument): ChalkLeeLookPreview {
  const first = document.content.content[0];
  const look = chalkLeeCssDeclarations(preview.css, ["h1"]);
  const extra: string[] = [];
  const title = chalkLeePlainTitle(document);
  if (title) {
    const at = `h1[data-node-id="${String(title.attrs?.id)}"]`;
    const rule = (property: string, plain: string) => `${property}: ${look.get(property) ?? plain} !important;`;
    extra.push(`${at} { ${rule("font-size", "16pt")} ${rule("line-height", "1.95")} ${rule("margin-top", "0")} ${rule("margin-bottom", "0")} } ${at} span { font-size: inherit !important; }`);
  }
  if (first?.type === "heading" && Number(first.attrs?.level) === 1 && first.attrs?.textAlign === "center" && look.get("text-align") === "left") {
    extra.push(`h1[data-node-id="${String(first.attrs?.id)}"] { text-align: left !important; }`);
  }
  return extra.length ? { ...preview, css: `${preview.css}\n${extra.join("\n")}` } : preview;
}

export const chalkLeePaletteLookPreview = (document: ChalkLeeDocument, palette: ChalkLeePalette | null, template?: ChalkLeeLayout): ChalkLeeLookPreview =>
  lookPreviewOf(document, chalkLeeDocumentInPalette(document, palette, template));

function lookPreviewOf(document: ChalkLeeDocument, applied: ChalkLeeDocument): ChalkLeeLookPreview {
  const boxes: ChalkLeeBoxStylePreview = {};
  const layout = chalkLeeEditorLayout(applied);
  let plain = CHALKLEE_BOX_STYLE_PREVIEW_NAME;
  for (let i = 1; layout.boxStyles[plain]; i++) plain = `${CHALKLEE_BOX_STYLE_PREVIEW_NAME}-${i}`;
  for (const node of applied.content.content) {
    if (node.type !== "box") continue;
    const style = chalkLeeDocumentBoxStyle(applied.appearance, node.attrs.styleRef);
    // A book can have hundreds of boxes using one rule. Reuse the template's
    // selector instead of compiling another copy of its CSS for every box.
    const name = chalkLeeBoxStyleName(layout, node.attrs.styleRef) ?? plain;
    boxes[String(node.attrs.id)] = { name, style, label: typeof node.attrs.label === "string" ? node.attrs.label : style.frame?.label ?? "" };
  }
  return { css: applied.appearance.design?.css ?? "", layout, boxes,
    ...(JSON.stringify(applied.appearance.page) !== JSON.stringify(document.appearance.page) ? { page: applied.appearance.page } : {}),
    ...(JSON.stringify(applied.appearance.body) !== JSON.stringify(document.appearance.body) ? { body: applied.appearance.body } : {}) };
}

/** JSON with its keys in order, so two looks written in a different order still compare equal. */
function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

/** What built-in templates draw a little better since 2026-12-17: a document that took one before is in it all the same. */
const asBefore = (look: string) => look.replaceAll(" background-clip: text !important;", "").replaceAll(" min-height: 1lh;", "")
  .replaceAll(" [data-chalklee-box] > [data-chalklee-frame-label] > [data-chalklee-frame-bracket] { display: none; }", "");

/**
 * What a paper looks like, to compare: every framed block and class of question by the look it is drawn in, whatever
 * the style is called, what it is for and where it came from. Saving a look as a template changes those and nothing
 * on the paper.
 */
function lookOf(document: ChalkLeeDocument): string {
  const { boxStyles, defaults, styles, design, pageDecorations, designedLooks: _putAway, ...appearance } = document.appearance;
  const drawn = (ref: string | undefined) => {
    const { name: _name, appliesTo: _appliesTo, basedOn: _basedOn, frame, ...style } = chalkLeeDocumentBoxStyle({ boxStyles, defaults }, ref);
    const { label: _label, ...lines } = frame ?? {};
    return { ...style, frame: lines };
  };
  const framed = (look: { boxStyleRef?: string }) => look.boxStyleRef ? drawn(look.boxStyleRef) : null;
  const { boxStyleRef: _default, ...others } = defaults;
  return asBefore(sortedJson({
    appearance: {
      ...appearance, defaults: others, frame: drawn(undefined), pageDecorations: chalkLeeDecorationsWithoutMarks(pageDecorations),
      ...(design ? { design: { ...design, ...(design.name ? { name: chalkLeeLayoutNameNow(design.name) } : {}) } } : {}),
      ...(styles ? { styles: { ...styles, paragraphs: Object.fromEntries(Object.entries(styles.paragraphs ?? {}).filter(([key, style]) => key.startsWith("role.") || Object.keys(style.look).length)), ...(styles.categories ? { categories: Object.fromEntries(Object.entries(styles.categories).map(([category, entry]) => {
        const { appliesTo: _appliesTo, boxStyleRef, ...look } = entry;
        return [category, { ...look, frame: framed({ boxStyleRef }) }];
      })) } : {}) } } : {})
    },
    blocks: document.content.content.flatMap((node): unknown[] => {
      if (node.type === "box") {
        const { styleRef, label, ownStyle: _ownStyle, ...attrs } = node.attrs;
        return [{ ...attrs, label: label ?? chalkLeeDocumentBoxStyle(document.appearance, styleRef).frame?.label ?? "", look: drawn(styleRef) }];
      }
      return (node.type === "question" || node.type === "questionGroup") && node.attrs.ownLook?.boxStyleRef ? [{ id: node.attrs.id, look: framed(node.attrs.ownLook) }] : [];
    })
  }));
}

/**
 * Whether the document still looks the way the template makes it, its boxes included: taking the template again
 * would change nothing. A document changed since, by a heading or answer style or a box, no longer does.
 */
export function chalkLeeLooksLike(document: ChalkLeeDocument, layout: ChalkLeeLayout): boolean {
  return lookOf(chalkLeeEditorDocumentInLayout(document, layout, "preview", undefined, true)) === lookOf(document);
}

/** Whether what the template says is as it says it, whatever the teacher set where it says nothing. */
export function chalkLeeFollowsLayout(document: ChalkLeeDocument, layout: ChalkLeeLayout): boolean {
  return lookOf(chalkLeeEditorDocumentInLayout(document, layout, "preview")) === lookOf(document);
}

/**
 * The layout given to the open document as one undoable step, with the document it makes. `restore` takes the document
 * back to the template it is in.
 */
export function chalkLeeLayoutTransaction(state: EditorState, document: ChalkLeeDocument, layout: ChalkLeeLayout, prepare: PrepareNodes, previous?: ChalkLeeLayout, restore = false) {
  return lookTransaction(state, document, chalkLeeEditorDocumentInLayout(document, layout, "apply", previous, restore), prepare);
}

/** The document's colours changed as one undoable step, with the document it makes. */
export const chalkLeePaletteTransaction = (state: EditorState, document: ChalkLeeDocument, palette: ChalkLeePalette | null, template: ChalkLeeLayout | undefined, prepare: PrepareNodes) =>
  lookTransaction(state, document, chalkLeeDocumentInPalette(document, palette, template), prepare);

type PrepareNodes = (nodes: JSONContent[], document: ChalkLeeDocument) => JSONContent[];
function lookTransaction(state: EditorState, before: ChalkLeeDocument, next: ChalkLeeDocument, prepare: PrepareNodes) {
  const content = next.content.content;
  // Generated output blocks can shift the correspondence between saved and
  // displayed blocks. Use the usual complete projection in that case.
  if (state.doc.childCount !== content.length) {
    return { document: next, transaction: chalkLeeAgentDocumentTransaction(state, next, nodes => prepare(nodes, next)) };
  }
  const transaction = chalkLeeAgentAppearanceTransaction(state, next);
  const layout = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout;
  // A frame can change even when the question or box has the same style
  // reference. Other untouched paragraphs and formulas also stay shared in undo.
  const changed: number[] = [];
  content.forEach((node, i) => {
    if (node !== before.content.content[i] || node.type === "box" ||
      (node.type === "question" || node.type === "questionGroup") &&
        (state.doc.child(i).attrs.runtimeClassFrame || chalkLeeQuestionFrameName(layout, node.attrs.category, node.attrs.ownLook))) changed.push(i);
  });
  if (!changed.length) return { document: next, transaction };
  const blocks = state.doc.content.content.slice();
  const prepared = prepare(changed.map(i => content[i]) as JSONContent[], next);
  changed.forEach((index, i) => {
    const node = state.schema.nodeFromJSON(prepared[i]);
    node.check();
    if (!blocks[index].eq(node)) blocks[index] = node;
  });
  return { document: next, transaction: replaceChalkLeeContent(state, transaction, state.doc.copy(Fragment.fromArray(blocks))) };
}

/** What draws the document's own looks now, for telling them from the application's. */
export function chalkLeeDesignedSourceOf(state: EditorState): ChalkLeeDesignedSource {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  return { css: (state.doc.attrs.runtimeDesign as ChalkLeeDesign | null)?.css, styles: layout?.styles, questionNumbering: layout?.questionNumbering, tableStyle: layout?.tableStyle };
}

/** Puts the document's own looks of the targets away, in the step that gives them others, so they can be chosen again. */
export function putAwayDesigned(transaction: Transaction, state: EditorState, targets: readonly string[]) {
  const layout = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return;
  const looks = chalkLeeKeepingDesigned(layout.designedLooks, chalkLeeDesignedSourceOf(state), targets);
  if (looks !== layout.designedLooks) transaction.setDocAttribute("runtimeLayout", { ...layout, designedLooks: looks });
}

/** The document's own looks for one thing, those put away and the one in use, for its row on the panel. */
export const chalkLeeDesignedLooksIn = (state: EditorState, target: string) =>
  chalkLeeDesignedLooks((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.designedLooks, chalkLeeDesignedSourceOf(state), target);

/** Switch the number on a part and keep its drawing in the same undo step. */
export function chalkLeeSubNumberTransaction(state: EditorState, choice: SubNumberChoice) {
  const source = chalkLeeDesignedSourceOf(state);
  const { css, questionNumbering } = chalkLeeSubNumberChoice(source, choice);
  const transaction = layoutChange(state, { questionNumbering: Object.keys(questionNumbering).length ? questionNumbering : undefined }) ?? state.tr;
  if (css !== (source.css ?? "")) {
    const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
    transaction.setDocAttribute("runtimeDesign", css || design?.name ? { ...design, css } : null);
  }
  if (!transaction.docChanged) return null;
  putAwayDesigned(transaction, state, ["subNumbers"]);
  return transaction;
}

/** One undoable step that marks answers and analyses with a look of the document's own again. */
export function chalkLeeDesignedSolutionTransaction(state: EditorState, look: ChalkLeeDesignedLook) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignWithDesignedSolutions(design?.css, look.css);
  if (css === (design?.css ?? "")) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", { ...(design?.name ? { name: design.name } : {}), css });
  putAwayDesigned(transaction, state, ["solutions"]);
  return transaction;
}

/**
 * One undoable step that draws a class's numbers in one of the application's ways, or in a look of the document's own
 * again. Numbers the document's CSS drew give that up whole, with the colours chosen for it: white figures meant for
 * a filled square would not show without it.
 */
export function chalkLeeNumberLookTransaction(state: EditorState, category: ChalkLeeQuestionCategory, look: ChalkLeeCategoryNumberBadge | null | ChalkLeeDesignedLook): Transaction | null {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null, target = `number.${category}`;
  const designed = look !== null && typeof look === "object" ? look : null;
  const own = chalkLeeDesignNumberRules(design?.css, category).own;
  if (!own && !designed) return chalkLeeCategoryNumberTransaction(state, category, { numberLook: look as ChalkLeeCategoryNumberBadge | null });
  const { numberLook = null, color = null, labelColor = null } = designed?.numbering ?? { numberLook: look as ChalkLeeCategoryNumberBadge | null };
  const transaction = chalkLeeCategoryNumberTransaction(state, category, { numberLook, color, labelColor }) ?? state.tr;
  const css = chalkLeeDesignWithNumberRules(design?.css, category, designed?.css ?? "");
  if (css !== (design?.css ?? "")) transaction.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  if (category === CHALKLEE_ORDINARY_CATEGORY) {
    const { questionNumbering: was, ...rest } = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout, { color: _color, ...plain } = was ?? {};
    const numbering = designed ? withPaperNumberDesign(was, designed.questionNumbering) : plain;
    transaction.setDocAttribute("runtimeLayout", numbering && Object.keys(numbering).length ? { ...rest, questionNumbering: numbering } : rest);
  }
  putAwayDesigned(transaction, state, [target]);
  return transaction.docChanged ? transaction : null;
}

/** One undoable step that colours a class's figures alone, whatever draws them. */
export function chalkLeeNumberColourTransaction(state: EditorState, category: ChalkLeeQuestionCategory, color: string | null): Transaction | null {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const { own } = chalkLeeDesignNumberRules(design?.css, category);
  const transaction = chalkLeeCategoryNumberTransaction(state, category, { color });
  if (!own.includes("--design-number-color")) return transaction;
  const css = chalkLeeDesignWithNumberRules(design?.css, category, chalkLeeDesignWithoutVariables(own, "--design-number-color"));
  return (transaction ?? state.tr).setDocAttribute("runtimeDesign", { ...(design?.name ? { name: design.name } : {}), css });
}

/** The document's CSS with a heading preset. */
export function chalkLeeHeadingLookCss(design: ChalkLeeDesign | null | undefined, preset: ChalkLeeHeadingPreset) {
  return chalkLeeDesignWithHeadingPreset(design?.css, preset);
}

/**
 * One undoable step that gives every heading the preset's look. A look drawn on a coloured background also prints
 * the paper's backgrounds, or its white words would print on nothing.
 */
export function chalkLeeHeadingPresetTransaction(state: EditorState, preset: ChalkLeeHeadingPreset) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeHeadingLookCss(design, preset);
  if (css === (design?.css ?? "")) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  putAwayDesigned(transaction, state, ["h1", "h2", "h3", "h4", "h5", "h6"]);
  setStyles(transaction, chalkLeeHeadingPresetStyles(state));
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (preset.needsBackground && page && !page.printBackground) transaction.setDocAttribute("runtimePage", { ...page, printBackground: true });
  return transaction;
}

/** The paragraph styles once every heading takes a preset, or those of one level a look: a look of the document's own takes its settings with it. */
export const chalkLeeHeadingPresetStyles = (state: EditorState) =>
  [1, 2, 3, 4, 5, 6].reduce((styles, level) => chalkLeeStylesForHeadingLook({ ...chalkLeeDesignedSourceOf(state), styles }, level, null), chalkLeeDesignedSourceOf(state).styles);
export const chalkLeeHeadingLevelStyles = (state: EditorState, look: ChalkLeeHeadingLevelPreset) => chalkLeeStylesForHeadingLook(chalkLeeDesignedSourceOf(state), look.level, look.designed ?? null);

function setStyles(transaction: Transaction, styles: ChalkLeeStyleTable | undefined) {
  const layout = transaction.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout || JSON.stringify(layout.styles) === JSON.stringify(styles)) return;
  const { styles: _styles, ...rest } = layout;
  transaction.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/** One undoable step that gives the headings of one level a look of their own; a filled look also prints backgrounds. */
export function chalkLeeHeadingLevelPresetTransaction(state: EditorState, look: ChalkLeeHeadingLevelPreset) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignWithHeadingLevelPreset(design?.css, look), styles = chalkLeeHeadingLevelStyles(state, look);
  if (css === (design?.css ?? "") && JSON.stringify(styles) === JSON.stringify(chalkLeeDesignedSourceOf(state).styles)) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  putAwayDesigned(transaction, state, [`h${look.level}`]);
  setStyles(transaction, styles);
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (look.needsBackground && page && !page.printBackground) transaction.setDocAttribute("runtimePage", { ...page, printBackground: true });
  return transaction;
}

/** One undoable step that draws one level's headings in a colour of their own, or in the layout's again (null). */
export function chalkLeeHeadingLevelColourTransaction(state: EditorState, level: number, color: string | null) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignWithHeadingLevelColour(design?.css, level, color ? chalkLeeColourVariables(color) : null);
  if (css === (design?.css ?? "")) return null;
  return state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
}

/** One undoable step that gives every answer and analysis the preset's look; a filled look also prints backgrounds. */
export function chalkLeeSolutionPresetTransaction(state: EditorState, preset: ChalkLeeSolutionPreset | null, category?: number) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  // A class of its own (例题): a preset for its questions' labels, or none to mark them as 普通题's.
  const css = category === undefined ? preset ? chalkLeeDesignWithSolutionPreset(design?.css, preset) : design?.css ?? ""
    : chalkLeeDesignWithClassSolutionPreset(design?.css, category, preset);
  if (css === (design?.css ?? "")) return null;
  const transaction = state.tr.setDocAttribute("runtimeDesign", css || design?.name ? { ...(design?.name ? { name: design.name } : {}), css } : null);
  if (category === undefined) putAwayDesigned(transaction, state, ["solutions"]);
  const page = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (preset?.needsBackground && page && !page.printBackground) transaction.setDocAttribute("runtimePage", { ...page, printBackground: true });
  return transaction;
}

/**
 * The layout a document is in, by its name; a document that never took a look is in 无. One that took the plain look
 * before 2026-12-05 kept its name then, 标准, and is in 无 as long as it still looks plain.
 */
export function chalkLeeCurrentLayoutName(document: Pick<ChalkLeeDocument, "appearance">): string | null {
  const { appearance } = document;
  const named = appearance.design?.name?.trim();
  if (named && !CHALKLEE_RESERVED_LAYOUT_NAMES.includes(named)) return chalkLeeLayoutNameNow(named);
  const plain = !appearance.design?.css?.trim() && !Object.keys(appearance.boxStyles ?? {}).length && !appearance.headerFooter
    && !appearance.questionNumbering && !appearance.pageDecorations?.length;
  return plain ? CHALKLEE_NO_LAYOUT : null;
}

const STYLE_KEYS = ["color", "fontFamily", "fontSizePt"] as const;

/** The formatting given to a whole heading by hand: what every piece of its text carries, and its alignment. */
export function chalkLeeHeadingLevelLookOf(heading: ProseMirrorNode): ChalkLeeHeadingLevelLook | null {
  const texts: ProseMirrorNode[] = [];
  heading.descendants(node => { if (node.isText && node.text?.trim()) texts.push(node); });
  if (!texts.length) return null;
  const style = (node: ProseMirrorNode): Record<string, unknown> => node.marks.find(mark => mark.type.name === "textStyle")?.attrs ?? {};
  const marked = (name: string) => texts.every(node => node.marks.some(mark => mark.type.name === name && !mark.attrs.style));
  const look: ChalkLeeHeadingLevelLook = {};
  for (const key of STYLE_KEYS) {
    const value = style(texts[0])[key];
    if (value != null && value !== "" && texts.every(node => style(node)[key] === value)) Object.assign(look, { [key]: value });
  }
  if (texts.every(node => style(node).fontWeight === "normal")) look.fontWeight = "normal";
  else if (marked("bold")) look.fontWeight = "bold";
  if (marked("italic")) look.italic = true;
  if (marked("underline")) look.underline = true;
  if (typeof heading.attrs.textAlign === "string" && heading.attrs.textAlign) look.textAlign = heading.attrs.textAlign;
  return Object.keys(look).length ? look : null;
}

/** Takes off a heading the formatting that covers all of it; a word set apart inside it keeps its own. */
function withoutHeadingHandLook(transaction: Transaction, heading: ProseMirrorNode, position: number) {
  const look = chalkLeeHeadingLevelLookOf(heading);
  if (!look) return;
  const { marks } = transaction.doc.type.schema;
  const dropped = [...STYLE_KEYS.filter(key => look[key] != null), ...(look.fontWeight === "normal" ? ["fontWeight"] : [])];
  heading.descendants((node, offset) => {
    if (!node.isText) return;
    const from = position + 1 + offset;
    const to = from + node.nodeSize;
    if (look.fontWeight === "bold" && marks.bold) transaction.removeMark(from, to, marks.bold);
    if (look.italic && marks.italic) transaction.removeMark(from, to, marks.italic);
    if (look.underline && marks.underline) transaction.removeMark(from, to, marks.underline);
    const textStyle = node.marks.find(mark => mark.type.name === "textStyle");
    if (!textStyle || !dropped.length) return;
    const kept = Object.fromEntries(Object.entries(textStyle.attrs).filter(([key, value]) => !dropped.includes(key) && value != null && value !== ""));
    transaction.removeMark(from, to, textStyle.type);
    if (Object.keys(kept).length) transaction.addMark(from, to, textStyle.type.create(kept));
  });
  if (look.textAlign) transaction.setNodeAttribute(position, "textAlign", null);
}

/**
 * One undoable step that makes one heading's hand formatting the look of every heading of its level: the look goes
 * into the document CSS, so headings added later have it too, and the same formatting comes off those headings.
 */
export function chalkLeeHeadingLevelLookTransaction(state: EditorState, level: number, look: ChalkLeeHeadingLevelLook) {
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  const css = chalkLeeDesignWithHeadingLevelLook(design?.css, level, look);
  const transaction = state.tr.setDocAttribute("runtimeDesign", { ...(design?.name ? { name: design.name } : {}), css });
  let headings = 0;
  state.doc.descendants((node, position) => {
    if (node.type.name !== "heading") return;
    if (Number(node.attrs.level) === level) {
      headings++;
      withoutHeadingHandLook(transaction, node, position);
    }
    return false;
  });
  return { transaction, headings };
}
