import type { ChalkLeeBoxStyle, ChalkLeeDocument } from "@chalklee/format";
import { CHALKLEE_OFFERED_CATEGORIES, chalkLeeCategoryName, chalkLeeStyleTableCategories, isChalkLeeNumberedCategory, type ChalkLeeStyleTable } from "@chalklee/format";

/**
 * The kinds of block a document has and the looks a template has for them. What a block is called — 知识要点, 记忆口诀,
 * 例题, 跟踪训练 — is the document's; what it looks like is the template's, whose styles each say which names they are
 * for. A name is looked up once, when a template is applied or a kind is added: one spelled as the style itself first,
 * then one holding a word of the style's, the longest before a shorter.
 */

const NUMBERED_TITLE = /^(.*?[^\d\s-])\s*\d{1,3}(?:\s*-\s*\d{1,3})?$/;
/** A title without the number written after it or the brackets around: 例3, 【例3】 and 变式1-2 are the titles 例 and 变式. */
export function chalkLeeBoxTitleWord(title: string): string {
  const bare = title.trim().replace(/^【(.*)】$/, "$1").trim();
  return (NUMBERED_TITLE.exec(bare)?.[1] ?? bare).trim();
}

export const CHALKLEE_KIND_NAME_LIMIT = 20;
/** A name a teacher may give a kind, tidied; null for one that cannot be. */
export function chalkLeeKindName(raw: unknown, limit = CHALKLEE_KIND_NAME_LIMIT): string | null {
  const name = typeof raw === "string" ? chalkLeeBoxTitleWord(raw.replace(/\s+/g, " ")) : "";
  return name && [...name].length <= limit ? name : null;
}

/** What a framed block is of a kind: the kind it was given, else what its title says; empty for one that says neither. */
export function chalkLeeBoxKindWord(attrs: { kind?: unknown; label?: unknown }, styleLabel = ""): string {
  const given = typeof attrs.kind === "string" ? attrs.kind.trim() : "";
  return given || chalkLeeBoxTitleWord(typeof attrs.label === "string" ? attrs.label : styleLabel);
}

/**
 * Words that say a block is about the lesson or the paper, not something it teaches: 学习目标, 考纲要求, 说明; and 分栏,
 * a run of the paper set in columns. Such a block is 正文 with a look of its own and is not knowledge, whatever frame it
 * is in.
 */
const BODY_KIND = /目标|课标|考纲|要求|重难点|重点难点|重点与难点|考情|学情|说明|导语|引文|导读|寄语|^分栏$/;
export type ChalkLeeBoxGroup = "body" | "knowledge";
export const chalkLeeBoxGroup = (word: string): ChalkLeeBoxGroup => BODY_KIND.test(word) ? "body" : "knowledge";

/** The framed blocks every document offers: 学习目标 with 正文, and the common kinds of knowledge. */
export const CHALKLEE_COMMON_BODY_KINDS: readonly string[] = ["学习目标"];
export const CHALKLEE_COMMON_KNOWLEDGE_KINDS: readonly string[] = ["知识要点", "方法", "注意"];
/** What a block of knowledge is when nothing says more. */
export const CHALKLEE_KNOWLEDGE_KIND = "知识要点";
/** The kinds of question every document offers beside those it has; 变式 counts on from the question before it. */
export const CHALKLEE_COMMON_QUESTION_KINDS: ReadonlyArray<{ name: string; numberStyle?: "sub" }> = [{ name: "变式", numberStyle: "sub" }];

const trimmed = (value: string | undefined) => (value ?? "").trim();

export const CHALKLEE_BOX_KEYWORD_LIMIT = 40;
export const CHALKLEE_BOX_KEYWORD_MAX_LENGTH = 20;

/** The words each common style is for until a teacher changes them, in the order that settles a tie. */
export const CHALKLEE_BOX_ROLE_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  note: ["注意", "易错", "易混", "警示", "提醒", "误区", "陷阱", "警告", "温馨", "提示"],
  goal: ["目标", "要求", "课标", "考纲", "重难点", "重点难点"],
  example: ["例"],
  practice: ["练", "训练", "检测", "巩固", "变式", "作业", "提升", "拓展"],
  method: ["方法", "技巧", "规律", "步骤", "总结", "小结", "归纳", "反思", "策略", "思路", "点拨", "解题"],
  knowledge: ["定义", "定理", "性质", "公式", "概念", "知识", "要点", "考点", "梳理", "回顾", "结论", "法则", "推论", "基础"]
};
const ROLE_ORDER: readonly string[] = Object.keys(CHALKLEE_BOX_ROLE_KEYWORDS);

/** What a title is for: 易错提醒 a note, 典例精讲 an example. A title that says none of these has no kind. */
export function chalkLeeLabelKind(label: string | undefined): string | null {
  const text = trimmed(label);
  return text ? ROLE_ORDER.find(role => CHALKLEE_BOX_ROLE_KEYWORDS[role].some(word => text.includes(word))) ?? null : null;
}

/** The words 例题's and 练习's looks are for: prefixes as papers print them, 例 练 变 巩, so short ones are found too. */
export const CHALKLEE_CLASS_ROLE_KEYWORDS: Readonly<Record<"example" | "practice", readonly string[]>> = {
  example: ["例"],
  practice: ["练", "变", "巩", "跟踪", "检测", "作业", "提升", "拓"]
};

/** The common words a style with this title is for before a teacher changes them. */
export function chalkLeeDefaultBoxKeywords(label: string | null | undefined, firstOfItsKind = true): string[] {
  const kind = firstOfItsKind ? chalkLeeLabelKind(label ?? undefined) : null;
  return kind ? [...CHALKLEE_BOX_ROLE_KEYWORDS[kind]] : [];
}

/** Cleans a list of words: trims whitespace, drops empty items, deduplicates, and caps length and count. */
export function normalizeChalkLeeBoxKeywords(keywords: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of keywords ?? []) {
    const word = raw.replace(/\s+/g, " ").trim();
    if (!word || [...word].length > CHALKLEE_BOX_KEYWORD_MAX_LENGTH || seen.has(word.toLocaleLowerCase())) continue;
    seen.add(word.toLocaleLowerCase());
    result.push(word);
    if (result.length >= CHALKLEE_BOX_KEYWORD_LIMIT) break;
  }
  return result;
}

/** One style a name may take: its own name, the words it is for, and whether a teacher wrote those. */
export type ChalkLeeKindRow<Ref> = { ref: Ref; name: string; words: readonly string[]; custom: boolean; rank: number };

/**
 * The row a name takes: the one named so; else the one with the longest word the name holds, words a teacher wrote
 * before the common ones, a row's own name counting as one of its words. Null when none is for it.
 */
export function chalkLeeRowForName<Ref>(rows: readonly ChalkLeeKindRow<Ref>[], raw: string): Ref | null {
  const name = trimmed(raw);
  if (!name) return null;
  const same = rows.find(row => row.name === name) ?? rows.find(row => row.custom && row.words.includes(name));
  if (same) return same.ref;
  const lower = name.toLocaleLowerCase();
  let best: { ref: Ref; custom: boolean; length: number; rank: number } | null = null;
  for (const row of rows) {
    for (const word of [...row.words, ...row.name ? [row.name] : []]) {
      if (!lower.includes(word.toLocaleLowerCase())) continue;
      const length = [...word].length;
      if (!best || (row.custom !== best.custom ? row.custom : length !== best.length ? length > best.length : row.rank < best.rank)) {
        best = { ref: row.ref, custom: row.custom, length, rank: row.rank };
      }
    }
  }
  return best?.ref ?? null;
}

type BoxStyles = Record<string, ChalkLeeBoxStyle>;

/** A common style's words go to the first style of its kind; a second one is for its own name until it is given words. */
const firstOfKind = (names: readonly (readonly [string, string])[], ref: string, kindOf: (name: string) => string | null) => {
  const kind = kindOf(names.find(([key]) => key === ref)?.[1] ?? "");
  return kind && names.find(([, name]) => kindOf(name) === kind)?.[0] === ref ? kind : null;
};

/** The words a named style of a document or template is for: those written for it, else the common ones for its title. */
export function chalkLeeBoxStyleWords(styles: BoxStyles, ref: string, defaultRef?: string): { words: string[]; custom: boolean } {
  const style = styles[ref];
  if (style?.appliesTo) return { words: normalizeChalkLeeBoxKeywords(style.appliesTo), custom: true };
  if (!style || ref === defaultRef) return { words: [], custom: false };
  const named = Object.entries(styles).filter(([key, other]) => key !== defaultRef && !other.basedOn).map(([key, other]) => [key, trimmed(other.frame?.label)] as const);
  const kind = firstOfKind(named, ref, chalkLeeLabelKind);
  return { words: kind ? [...CHALKLEE_BOX_ROLE_KEYWORDS[kind]] : [], custom: false };
}

/**
 * The styles of a document or template a kind's name may take, the blocks with 正文 (学习目标) apart from knowledge. The default
 * one is what every other name takes, so it is listed only when words were written for it; a look changed for one
 * kind alone is that kind's and no other's.
 */
export function chalkLeeBoxStyleRows(styles: BoxStyles, defaultRef: string | undefined, group?: ChalkLeeBoxGroup): ChalkLeeKindRow<string>[] {
  return Object.entries(styles).flatMap(([ref, style], index) => {
    const name = chalkLeeBoxTitleWord(trimmed(style.frame?.label));
    if (style.basedOn || ref === defaultRef && !style.appliesTo?.length || !name && !style.appliesTo?.length) return [];
    if (group && name && chalkLeeBoxGroup(name) !== group) return [];
    const { words, custom } = chalkLeeBoxStyleWords(styles, ref, defaultRef);
    const kind = chalkLeeLabelKind(name);
    return [{ ref, name: ref === defaultRef ? "" : name, words, custom, rank: kind ? ROLE_ORDER.indexOf(kind) : ROLE_ORDER.length + index }];
  });
}

/** The style a kind of framed block takes by its name, or null for the default one. */
export function chalkLeeBoxStyleForKind(styles: BoxStyles, defaultRef: string | undefined, name: string): string | null {
  return chalkLeeRowForName(chalkLeeBoxStyleRows(styles, defaultRef, chalkLeeBoxGroup(name)), name);
}

/**
 * Whether a style is a kind's own and prints no title by design, as a 旁注 set beside the text is only its card: it is
 * named for the kind, says no title, and can be seen without one.
 */
export function chalkLeeBoxStyleUntitledFor(style: ChalkLeeBoxStyle | undefined, kind: string): boolean {
  return Boolean(style && kind && style.name?.trim() === kind && !trimmed(style.frame?.label) && chalkLeeBoxStyleShows(style));
}

type JsonBox = { type?: string; attrs?: Record<string, unknown> };
/**
 * What a block made or put in a saved document as one of a kind is there: the kind, the look of the kind's blocks it
 * has or else its style for the name, and its title, the kind's own name where the look prints another; none in a style
 * of the kind's own that prints none, unless its blocks there print one. A title of its own, cleared included, is kept.
 */
export function chalkLeeKindAttrsIn(document: Pick<ChalkLeeDocument, "appearance" | "content">, kind: string, label?: unknown): { kind: string; styleRef?: string; label?: string } {
  const styles = document.appearance.boxStyles ?? {}, defaultRef = document.appearance.defaults?.boxStyleRef;
  const printed = (ref: unknown) => styles[typeof ref === "string" ? ref : defaultRef ?? ""]?.frame?.label ?? "";
  const same = (document.content.content as unknown as JsonBox[]).find(block => block.type === "box" && block.attrs?.ownStyle !== true
    && chalkLeeBoxKindWord({ kind: block.attrs?.kind, label: block.attrs?.label }, printed(block.attrs?.styleRef)) === kind);
  const ref = same ? same.attrs?.styleRef : chalkLeeBoxStyleForKind(styles, defaultRef, kind);
  const styleRef = typeof ref === "string" && styles[ref] && ref !== defaultRef ? ref : undefined;
  const own = typeof label === "string" && chalkLeeBoxTitleWord(label) !== kind ? label : null;
  const untitled = chalkLeeBoxStyleUntitledFor(styles[styleRef ?? defaultRef ?? ""], kind)
    && !(same && trimmed(typeof same.attrs?.label === "string" ? same.attrs.label : ""));
  const title = own ?? (untitled || chalkLeeBoxTitleWord(printed(styleRef)) === kind ? null : kind);
  return { kind, ...(styleRef ? { styleRef } : {}), ...(title === null ? {} : { label: title }) };
}

/** The words a template's class of question is for: those written for it, else 例题's or 练习's where its name is like one. */
export function chalkLeeClassWords(table: ChalkLeeStyleTable | undefined, category: number): { words: string[]; custom: boolean } {
  const own = table?.categories?.[String(category)]?.appliesTo;
  if (own) return { words: normalizeChalkLeeBoxKeywords(own), custom: true };
  const kindOf = (name: string) => CHALKLEE_CLASS_ROLE_KEYWORDS.example.some(word => name.includes(word)) ? "example"
    : CHALKLEE_CLASS_ROLE_KEYWORDS.practice.some(word => name.includes(word)) ? "practice" : null;
  const named = chalkLeeClassStyles(table).map(kind => [String(kind), chalkLeeCategoryName(table, kind)] as const);
  const kind = firstOfKind(named, String(category), kindOf);
  return { words: kind ? [...CHALKLEE_CLASS_ROLE_KEYWORDS[kind as "example"]] : [], custom: false };
}

/** The classes a template has looks for beside 一类, the ordinary question's: 二类, 三类 and those added after them. */
export const chalkLeeClassStyles = (table: ChalkLeeStyleTable | undefined): number[] =>
  chalkLeeStyleTableCategories(table).filter(isChalkLeeNumberedCategory);

/** The class of `table` a kind of question takes its look from by its name, or null for 一类's. */
export function chalkLeeClassStyleForKind(table: ChalkLeeStyleTable | undefined, name: string): number | null {
  return chalkLeeRowForName(chalkLeeClassStyles(table).map((category, index) => {
    const { words, custom } = chalkLeeClassWords(table, category);
    return { ref: category, name: chalkLeeCategoryName(table, category), words, custom, rank: index };
  }), name);
}

/** The classes a document has: the three every one has, those its sheet lists and those its questions are. */
export const chalkLeeKindsOfQuestion = (table: ChalkLeeStyleTable | undefined, used: Iterable<number> = []): number[] =>
  [...new Set([...CHALKLEE_OFFERED_CATEGORIES, ...chalkLeeStyleTableCategories(table), ...used])].sort((a, b) => a - b);

const DRAWN_DESIGNS = new Set(["ribbon", "fold", "dashed", "rail", "double", "band"]);
/** Whether a block's look can be seen without its title: a line, a fill, or a drawing of its own. */
export function chalkLeeBoxStyleShows(style: ChalkLeeBoxStyle | undefined): boolean {
  if (!style) return false;
  return Boolean(style.backgroundColor || style.border && style.border.style !== "none" && style.border.widthPt > 0
    || style.css?.trim() || DRAWN_DESIGNS.has(style.frame?.design ?? ""));
}
