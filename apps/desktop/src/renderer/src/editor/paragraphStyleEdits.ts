import type { EditorState } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_ORDINARY_CATEGORY, CHALKLEE_QUESTION_REGIONS, chalkLeeCategoryName, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeCategoryStyleKey, chalkLeeClassStyleKey, chalkLeeParagraphLook,
  chalkLeeStyleKeyFor, chalkLeeStyleTableIsEmpty, isChalkLeeOrdinaryApart, sameChalkLeeValue, type ChalkLeeCategoryNumberLook, type ChalkLeeCategoryNumbering, type ChalkLeeParagraphLook,
  type ChalkLeeStyleTable
} from "@chalklee/format";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { CHALKLEE_ROLE_NAMES, chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";

/** What a style's own entry sets; `null` takes the field off again, so the style follows what it is based on. */
export type ChalkLeeStylePatch = { [K in keyof ChalkLeeParagraphLook]?: ChalkLeeParagraphLook[K] | null };

/** The uses a paragraph can be marked with, by the names a teacher knows them by; another use keeps the name it was given. */
export { CHALKLEE_ROLE_NAMES };

/** The name the panel shows for a key, and the name a style saved under it carries. */
export function chalkLeeStyleKeyLabel(key: string, styles?: ChalkLeeStyleTable): string {
  const heading = /^h([1-6])$/.exec(key);
  if (heading) return chalkLeeHeadingLevelName(Number(heading[1]));
  // A class picked whole in 排版 (class.2) is called by its name: 例题.
  const whole = /^class\.([0-9]+)$/.exec(key);
  if (whole) return chalkLeeCategoryName(styles, Number(whole[1]));
  // A class's own looks: 例题, and 例题的题干.
  const category = chalkLeeCategoryStyleKey(key);
  if (category) {
    const name = chalkLeeCategoryName(styles, category.category);
    const region = category.region ? CHALKLEE_QUESTION_REGIONS.find(item => item.id === category.region)?.name : null;
    return region ? `${name}的${region}` : name;
  }
  // A special paragraph goes by the name the teacher or the template gave it: 说明 renamed 提示.
  const role = /^role\.(.+)$/.exec(key)?.[1];
  if (role) return styles?.paragraphs?.[key]?.name?.trim() || (CHALKLEE_ROLE_NAMES[role] ?? role);
  return ({ body: "正文", "q.stem": "题干", "q.option": "选项", "q.answer": "答案", "q.analysis": "解析" } as Record<string, string>)[key] ?? key;
}

/** The look a key shows now: what its style sets, over whatever it is based on. */
export function chalkLeeStyleLookIn(state: EditorState, key: string): ChalkLeeParagraphLook {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  return chalkLeeParagraphLook(layout?.styles, key);
}

/** Whether the document writes a style of its own for the key, rather than showing the template's. */
export function chalkLeeStyleIsOwn(state: EditorState, key: string): boolean {
  const own = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles?.paragraphs?.[key];
  // A name of its own is not a look.
  return Boolean(own && (Object.keys(own.look ?? {}).length || own.basedOn));
}

/** The `role` keys the document's paragraphs use, so a style can be written for each without typing a name. */
export function chalkLeeRoleKeys(doc: KindedDoc): string[] {
  return [...chalkLeeParagraphKeysIn(doc)].filter(key => key.startsWith("role.")).sort((left, right) => left.localeCompare(right, "zh-CN"));
}

type KindedDoc = { descendants(callback: (node: { type: { name: string }; attrs: Record<string, unknown> }) => void): void };

/** Every kind of paragraph the document has, by its style key: h1, body, role.note. */
export function chalkLeeParagraphKeysIn(doc: KindedDoc): Set<string> {
  const keys = new Set<string>();
  doc.descendants(node => {
    const key = chalkLeeStyleKeyFor({ type: node.type.name, attrs: node.attrs });
    if (key) keys.add(key);
  });
  return keys;
}

const inRange = (value: unknown, low: number, high: number) => typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;

/**
 * Whether a patch may be written: every value in the range the style sheet allows, so a half-typed number never
 * reaches the file. A field set to `null` takes it off and is always allowed.
 */
export function chalkLeeStylePatchProblem(patch: ChalkLeeStylePatch): string | null {
  const limits: Partial<Record<keyof ChalkLeeParagraphLook, [number, number]>> = {
    fontSizePt: [5, 72], lineHeight: [.8, 4], spaceBeforePt: [0, 144], spaceAfterPt: [0, 144],
    firstLineIndentPt: [-144, 144], indentLeftPt: [0, 144], indentRightPt: [0, 144], borderRadiusPt: [0, 144]
  };
  for (const [field, [low, high]] of Object.entries(limits) as Array<[keyof ChalkLeeParagraphLook, [number, number]]>) {
    const value = patch[field];
    if (value == null) continue;
    if (!inRange(value, low, high)) return `${chalkLeeStyleFieldLabel(field)}须在 ${low} 至 ${high} 之间`;
  }
  if (patch.border && !inRange(patch.border.widthPt, 0, 144)) return "边框粗细须在 0 至 144 之间";
  for (const value of Object.values(patch.paddingPt ?? {})) if (!inRange(value, 0, 144)) return "内边距须在 0 至 144 之间";
  return null;
}

/** The field names the panel and its messages use. */
export function chalkLeeStyleFieldLabel(field: keyof ChalkLeeParagraphLook): string {
  return ({
    fontFamilies: "字体", fontSizePt: "字号", fontWeight: "字重", italic: "斜体", underline: "下划线", color: "字色",
    textAlign: "对齐", lineHeight: "行距", spaceBeforePt: "段前", spaceAfterPt: "段后", firstLineIndentPt: "首行缩进",
    indentLeftPt: "左缩进", indentRightPt: "右缩进", background: "底色", border: "边框", borderSides: "边框位置", borderRadiusPt: "圆角",
    paddingPt: "内边距", pageBreakBefore: "段前分页", keepWithNext: "与下段同页", css: "自定义 CSS"
  } as Record<keyof ChalkLeeParagraphLook, string>)[field];
}

/** The table with one key's look written, or with the key taken out when nothing is left to say. */
export function chalkLeeStyleTableWith(table: ChalkLeeStyleTable | undefined, key: string, patch: ChalkLeeStylePatch): ChalkLeeStyleTable | undefined {
  const current = table ?? { version: 1, paragraphs: {} };
  const own = current.paragraphs[key];
  const look: Record<string, unknown> = { ...(own?.look ?? {}) };
  for (const [field, value] of Object.entries(patch)) {
    if (value === null) delete look[field];
    else if (value !== undefined) look[field] = value;
  }
  const paragraphs = { ...current.paragraphs };
  // A style based on another still says something with no fields of its own: it is that style, under its own name; so
  // does a special paragraph given a name of its own.
  if (Object.keys(look).length || own?.basedOn || renamedRole(key, own?.name)) paragraphs[key] = { id: key, name: own?.name ?? chalkLeeStyleKeyLabel(key, table), ...(own?.basedOn ? { basedOn: own.basedOn } : {}), look };
  else delete paragraphs[key];
  // The 题类 a sheet lists stay with it when its last look goes.
  return chalkLeeStyleTableIsEmpty({ ...current, paragraphs }) ? undefined : { ...current, paragraphs };
}

/**
 * A style edit is a document step, so it shares undo, autosave and the template's changes with the rest. The document
 * draws every paragraph of that key from the style sheet, so one edit changes them all at once.
 */
export function chalkLeeStyleTransaction(state: EditorState, key: string, patch: ChalkLeeStylePatch): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current || chalkLeeStylePatchProblem(patch)) return null;
  const styles = chalkLeeStyleTableWith(current.styles, key, patch);
  if (JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return null;
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/**
 * The words of 普通题 as a whole, and whether each starts a page: its own, the other kinds keeping theirs. What its
 * stems, options, answers and analyses are set to stays with every kind, and from here on 普通题 has its own copy; with
 * nothing of its own left it is again what the rest start from.
 */
export function chalkLeeOrdinaryWholeTransaction(state: EditorState, patch: ChalkLeeStylePatch): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current || chalkLeeStylePatchProblem(patch)) return null;
  const whole = chalkLeeClassStyleKey(CHALKLEE_ORDINARY_CATEGORY);
  const parts = CHALKLEE_QUESTION_REGIONS.filter(item => item.id).map(item => ({ all: `q.${item.id}`, own: chalkLeeClassStyleKey(CHALKLEE_ORDINARY_CATEGORY, item.id) }));
  let styles = current.styles;
  if (!isChalkLeeOrdinaryApart(styles)) for (const { all, own } of parts) if (Object.keys(chalkLeeParagraphLook(styles, all)).length) styles = chalkLeeStyleTableWith(styles, own, chalkLeeParagraphLook(styles, all));
  styles = chalkLeeStyleTableWith(styles, whole, patch);
  if (styles && !styles.paragraphs[whole] && !styles.categories?.[String(CHALKLEE_ORDINARY_CATEGORY)]?.apart
    && parts.every(({ all, own }) => sameChalkLeeValue(chalkLeeParagraphLook(styles, own), styles?.paragraphs[own] ? chalkLeeParagraphLook(styles, all) : {}))) {
    const paragraphs = Object.fromEntries(Object.entries(styles.paragraphs).filter(([key]) => !parts.some(part => part.own === key)));
    styles = chalkLeeStyleTableIsEmpty({ ...styles, paragraphs }) ? undefined : { ...styles, paragraphs };
  }
  if (JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return null;
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/** Whether a special paragraph's style is named other than the paragraph use is: 说明 renamed 提示. */
function renamedRole(key: string, name: string | undefined): boolean {
  const role = /^role\.(.+)$/.exec(key)?.[1];
  return Boolean(role && name?.trim() && name.trim() !== (CHALKLEE_ROLE_NAMES[role] ?? role));
}

/**
 * Names a special paragraph (说明 → 提示) as one document step; a blank name gives it back the name of its use. Its
 * paragraphs and what any template sets for it stay with it, as they go by the use, not the name.
 */
export function chalkLeeStyleRenameTransaction(state: EditorState, key: string, name: string): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const role = /^role\.(.+)$/.exec(key)?.[1];
  if (!current || !role) return null;
  const table = current.styles ?? { version: 1 as const, paragraphs: {} };
  const own = table.paragraphs[key];
  const next = name.trim().slice(0, 20) || (CHALKLEE_ROLE_NAMES[role] ?? role);
  const paragraphs = { ...table.paragraphs };
  if (Object.keys(own?.look ?? {}).length || own?.basedOn || renamedRole(key, next)) paragraphs[key] = { ...(own ?? { id: key, look: {} }), id: key, name: next };
  else delete paragraphs[key];
  const styles = chalkLeeStyleTableIsEmpty({ ...table, paragraphs }) ? undefined : { ...table, paragraphs };
  if (JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return null;
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/** Takes a style off the document, so its paragraphs show the template's look again; a name of its own stays. */
export function chalkLeeStyleResetTransaction(state: EditorState, key: string): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const own = current?.styles?.paragraphs?.[key];
  if (!current?.styles || !own) return null;
  const paragraphs = { ...current.styles.paragraphs };
  if (renamedRole(key, own.name)) {
    if (!Object.keys(own.look ?? {}).length && !own.basedOn) return null;
    paragraphs[key] = { id: key, name: own.name, look: {} };
  } else delete paragraphs[key];
  const styles: ChalkLeeStyleTable | undefined = chalkLeeStyleTableIsEmpty({ ...current.styles, paragraphs }) ? undefined : { ...current.styles, paragraphs };
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/** 一类题的编号要改什么；`null` 取回默认的写法。 */
export type ChalkLeeCategoryNumberPatch = { [K in keyof ChalkLeeCategoryNumbering]?: ChalkLeeCategoryNumbering[K] | null };

/** 一类题现在怎么编号：样式表说的，没说到的照默认（例1、练习1，别的题类以名字作前缀）。 */
export function chalkLeeCategoryNumberIn(state: EditorState, category: number): ChalkLeeCategoryNumberLook | null {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  return chalkLeeCategoryNumbering(layout?.styles, category);
}

/**
 * 改一类题的编号写法，同样是一步可撤销的改动：前缀、写法、括号与两种颜色都写进样式表，全文档这一类的题一起变。
 */
export function chalkLeeCategoryNumberTransaction(state: EditorState, category: number, patch: ChalkLeeCategoryNumberPatch): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current) return null;
  // 普通题 apart from the rest has a 题间距 of its own, the paper's staying what they follow.
  const { spaceBeforePt, ...numbers } = patch;
  const apart = category === CHALKLEE_ORDINARY_CATEGORY && spaceBeforePt !== undefined && isChalkLeeOrdinaryApart(current.styles);
  const styles = chalkLeeCategoryNumberingWith(current.styles, category, apart ? { ...numbers, apart: spaceBeforePt === null ? {} : { spaceBeforePt } } : patch);
  if (JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return null;
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}
