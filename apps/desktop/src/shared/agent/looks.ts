import {
  CHALKLEE_INDENTS, CHALKLEE_PAGE_DECORATION_LIMIT, chalkLeeCategoryName, chalkLeeCategoryNumberingWith, chalkLeeDesignNumberRules, chalkLeeDesignTableRules, chalkLeeDesignWithoutVariables, chalkLeeQuestionCategoryOf, chalkLeeStyleTableWithoutCategory,
  isChalkLeeNumberedCategory, type ChalkLeeBlockText, type ChalkLeeBoxStyle, type ChalkLeeCategoryNumberBadge, type ChalkLeeDesignedLook, type ChalkLeeDocument, type ChalkLeeHeadingNumbering, type ChalkLeeParagraphLook, type ChalkLeeTableStyle, type ChalkLeeQuestionOwnLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import { quoteCssFontFamily } from "../document/bodyFonts";
import { chalkLeeBoxGroup, chalkLeeBoxKindWord, chalkLeeBoxStyleShows, chalkLeeBoxTitleWord, chalkLeeClassStyles, chalkLeeClassStyleForKind, chalkLeeKindAttrsIn } from "../document/blockKinds";
import { CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../document/boxPresets";
import { chalkLeeBlockTextWith } from "../document/blockText";
import { CHALKLEE_DESIGNED_LOOK_NAME, chalkLeeDesignedLooks, chalkLeeDesignWithNumberRules, chalkLeeDesignWithTableRules, chalkLeeKeepingDesigned, chalkLeeStylesForHeadingLook, chalkLeeSubNumberChoice, withPaperNumberDesign, type SubNumberChoice } from "../document/designedLooks";
import { chalkLeeClassStyleName, chalkLeeWithFramedClassLook } from "../document/classLooks";
import { CHALKLEE_DECORATION_PRESETS, chalkLeeDecorationPresetOf, chalkLeeDecorationPresetSettings } from "../document/decorationPresets";
import { chalkLeeMostHeadingsTyped } from "../document/headingNumberParts";
import {
  CHALKLEE_HEADING_PRESETS, chalkLeeDesignWithHeadingLevelColour, chalkLeeDesignWithHeadingLevelPreset, chalkLeeDesignWithHeadingPreset, chalkLeeHeadingLevelPresets
} from "../document/headingPresets";
import { chalkLeeHandNumberLength, type ChalkLeeLayout } from "../document/layouts";
import { chalkLeeFrameNumbering, chalkLeeFrameWithNumbering } from "../document/numbering";
import { chalkLeeOwnLookLikeClass } from "../document/ownLooks";
import { chalkLeePagePictureOf, chalkLeeWithPageDecoration } from "../document/pagePictures";
import { chalkLeeDecorationItems, chalkLeeDrawingSettings, type ChalkLeeDecorationEven, type ChalkLeeDecorationPages } from "../document/pageDrawings";
import { chalkLeePaperWithDecorationPreset } from "../document/paperMarks";
import { chalkLeeColourVariables, chalkLeeLookPalette } from "../document/palettes";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeDesignWithClassSolutionPreset, chalkLeeDesignWithDesignedSolutions, chalkLeeDesignWithSolutionPreset } from "../document/solutionPresets";
import { chalkLeeHeadingLevelName } from "../document/specialParagraphs";
import { chalkLeeWithIndentPoints } from "../document/styleEdits";
import { chalkLeeTableStyleSettled, chalkLeeTableStylePatched } from "../document/tableLooks";
import type { AgentOptionLayout } from "./editing";

/** What 排版 offers to pick by name, for ChalkLee AI to pick the same way: the document then looks as if it was picked there. */

type JsonNode = { type: string; text?: string; marks?: JsonMark[]; attrs?: Record<string, any>; content?: JsonNode[] };
type JsonMark = { type: string; attrs?: Record<string, any> };
const nodesOf = (document: ChalkLeeDocument) => document.content.content as unknown as JsonNode[];
const isQuestion = (node: JsonNode) => node.type === "question" || node.type === "questionGroup";
const wordsIn = (node: JsonNode): string => node.type === "text" ? node.text ?? "" : (node.content ?? []).map(wordsIn).join("");

function named<T extends { id: string; name: string }>(items: readonly T[], raw: string, what: string): T {
  const wanted = raw.trim(), found = items.find(item => item.name === wanted) ?? items.find(item => item.id === wanted);
  if (!found) throw new Error(`${what}“${wanted.slice(0, 20)}”不存在，可用：${items.map(item => item.name).join("、")}。`);
  return found;
}

function setCss(next: ChalkLeeDocument, css: string) {
  const { design } = next.appearance;
  if (css === (design?.css ?? "")) return;
  if (css || design?.name) next.appearance.design = { ...(design?.name ? { name: design.name } : {}), css };
  else delete next.appearance.design;
}
/** White words on a colour print on nothing unless the paper prints its backgrounds. */
const printsFills = (next: ChalkLeeDocument) => { if (!next.appearance.page.printBackground) next.appearance.page = { ...next.appearance.page, printBackground: true }; };

/** Automatic numbers on the headings; most of them having one typed by hand, the typed ones give way, or each would show two. */
export function setAgentHeadingNumbering(next: ChalkLeeDocument, numbering: ChalkLeeHeadingNumbering | null) {
  const before = next.appearance.headingNumbering;
  if (!numbering) { delete next.appearance.headingNumbering; return; }
  next.appearance.headingNumbering = { ...numbering };
  const fromLevel = numbering.fromLevel ?? 2;
  if (before && before.style === numbering.style && (before.fromLevel ?? 2) === fromLevel) return;
  const headings = nodesOf(next).filter(node => node.type === "heading" && Number(node.attrs?.level) >= fromLevel && wordsIn(node).trim());
  const typed = headings.flatMap(node => {
    const first = node.content?.[0], length = first?.type === "text" ? chalkLeeHandNumberLength(first.text ?? "") : 0;
    return length && length < wordsIn(node).length ? [{ node, first: first!, length }] : [];
  });
  if (!typed.length || typed.length * 2 < headings.length) return;
  for (const { node, first, length } of typed) {
    first.text = first.text!.slice(length);
    if (!first.text) node.content!.shift();
    if (node.attrs) delete node.attrs.numberLength;
  }
}

/** Puts the document's own looks away before others take their place, as 排版 does, so the teacher can choose them again. */
export function putAwayAgentLooks(next: ChalkLeeDocument, targets: readonly string[]) {
  const { design, styles, questionNumbering, tableStyle, designedLooks } = next.appearance;
  const looks = chalkLeeKeepingDesigned(designedLooks, { css: design?.css, styles, questionNumbering, tableStyle }, targets);
  if (looks?.length) next.appearance.designedLooks = looks;
}

/** The document's own looks by name, for each thing that has any: those in use and those put away. */
export function agentDesignedLooks(document: Pick<ChalkLeeDocument, "appearance">, targets: readonly string[]) {
  const { design, styles, questionNumbering, tableStyle, designedLooks } = document.appearance;
  return Object.fromEntries(targets.map(target => [target, chalkLeeDesignedLooks(designedLooks, { css: design?.css, styles, questionNumbering, tableStyle }, target)] as const).filter(([, looks]) => looks.length));
}

/**
 * How a class's numbers are drawn, chosen by name or taken back from the document's own (`document`): what its CSS drew
 * them with is put away with the colours meant for it.
 */
export function setAgentNumberLook(next: ChalkLeeDocument, table: ChalkLeeStyleTable | undefined, category: number, look: ChalkLeeCategoryNumberBadge | "document" | null): ChalkLeeStyleTable | undefined {
  const target = `number.${category}`, css = next.appearance.design?.css;
  const drawn = Boolean(chalkLeeDesignNumberRules(css, category).own);
  const source = { ...next, appearance: { ...next.appearance, styles: table } };
  const designed = look === "document" ? designedAgentLook(source, target, CHALKLEE_DESIGNED_LOOK_NAME) : null;
  if (!drawn && !designed) return chalkLeeCategoryNumberingWith(table, category, { numberLook: look === "document" ? null : look });
  const looks = chalkLeeKeepingDesigned(next.appearance.designedLooks, { css, styles: table, questionNumbering: next.appearance.questionNumbering }, [target]);
  if (looks?.length) next.appearance.designedLooks = looks;
  setCss(next, chalkLeeDesignWithNumberRules(css, category, designed?.css ?? ""));
  if (designed && category === 1) next.appearance.questionNumbering = withPaperNumberDesign(next.appearance.questionNumbering, designed.questionNumbering);
  const { numberLook = null, color = null, labelColor = null } = designed?.numbering ?? { numberLook: look === "document" ? null : look };
  return chalkLeeCategoryNumberingWith(table, category, { numberLook, color, labelColor });
}

export type AgentSubNumberLook = Extract<SubNumberChoice, string> | "document" | "本文档" | `本文档 ${number}`;
/** Use the same drawing and saved choices as the number strip in the editor. */
export function setAgentSubNumberLook(next: ChalkLeeDocument, look: AgentSubNumberLook) {
  const choice = look === "text" || look === "disc" || look === "rounded" || look === "outline" ? look
    : designedAgentLook(next, "subNumbers", look === "document" ? CHALKLEE_DESIGNED_LOOK_NAME : look);
  if (!choice) throw new Error("没有这个小题号样式。");
  const { appearance } = next;
  const result = chalkLeeSubNumberChoice({ css: appearance.design?.css, questionNumbering: appearance.questionNumbering }, choice);
  putAwayAgentLooks(next, ["subNumbers"]);
  setCss(next, result.css);
  if (Object.keys(result.questionNumbering).length) appearance.questionNumbering = result.questionNumbering;
  else delete appearance.questionNumbering;
}

export type AgentTableStyle = { [K in Exclude<keyof ChalkLeeTableStyle, "look">]?: ChalkLeeTableStyle[K] | null } & { look?: ChalkLeeTableStyle["look"] | "document" };
/**
 * How tables are drawn, what is not written staying as it is, or as the document's own CSS drew them (`document`). What
 * that CSS drew them with is put away, unless it is written in the same change (`drawnHere`).
 */
export function setAgentTableStyle(next: ChalkLeeDocument, wanted: AgentTableStyle | null, drawnHere: boolean) {
  const { appearance } = next, designed = wanted?.look === "document" ? designedAgentLook(next, "tables", CHALKLEE_DESIGNED_LOOK_NAME) : null;
  if (designed || !drawnHere && chalkLeeDesignTableRules(appearance.design?.css).own) {
    putAwayAgentLooks(next, ["tables"]);
    setCss(next, chalkLeeDesignWithTableRules(appearance.design?.css, designed?.css ?? ""));
  }
  const { look, ...rest } = wanted ?? {};
  const style = wanted && chalkLeeTableStyleSettled(chalkLeeTableStylePatched(designed ? designed.tableStyle : appearance.tableStyle, { ...rest, ...look && look !== "document" ? { look } : {} }));
  if (style) appearance.tableStyle = style;
  else delete appearance.tableStyle;
}

/** The figures of a class coloured by its setting alone, over what the document's CSS says of them. */
export function freeAgentNumberColour(next: ChalkLeeDocument, category: number) {
  const css = next.appearance.design?.css, { own } = chalkLeeDesignNumberRules(css, category);
  if (own.includes("--design-number-color")) setCss(next, chalkLeeDesignWithNumberRules(css, category, chalkLeeDesignWithoutVariables(own, "--design-number-color")));
}

/** One of the document's own looks by its name (本文档, 本文档 2), or null where `name` is not one. */
function designedAgentLook(next: ChalkLeeDocument, target: string, name: string) {
  if (!name.trim().startsWith(CHALKLEE_DESIGNED_LOOK_NAME)) return null;
  const { design, styles, questionNumbering, tableStyle, designedLooks } = next.appearance;
  const looks = chalkLeeDesignedLooks(designedLooks, { css: design?.css, styles, questionNumbering, tableStyle }, target);
  const found = looks.find(look => look.name.replace(/\s/g, "") === name.replace(/\s/g, "")) ?? (name.trim() === CHALKLEE_DESIGNED_LOOK_NAME ? looks.findLast(look => !look.current) ?? looks[0] : undefined);
  if (!found) throw new Error(looks.length ? `没有“${name.trim().slice(0, 20)}”，文档自己的样式有：${looks.map(look => look.name).join("、")}。` : "文档没有自己设计过的样式。");
  return found.look;
}

/** Puts the document's own looks of the levels away with the settings they were designed with, before `designed` or a preset takes their place. */
function takeHeadingSettings(next: ChalkLeeDocument, levels: readonly number[], designed: ChalkLeeDesignedLook | null) {
  putAwayAgentLooks(next, levels.map(level => `h${level}`));
  for (const level of levels) {
    const styles = chalkLeeStylesForHeadingLook({ css: next.appearance.design?.css, styles: next.appearance.styles }, level, designed);
    if (styles) next.appearance.styles = styles;
    else delete next.appearance.styles;
  }
}

export type AgentHeadingLook = string | Record<string, string | { look?: string; color?: string | null }>;
/** 标题's styles: one of them for every level, or a level's own with its colour. */
export function setAgentHeadingLook(next: ChalkLeeDocument, wanted: AgentHeadingLook) {
  const css = () => next.appearance.design?.css;
  // A look that sets the number apart brings numbers with it when the headings have none.
  const numbers = (look: { numbered?: boolean }, levels: (level: number) => boolean) => {
    if (!look.numbered || next.appearance.headingNumbering) return;
    const headings = nodesOf(next).filter(node => node.type === "heading").map(node => ({ level: Number(node.attrs?.level), text: wordsIn(node), split: node.attrs?.numberLength }));
    if (!chalkLeeMostHeadingsTyped(headings, levels)) setAgentHeadingNumbering(next, { style: "decimal", fromLevel: 2 });
  };
  if (typeof wanted === "string") {
    const preset = named(CHALKLEE_HEADING_PRESETS, wanted, "标题样式");
    takeHeadingSettings(next, [1, 2, 3, 4, 5, 6], null);
    setCss(next, chalkLeeDesignWithHeadingPreset(css(), preset));
    if (preset.needsBackground) printsFills(next);
    return numbers(preset, level => level >= 2);
  }
  for (const [key, value] of Object.entries(wanted)) {
    const level = Number(/^h([1-6])$/.exec(key)?.[1]);
    if (!level) throw new Error(`headingLook 的键“${key}”须是 h1 至 h6：h1 大标题，h2 标题 1，h3 标题 2……`);
    const { look: name, color } = typeof value === "string" ? { look: value, color: undefined } : value;
    const own = name === undefined ? null : designedAgentLook(next, `h${level}`, name);
    if (name !== undefined) takeHeadingSettings(next, [level], own);
    if (own) setCss(next, chalkLeeDesignWithHeadingLevelPreset(css(), { id: "document", name: CHALKLEE_DESIGNED_LOOK_NAME, level, css: own.css, alike: [], needsBackground: false, numbered: false }));
    else if (name !== undefined) {
      const look = named(chalkLeeHeadingLevelPresets(level), name, `${chalkLeeHeadingLevelName(level)}的样式`);
      setCss(next, chalkLeeDesignWithHeadingLevelPreset(css(), look));
      if (look.needsBackground) printsFills(next);
      numbers(look, at => at === level);
    }
    if (color !== undefined) setCss(next, chalkLeeDesignWithHeadingLevelColour(css(), level, color === null ? null : chalkLeeColourVariables(color)));
  }
}

/** 答案解析's styles, for the whole document or for one kind of question; null has the kind follow the document again. */
export function setAgentSolutionLook(next: ChalkLeeDocument, name: string | null, category?: number) {
  const own = name === null || category !== undefined ? null : designedAgentLook(next, "solutions", name);
  if (category === undefined) putAwayAgentLooks(next, ["solutions"]);
  if (own) return setCss(next, chalkLeeDesignWithDesignedSolutions(next.appearance.design?.css, own.css));
  const preset = name === null ? null : named(CHALKLEE_SOLUTION_PRESETS, name, "答案解析样式"), css = next.appearance.design?.css;
  if (category === undefined) { if (preset) setCss(next, chalkLeeDesignWithSolutionPreset(css, preset)); }
  else setCss(next, chalkLeeDesignWithClassSolutionPreset(css, category, preset));
  if (preset?.needsBackground) printsFills(next);
}

export type AgentDecorationPatch = boolean | null | { opacity?: number; color?: string; pages?: ChalkLeeDecorationPages; even?: ChalkLeeDecorationEven; x?: number; y?: number; size?: number };
/**
 * 装饰 on the page as 排版 lists them: the built-in ones by name, the teacher's pictures as 图片1, 图片2…, and what was
 * drawn for this document by the name it was given, or as 图案1, 图案2…; one drawn for each side of a book is one.
 */
export function agentDecorationsOn(document: Pick<ChalkLeeDocument, "appearance">) {
  const drawn = document.appearance.pageDecorations ?? [];
  return chalkLeeDecorationItems(drawn).map(({ kind, name, index, evenIndex }) => {
    if (kind === "preset") return { index, name, ...chalkLeeDecorationPresetSettings(drawn[index]) };
    if (kind === "picture") {
      const { x, y, size, opacity, pages, even } = chalkLeePagePictureOf(drawn[index]) ?? {};
      return { index, name, x, y, size, opacity, pages, even };
    }
    return { index, name, ...chalkLeeDrawingSettings(drawn[index], evenIndex === null ? undefined : drawn[evenIndex]) };
  });
}
export function setAgentDecorations(next: ChalkLeeDocument, wanted: Record<string, AgentDecorationPatch>) {
  let { page } = next.appearance, decorations = next.appearance.pageDecorations ?? [];
  // A built-in one goes on and off as 装饰 does it, a note column with the outer margin it needs.
  const toggle = (id: string) => ({ page, decorations } = chalkLeePaperWithDecorationPreset(decorations, page, id, chalkLeeLookPalette(next.appearance.design?.css, { exact: true })));
  // Pictures and drawings keep the names they were read by while some are taken off.
  const others = new Map(chalkLeeDecorationItems(decorations).filter(item => item.kind !== "preset").map(item => [item.name, decorations[item.index]]));
  for (const [raw, change] of Object.entries(wanted)) {
    const name = raw.trim().replace(/^(图片|图案)\s+(?=[0-9]+$)/, "$1"), other = others.has(name) || /^(?:图片|图案)[0-9]*$/.test(name);
    const drawn = () => other ? decorations.indexOf(others.get(name)!) : decorations.findIndex(item => chalkLeeDecorationPresetOf(item) === preset!.id);
    const preset = other ? null : named(CHALKLEE_DECORATION_PRESETS, raw, "装饰");
    if (other && drawn() < 0) throw new Error(`页面上没有“${raw}”：图片由老师在排版的“装饰”里添加，已有的见 document_style_read 的 decorations。`);
    if (change === false || change === null) {
      if (drawn() >= 0) { if (preset) toggle(preset.id); else decorations = chalkLeeWithPageDecoration(decorations, page, drawn(), null); }
      continue;
    }
    if (drawn() < 0) {
      const count = decorations.length;
      toggle(preset!.id);
      if (drawn() < 0 && decorations.length === count) throw new Error(`页面装饰最多 ${CHALKLEE_PAGE_DECORATION_LIMIT} 个，密封线、水印和图片也算在内：请先去掉一个。`);
    }
    if (typeof change !== "object") continue;
    const at = drawn();
    decorations = chalkLeeWithPageDecoration(decorations, page, at, preset ? { opacity: change.opacity, pages: change.pages, color: change.color } : change);
    if (other) others.set(name, decorations[at]);
  }
  next.appearance.page = page;
  if (decorations.length) next.appearance.pageDecorations = decorations;
  else delete next.appearance.pageDecorations;
}

function eachQuestion(document: ChalkLeeDocument, visit: (question: JsonNode) => void) {
  const walk = (nodes: JsonNode[]) => nodes.forEach(node => { if (isQuestion(node)) visit(node); else if (node.content) walk(node.content); });
  walk(nodesOf(document));
}
/** 选项排列 of every question, or of one kind's. */
export function setAgentOptionLayout(next: ChalkLeeDocument, layout: AgentOptionLayout, category?: number) {
  const lay = (node: JsonNode) => { if (node.type === "optionGroup") node.attrs = { ...node.attrs, layout }; else node.content?.forEach(lay); };
  eachQuestion(next, question => { if (category === undefined || chalkLeeQuestionCategoryOf(question.attrs?.category) === category) lay(question); });
}

/** The frame a name stands for in the document, copied in from its template or the presets where it is not there yet. */
export function agentBoxStyleRef(next: ChalkLeeDocument, raw: string, template?: ChalkLeeLayout): string {
  const wanted = raw.trim(), { boxStyles = {} } = next.appearance;
  const titled = (styles: Record<string, ChalkLeeBoxStyle>) => Object.entries(styles).find(([, style]) => !style.basedOn && (style.name?.trim() === wanted || chalkLeeBoxTitleWord(style.frame?.label ?? "") === wanted))?.[0];
  const here = boxStyles[wanted] ? wanted : titled(boxStyles);
  if (here) return here;
  const offered = template?.boxStyles ?? {}, from = offered[wanted] ? wanted : titled(offered);
  const preset = from ? undefined : CHALKLEE_BOX_PRESETS.find(item => item.name === wanted || item.id === wanted);
  if (!from && !preset) throw new Error(`没有叫“${wanted.slice(0, 20)}”的样式：用 document_style_read 的 boxStyles 中的样式名，或预设框样式的名称（${CHALKLEE_BOX_PRESETS.map(item => item.name).join("、")}）。`);
  const name = from ?? chalkLeeBoxPresetStyleName(preset!.id);
  next.appearance.boxStyles = { ...boxStyles, ...(boxStyles[name] ? {} : { [name]: structuredClone(from ? offered[from] : preset!.style) }) };
  return name;
}

const styleAt = (document: ChalkLeeDocument, ref: unknown) => document.appearance.boxStyles?.[typeof ref === "string" ? ref : document.appearance.defaults.boxStyleRef ?? ""];
const boxWord = (document: ChalkLeeDocument, box: JsonNode) => chalkLeeBoxKindWord({ kind: box.attrs?.kind, label: box.attrs?.label }, styleAt(document, box.attrs?.styleRef)?.frame?.label);
/** The blocks of 知识 and 正文 and what kind each is; a frame round questions is theirs, not a kind. */
const kindBoxes = (document: ChalkLeeDocument) => nodesOf(document).filter(node => node.type === "box" && !node.content?.some(isQuestion)).map(box => ({ box, word: boxWord(document, box) })).filter(item => item.word);

/** A block in another look keeps what it is called; one left with neither a line nor a title prints its kind's name, or knowledge could not be told from 正文. */
function setBoxStyle(next: ChalkLeeDocument, box: JsonNode, word: string, ref: string) {
  const was = styleAt(next, box.attrs?.styleRef), numbering = chalkLeeFrameNumbering(was?.frame);
  let style = next.appearance.boxStyles![ref];
  if (numbering?.numbered && !style.frame?.numbered) {
    // Blocks counted by their title, 方法1 方法2, go on counting in the new look.
    style = { ...structuredClone(style), frame: chalkLeeFrameWithNumbering(style.frame, numbering) };
    ref = `${ref}.numbered`;
    next.appearance.boxStyles = { ...next.appearance.boxStyles, [ref]: style };
  }
  const printed = (was?.frame?.label ?? "").trim(), own = box.attrs?.label;
  const title = typeof own === "string" ? own : printed && printed !== (style.frame?.label ?? "").trim() ? printed : null;
  const label = title !== null && !title.trim() && !chalkLeeBoxStyleShows(style) && chalkLeeBoxGroup(word) === "knowledge" ? word : title;
  const { label: _label, ownStyle: _own, ...rest } = box.attrs ?? {};
  box.attrs = { ...rest, styleRef: ref, ...(label === null ? {} : { label }) };
}

/** The kinds of 知识 and 正文 the document has, as 排版 lists them, with the style each is in. */
export function agentBlockKinds(document: ChalkLeeDocument) {
  const kinds = new Map<string, { name: string; group: "knowledge" | "body"; count: number; style: string | null; ownLooks?: number }>();
  for (const { box, word } of kindBoxes(document)) {
    const kind = kinds.get(word) ?? { name: word, group: chalkLeeBoxGroup(word), count: 0, style: null };
    kind.count += 1;
    if (box.attrs?.ownStyle) kind.ownLooks = (kind.ownLooks ?? 0) + 1;
    else kind.style ??= box.attrs?.styleRef ?? document.appearance.defaults.boxStyleRef ?? null;
    kinds.set(word, kind);
  }
  return [...kinds.values()];
}
/** A kind of 知识 or 正文 in a style: all its blocks, but for those with a look of their own. */
export function setAgentBlockKindStyles(next: ChalkLeeDocument, wanted: Record<string, string>, template?: ChalkLeeLayout) {
  for (const [raw, style] of Object.entries(wanted)) {
    const word = chalkLeeBoxTitleWord(raw), blocks = kindBoxes(next).filter(item => item.word === word);
    if (!blocks.length) throw new Error(`文档里没有“${raw.slice(0, 20)}”这一种${agentBlockKinds(next).length ? `，现有：${agentBlockKinds(next).map(kind => kind.name).join("、")}` : ""}。把一段内容设为某一种用 content_update 的 wrap 和 kind。`);
    const ref = agentBoxStyleRef(next, style, template), shared = blocks.filter(item => !item.box.attrs?.ownStyle);
    for (const { box } of shared.length ? shared : blocks) setBoxStyle(next, box, word, ref);
  }
}
/** One block's own style, the others of its kind keeping theirs; null has it look as its kind again. */
export function setAgentBoxLook(next: ChalkLeeDocument, box: JsonNode, style: string | null) {
  const word = boxWord(next, box), others = kindBoxes(next).filter(item => item.box !== box && item.word === word && !item.box.attrs?.ownStyle);
  if (style === null) {
    const { styleRef: _style, ownStyle: _own, ...rest } = box.attrs ?? {};
    const taken = word && !box.content?.some(isQuestion) ? chalkLeeKindAttrsIn({ ...next, content: { ...next.content, content: next.content.content.filter(node => node !== (box as unknown)) } }, word, rest.label) : null;
    box.attrs = { ...rest, ...(taken?.styleRef ? { styleRef: taken.styleRef } : {}), ...(rest.label === undefined && taken?.label !== undefined ? { label: taken.label } : {}) };
    return;
  }
  const ref = agentBoxStyleRef(next, style);
  setBoxStyle(next, box, word, ref);
  if (others.length && others.some(item => (item.box.attrs?.styleRef ?? null) !== box.attrs!.styleRef)) box.attrs!.ownStyle = true;
}

/** The class of a template's a name such as 三类 stands for, or the kind it is for: 例题 is 二类. */
function templateClass(template: ChalkLeeLayout | undefined, raw: string): { template: ChalkLeeLayout; from: number } {
  if (!template) throw new Error("这份文档没有套用模板，没有一类、二类、三类的样式可选：先用 layout 套用模板，或用其他字段直接写样子。");
  const classes = [1, ...chalkLeeClassStyles(template.styles)], wanted = raw.trim();
  const from = classes.find(category => chalkLeeClassStyleName(template.styles, category) === wanted || String(category) === wanted) ?? chalkLeeClassStyleForKind(template.styles, wanted);
  if (from === null || from === undefined) throw new Error(`模板里没有“${wanted.slice(0, 20)}”，可用：${classes.map(category => chalkLeeClassStyleName(template.styles, category)).join("、")}。`);
  return { template, from };
}
/** A kind of question drawn as one of the template's classes is: number, frame, spacing, parts and answers. Its name and prefix stay. */
export function setAgentClassLook(next: ChalkLeeDocument, table: ChalkLeeStyleTable | undefined, category: number, name: string, given?: ChalkLeeLayout): ChalkLeeStyleTable | undefined {
  const { template, from } = templateClass(given, name);
  const look = chalkLeeWithFramedClassLook({ table, css: next.appearance.design?.css ?? "", boxStyles: next.appearance.boxStyles ?? {} }, category,
    { table: template.styles, css: template.design?.css ?? "", boxStyles: template.boxStyles ?? {} }, from);
  setCss(next, look.css);
  if (Object.keys(look.boxStyles).length) next.appearance.boxStyles = look.boxStyles;
  return look.table;
}
/** A kind of question taken off: its questions are 普通题 again. */
export function withoutAgentQuestionKind(next: ChalkLeeDocument, table: ChalkLeeStyleTable | undefined, category: number) {
  if (!isChalkLeeNumberedCategory(category)) throw new Error("普通题不能删除。");
  eachQuestion(next, question => { if (chalkLeeQuestionCategoryOf(question.attrs?.category) === category) { delete question.attrs!.category; delete question.attrs!.ownLook; } });
  return chalkLeeStyleTableWithoutCategory(table, category);
}

export type AgentQuestionLook = {
  /** As one of the template's classes: 一类, 二类, 三类. */
  style?: string;
  /** A frame by name; false for none, null as its kind. */
  frame?: string | false | null;
  numberLook?: ChalkLeeQuestionOwnLook["numberLook"] | null;
  color?: string | null; labelColor?: string | null; brackets?: boolean | null; spaceBeforePt?: number | null;
  text?: { [K in keyof ChalkLeeBlockText]?: ChalkLeeBlockText[K] | null } | null;
};
/** 只这一道: one question drawn its own way, its kind's others as they are; null has it look as its kind again. */
export function setAgentQuestionLook(next: ChalkLeeDocument, question: JsonNode, look: AgentQuestionLook | null, template?: ChalkLeeLayout) {
  const attrs = question.attrs ??= {};
  if (look === null) { delete attrs.ownLook; return; }
  const { style, frame, text, ...fields } = look, { appearance } = next;
  let own: Record<string, unknown> = { ...attrs.ownLook };
  if (style !== undefined) {
    const { template: from, from: category } = templateClass(template, style);
    const like = chalkLeeOwnLookLikeClass({ styles: appearance.styles, questionNumbering: appearance.questionNumbering, css: appearance.design?.css, body: appearance.body }, chalkLeeQuestionCategoryOf(attrs.category), from, category);
    own = { boxStyleRef: like.frame ? agentBoxStyleRef(next, like.frame.name, from) : "", ...like.look };
  }
  for (const [field, value] of Object.entries(fields)) if (value === null) delete own[field]; else if (value !== undefined) own[field] = value;
  if (frame === null) delete own.boxStyleRef;
  else if (frame !== undefined) own.boxStyleRef = frame === false ? "" : agentBoxStyleRef(next, frame, template);
  if (text === null) delete own.text;
  else if (text !== undefined) { const words = chalkLeeBlockTextWith(own.text as ChalkLeeBlockText | undefined, text); if (words) own.text = words; else delete own.text; }
  if (Object.keys(own).length) attrs.ownLook = own;
  else delete attrs.ownLook;
}

const BLOCK_FIELDS = ["textAlign", "lineHeight", "spaceBeforePt", "spaceAfterPt", "firstLineIndentPt", "firstLineIndentChars", "indentLeftPt", "indentRightPt"] as const;
const WORD_FIELDS = ["color", "fontFamily", "fontSizePt", "fontWeight"] as const;
export type AgentBlockLook = { [K in typeof BLOCK_FIELDS[number] | typeof CHALKLEE_INDENTS[number]["characters"] | keyof ChalkLeeBlockText]?: ChalkLeeParagraphLook[K] | null };
/**
 * One heading or paragraph formatted by itself, all of its words at once, as the toolbar formats them; null has it look
 * as its kind again. Its own left and right indents are kept in points: `kindSizePt` is the size of its kind.
 */
export function setAgentBlockLook(node: JsonNode, asked: AgentBlockLook | null, kindSizePt: number) {
  const attrs = node.attrs ??= {}, words = (node.content ?? []).filter(child => child.type === "text" || child.type === "mathInline");
  const styleOf = (child: JsonNode) => child.marks?.find(mark => mark.type === "textStyle")?.attrs ?? {};
  const write = (child: JsonNode, style: Record<string, unknown>) => {
    const kept = Object.fromEntries(Object.entries(style).filter(([, value]) => value !== null && value !== undefined)), rest = (child.marks ?? []).filter(mark => mark.type !== "textStyle");
    const marks = Object.keys(kept).length ? [...rest, { type: "textStyle", attrs: kept }] : rest;
    if (marks.length) child.marks = marks; else delete child.marks;
  };
  const mark = (type: "bold" | "italic" | "underline", on: boolean) => { for (const child of words) if (child.type === "text") {
    const rest = (child.marks ?? []).filter(item => item.type !== type), marks = on ? [...rest, { type }] : rest;
    if (marks.length) child.marks = marks; else delete child.marks;
  } };
  if (asked === null) {
    for (const field of BLOCK_FIELDS) delete attrs[field];
    const texts = words.filter(child => child.type === "text" && child.text?.trim());
    // A word set apart inside it keeps its own.
    for (const field of WORD_FIELDS) if (texts.length && texts.every(child => styleOf(child)[field] === styleOf(texts[0])[field])) for (const child of words) write(child, { ...styleOf(child), [field]: null });
    for (const type of ["bold", "italic", "underline"] as const) if (texts.length && texts.every(child => child.marks?.some(item => item.type === type && !item.attrs?.style))) mark(type, false);
    return;
  }
  const look = chalkLeeWithIndentPoints(asked, asked.fontSizePt ?? (words[0] && styleOf(words[0]).fontSizePt) ?? kindSizePt);
  for (const field of BLOCK_FIELDS) if (look[field] === null) delete attrs[field]; else if (look[field] !== undefined) attrs[field] = look[field];
  if (look.firstLineIndentPt != null && look.firstLineIndentChars === undefined) delete attrs.firstLineIndentChars;
  const style: Record<string, unknown> = {};
  if (look.color !== undefined) style.color = look.color;
  if (look.fontSizePt !== undefined) style.fontSizePt = look.fontSizePt;
  if (look.fontFamilies !== undefined) style.fontFamily = look.fontFamilies?.length ? look.fontFamilies.map(quoteCssFontFamily).join(", ") : null;
  if (look.fontWeight !== undefined) style.fontWeight = look.fontWeight === "normal" ? "normal" : null;
  if (Object.keys(style).length) for (const child of words) write(child, { ...styleOf(child), ...style });
  if (look.fontWeight !== undefined) mark("bold", look.fontWeight === "bold");
  if (look.italic !== undefined) mark("italic", Boolean(look.italic));
  if (look.underline !== undefined) mark("underline", Boolean(look.underline));
}

/**
 * What a heading level's style is given takes the place of formatting every heading of the level carries alike — the
 * title's own centring — which is how the level looks; a heading formatted apart from the others keeps its own.
 */
export function freeAgentHeadings(content: JsonNode, level: number, patch: Readonly<Record<string, unknown>>) {
  const headings: JsonNode[] = [];
  const walk = (node: JsonNode) => { if (node.type === "heading") { if (Number(node.attrs?.level ?? 1) === level && node.content?.length) headings.push(node); } else node.content?.forEach(walk); };
  walk(content);
  const own = (heading: JsonNode, field: string): unknown => {
    if ((BLOCK_FIELDS as readonly string[]).includes(field)) return heading.attrs?.[field] ?? null;
    const texts = heading.content!.filter(child => child.type === "text" && child.text?.trim());
    const marked = (type: string) => texts.length > 0 && texts.every(child => child.marks?.some(mark => mark.type === type && !mark.attrs?.style));
    if (field === "italic" || field === "underline") return marked(field) || null;
    const name = field === "fontFamilies" ? "fontFamily" : field;
    if (!(WORD_FIELDS as readonly string[]).includes(name)) return null;
    const [first, ...rest] = texts.map(child => child.marks?.find(mark => mark.type === "textStyle")?.attrs?.[name] ?? null);
    return first != null && rest.every(value => value === first) ? first : field === "fontWeight" && marked("bold") ? "bold" : null;
  };
  const set = new Set(Object.entries(patch).filter(([, value]) => value != null).map(([field]) => field));
  for (const { points, characters } of CHALKLEE_INDENTS) if (set.has(points) || set.has(characters)) set.add(points).add(characters);
  for (const field of set) {
    const values = headings.map(heading => own(heading, field));
    if (values.length && values[0] !== null && values.every(value => value === values[0])) for (const heading of headings) setAgentBlockLook(heading, { [field]: null }, 0);
  }
}

/** What a template offers a kind of question to look as, for the model to choose from. */
export const agentTemplateClasses = (template: Pick<ChalkLeeLayout, "styles">) => [1, ...chalkLeeClassStyles(template.styles)].map(category => {
  const { numberLook, boxStyleRef } = template.styles?.categories?.[String(category)] ?? {}, kind = category === 1 ? "普通题" : chalkLeeCategoryName(template.styles, category);
  return { name: chalkLeeClassStyleName(template.styles, category), for: kind, ...(numberLook ? { numberLook } : {}), ...(boxStyleRef ? { frame: true } : {}) };
});
