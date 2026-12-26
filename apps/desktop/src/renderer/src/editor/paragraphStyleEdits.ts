import type { EditorState } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeParagraphLook, chalkLeeStyleKeyFor, chalkLeeStyleTableIsEmpty, chalkLeeStyleTableWithStrong, isChalkLeeOrdinaryApart, type ChalkLeeCategoryNumberLook, type ChalkLeeStrongLook, type ChalkLeeCategoryNumbering, type ChalkLeeParagraphLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { CHALKLEE_ROLE_NAMES } from "../../../shared/document/specialParagraphs";
import { chalkLeeIsRenamedRole, chalkLeeStyleKeyLabel, chalkLeeStyleTableWith, chalkLeeStyleTableWithOrdinary, type ChalkLeeStylePatch } from "../../../shared/document/styleEdits";

export { chalkLeeStyleKeyLabel, chalkLeeStyleTableWith, type ChalkLeeStylePatch };

/** The uses a paragraph can be marked with, by the names a teacher knows them by; another use keeps the name it was given. */
export { CHALKLEE_ROLE_NAMES };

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
    firstLineIndentPt: [-144, 144], indentLeftPt: [0, 144], indentRightPt: [0, 144], borderRadiusPt: [0, 144],
    firstLineIndentChars: [-20, 20], indentLeftChars: [0, 20], indentRightChars: [0, 20]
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
    indentLeftPt: "左缩进", indentRightPt: "右缩进", firstLineIndentChars: "首行缩进", indentLeftChars: "左缩进", indentRightChars: "右缩进", background: "底色", border: "边框", borderSides: "边框位置", borderRadiusPt: "圆角",
    paddingPt: "内边距", fitWords: "底色宽度", pageBreakBefore: "段前分页", keepWithNext: "与下段同页", css: "自定义 CSS"
  } as Record<keyof ChalkLeeParagraphLook, string>)[field];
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
  const styles = chalkLeeStyleTableWithOrdinary(current.styles, "", patch);
  if (JSON.stringify(styles ?? null) === JSON.stringify(current.styles ?? null)) return null;
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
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
  if (Object.keys(own?.look ?? {}).length || own?.basedOn || chalkLeeIsRenamedRole(key, next)) paragraphs[key] = { ...(own ?? { id: key, look: {} }), id: key, name: next };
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
  if (chalkLeeIsRenamedRole(key, own.name)) {
    if (!Object.keys(own.look ?? {}).length && !own.basedOn) return null;
    paragraphs[key] = { id: key, name: own.name, look: {} };
  } else delete paragraphs[key];
  const styles: ChalkLeeStyleTable | undefined = chalkLeeStyleTableIsEmpty({ ...current.styles, paragraphs }) ? undefined : { ...current.styles, paragraphs };
  const { styles: _styles, ...rest } = current;
  return state.tr.setDocAttribute("runtimeLayout", styles ? { ...rest, styles } : rest);
}

/** The document's layout with settings written, `undefined` taking one off, as one undoable step; null where nothing changes. */
export function chalkLeeLayoutTransaction(state: EditorState, patch: Partial<ChalkLeeEditorLayout>): Transaction | null {
  const current = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!current) return null;
  const next = Object.fromEntries(Object.entries({ ...current, ...patch }).filter(([, value]) => value !== undefined)) as unknown as ChalkLeeEditorLayout;
  return JSON.stringify(next) === JSON.stringify(current) ? null : state.tr.setDocAttribute("runtimeLayout", next);
}

/** 加粗的字 drawn as `patch` says of them, null taking a setting off; null for the patch, only bold again. */
export function chalkLeeStrongTransaction(state: EditorState, patch: { [K in keyof ChalkLeeStrongLook]?: ChalkLeeStrongLook[K] | null } | null): Transaction | null {
  const styles = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  return chalkLeeLayoutTransaction(state, { styles: chalkLeeStyleTableWithStrong(styles, patch && { ...styles?.strong, ...patch }) });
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
