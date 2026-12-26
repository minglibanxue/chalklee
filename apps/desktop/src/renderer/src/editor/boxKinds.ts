import type { ChalkLeeBoxStyle } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionFrameStyles } from "../../../shared/document/layouts";
import {
  CHALKLEE_COMMON_BODY_KINDS, CHALKLEE_COMMON_KNOWLEDGE_KINDS, chalkLeeBoxGroup, chalkLeeBoxKindWord, chalkLeeBoxStyleForKind, chalkLeeBoxStyleUntitledFor, chalkLeeBoxTitleWord, chalkLeeKindName, chalkLeeLabelKind, type ChalkLeeBoxGroup
} from "../../../shared/document/blockKinds";

/** A key such as box.points, which a style with no name of its own is kept under. */
const INTERNAL_NAME = /^[a-z][\w-]*(\.[\w-]+)+$/i;

/** What teachers call a style: its own name, the preset it came from, its title, 默认 for an unnamed default style, or 自定义 for one only a document's own key names. */
export function chalkLeeBoxStyleTitle(name: string, style: ChalkLeeBoxStyle, defaultName?: string) {
  return style.name ?? CHALKLEE_BOX_PRESETS.find(preset => chalkLeeBoxPresetStyleName(preset.id) === name)?.name ?? (style.frame?.label || (defaultName && name === defaultName ? "默认" : INTERNAL_NAME.test(name) ? "自定义" : name));
}

/**
 * A kind of framed block, as the tag beside it says and 排版 lays it out: what it was made — 知识要点, 方法, 学习目标 —
 * or, in an older document, what its title says without its number (方法1 and 方法2 are one kind). One that says neither
 * is of its look. Its title may be changed or cleared on the paper and it stays its kind.
 */
export type ChalkLeeBoxKind = {
  key: string;
  /** The style its blocks use, by name; null where the document has none of its own. */
  style: string | null;
  /** What it is called, empty for a block that neither says its kind nor prints a title. */
  word: string;
  /** What the tag and 排版 call it: its word, else its look, else 知识. */
  name: string;
  /** The name of its look: the style's, its preset's, or 默认. */
  look: string;
  /** Whether it is 知识, or one of the kinds with 正文 (学习目标). */
  group: ChalkLeeBoxGroup;
};

const PREFIX = "box:";

export { chalkLeeQuestionFrameStyles };

/** A copy of a look made for a document, a preset's or one changed for a kind: not one its template offers. */
const ownCopy = (name: string, style: ChalkLeeBoxStyle) => /^box\.(preset|mine)-/.test(name) || Boolean(style.basedOn);

export const chalkLeeIsBoxKind = (key: string | null | undefined) => Boolean(key?.startsWith(PREFIX));

const layoutOf = (doc: ProseMirrorNode) => doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;

/** The key of a kind: its word, or its style where it has none. */
export const chalkLeeBoxKindKey = (style: string | null, word: string) => `${PREFIX}${JSON.stringify(word ? [null, word] : [style, ""])}`;

/** The value of ＋ 新种类 for knowledge: the name written follows it. */
export const CHALKLEE_KNOWLEDGE_KIND_VALUE = "kind:knowledge:";
/** The word a menu's choice makes a block, written by the teacher or one listed; null for a choice that is no framed kind. */
export function chalkLeeBoxWordOfChoice(choice: string): string | null {
  if (choice.startsWith(CHALKLEE_KNOWLEDGE_KIND_VALUE)) return chalkLeeKindName(choice.slice(CHALKLEE_KNOWLEDGE_KIND_VALUE.length));
  return chalkLeeBoxKindOfKey(choice)?.word || null;
}

/** The word a kind's key names, or the style of one without. */
export function chalkLeeBoxKindOfKey(key: string): { style: string | null; word: string } | null {
  if (!chalkLeeIsBoxKind(key)) return null;
  try {
    const [style, word] = JSON.parse(key.slice(PREFIX.length)) as [unknown, unknown];
    return { style: typeof style === "string" ? style : null, word: typeof word === "string" ? word : "" };
  } catch {
    return null;
  }
}

/** The kind of a style and word, named. */
export function chalkLeeBoxKindOf(layout: ChalkLeeEditorLayout | null, styleRef: unknown, word: string): ChalkLeeBoxKind {
  const style = chalkLeeBoxStyleName(layout, styleRef);
  const shape = chalkLeeBoxStyle(layout, styleRef);
  const look = style && shape ? chalkLeeBoxStyleTitle(style, shape, layout?.boxStyleRef ?? undefined) : "默认";
  return { key: chalkLeeBoxKindKey(style, word), style, word, name: word || (look === "默认" || look === "自定义" ? "知识" : look), look, group: chalkLeeBoxGroup(word) };
}

/** Reads the kind of each framed block of a document. */
export function chalkLeeBoxKindReader(doc: ProseMirrorNode): (attrs: Record<string, unknown>) => ChalkLeeBoxKind {
  const layout = layoutOf(doc);
  return attrs => chalkLeeBoxKindOf(layout, attrs.styleRef, chalkLeeBoxKindWord({ kind: attrs.kind, label: chalkLeeBoxLabel(layout, attrs) }));
}

/** Whether a block is one of 知识: said to be when it was made, or in an older document framed and not one with 正文. */
export function chalkLeeIsKnowledgeBlock(doc: ProseMirrorNode, node: ProseMirrorNode): boolean {
  return node.type.name === "box" && chalkLeeBoxKindReader(doc)(node.attrs).group === "knowledge" && !holdsQuestion(node);
}
/** In an older document a frame may hold questions (例题, 随堂练习): it is theirs, not a kind of 知识. */
function holdsQuestion(box: ProseMirrorNode): boolean {
  let question = false;
  box.forEach(child => { if (child.type.name === "question" || child.type.name === "questionGroup") question = true; });
  return question;
}

/** The blocks of a kind, by id and position, in the order of the paper; `alone` for one with a look of its own. */
export function chalkLeeBoxKindMembers(doc: ProseMirrorNode, key: string): Array<{ id: string; position: number; alone: boolean }> {
  if (!chalkLeeIsBoxKind(key)) return [];
  const kindOf = chalkLeeBoxKindReader(doc);
  const members: Array<{ id: string; position: number; alone: boolean }> = [];
  doc.forEach((node, position) => {
    if (node.type.name === "box" && kindOf(node.attrs).key === key) members.push({ id: String(node.attrs.id), position, alone: node.attrs.ownStyle === true });
  });
  return members;
}

/**
 * The kinds of framed block the paper has, in the order they first appear, with how many each has and where the first
 * is; `questions` for one whose blocks all hold questions.
 */
export function chalkLeeBoxKinds(doc: ProseMirrorNode): Array<ChalkLeeBoxKind & { count: number; position: number; questions: boolean }> {
  const kindOf = chalkLeeBoxKindReader(doc);
  const kinds = new Map<string, ChalkLeeBoxKind & { count: number; position: number; questions: boolean; alone: boolean }>();
  doc.forEach((node, position) => {
    if (node.type.name !== "box") return;
    const kind = kindOf(node.attrs);
    const known = kinds.get(kind.key);
    const alone = node.attrs.ownStyle === true, questions = holdsQuestion(node);
    if (!known) kinds.set(kind.key, { ...kind, count: 1, position, questions, alone });
    else {
      known.count += 1;
      known.questions &&= questions;
      // The kind looks as those do that have no look of their own.
      if (known.alone && !alone) Object.assign(known, { style: kind.style, look: kind.look, position, alone });
    }
  });
  return [...kinds.values()].map(({ alone: _alone, ...kind }) => kind);
}

/** What 排版 picks for the block at a position: its kind, named, at the block. */
export function chalkLeeBoxPick(doc: ProseMirrorNode, position: number): { kind: string; label: string; at: number } | null {
  const node = doc.nodeAt(position);
  if (node?.type.name !== "box") return null;
  const kind = chalkLeeBoxKindReader(doc)(node.attrs);
  return { kind: kind.key, label: kind.name, at: position };
}

/**
 * The style a block made this kind takes: that of the kind's blocks the paper has, so they stay one; else the
 * template's for its name (定理 in 要点, 易错提醒 in 注意); else the default.
 */
export function chalkLeeStyleForBoxKind(doc: ProseMirrorNode, word: string): string | null {
  const layout = layoutOf(doc);
  const known = word ? chalkLeeBoxKinds(doc).find(kind => kind.word === word) : undefined;
  if (known) {
    const shared = chalkLeeBoxKindMembers(doc, known.key).some(member => !member.alone);
    if (shared) return known.style;
  }
  return chalkLeeBoxStyleForKind(layout?.boxStyles ?? {}, layout?.boxStyleRef ?? undefined, word) ?? chalkLeeBoxStyleName(layout, undefined);
}

/**
 * The template's framed styles as a document has them: not a class's frame, a preset's copy or one kind's own look. The
 * default is always one, though a class may be framed in it too.
 */
export function chalkLeeTemplateBoxStyles(layout: ChalkLeeEditorLayout | null, group?: ChalkLeeBoxGroup): Array<{ ref: string; name: string; isDefault: boolean }> {
  const aside = chalkLeeQuestionFrameStyles(layout);
  return Object.entries(layout?.boxStyles ?? {}).flatMap(([ref, style]) => {
    const isDefault = ref === layout?.boxStyleRef;
    const name = chalkLeeBoxTitleWord((style.frame?.label ?? "").trim());
    if (aside.has(ref) && !isDefault || ownCopy(ref, style) || !name && !isDefault || group && name && !isDefault && chalkLeeBoxGroup(name) !== group) return [];
    return [{ ref, name: isDefault ? "默认" : name, isDefault }];
  });
}

/**
 * A kind a block can be made. `common` says whether the menu lists it without 更多, `remembered` that it is there only
 * because the teacher added it once, in this document or another.
 */
export type ChalkLeeBoxKindChoice = ChalkLeeBoxKind & { common: boolean; remembered?: boolean };

/**
 * The kinds a framed block can be made, those with 正文 and 知识's: those every document has — 学习目标; 知识要点, 方法, 注意 —
 * or what the template calls the same (要点), the paper's, the template's under names of its own, and those the
 * teacher added before.
 */
export function chalkLeeBoxKindChoices(doc: ProseMirrorNode, remembered: readonly string[] = []): ChalkLeeBoxKindChoice[] {
  const layout = layoutOf(doc);
  // A block of no kind and no title, or a frame round questions, is not one another block can be made.
  const paper = chalkLeeBoxKinds(doc).filter(kind => kind.word && !kind.questions);
  const template = chalkLeeTemplateBoxStyles(layout).filter(style => !style.isDefault);
  const choice = (word: string, more: Partial<ChalkLeeBoxKindChoice> = {}): ChalkLeeBoxKindChoice => ({ ...chalkLeeBoxKindOf(layout, chalkLeeStyleForBoxKind(doc, word), word), common: true, ...more });
  const list: ChalkLeeBoxKindChoice[] = [];
  const has = (word: string) => list.some(kind => kind.word === word);
  for (const word of [...CHALKLEE_COMMON_BODY_KINDS, ...CHALKLEE_COMMON_KNOWLEDGE_KINDS]) {
    // What the paper calls it (方法总结), or the template, stands where the common one would.
    const own = paper.find(kind => kind.word === word)?.word ?? paper.find(kind => kind.word.startsWith(word))?.word
      ?? template.find(style => style.name === word)?.name ?? template.find(style => chalkLeeLabelKind(style.name) === chalkLeeLabelKind(word))?.name ?? word;
    if (!has(own)) list.push(choice(own));
  }
  for (const { count: _count, position: _position, questions: _questions, ...kind } of paper) if (!has(kind.word)) list.push({ ...kind, common: true });
  // 口诀, a style under a name of its own; a second one for what the list has already (归纳 beside 方法) waits under 更多.
  for (const { name } of template) if (!has(name)) list.push(choice(name, { common: !chalkLeeLabelKind(name) }));
  // 旁注, a style named for its kind that prints no title: nothing on the paper would say the template has it.
  for (const [ref, style] of Object.entries(layout?.boxStyles ?? {})) {
    const name = style.name?.trim() ?? "";
    if (ref !== layout?.boxStyleRef && !ownCopy(ref, style) && style.appliesTo?.includes(name) && chalkLeeBoxStyleUntitledFor(style, name) && !has(name)) list.push(choice(name));
  }
  for (const word of remembered) if (word && !has(word)) list.push(choice(word, { remembered: true }));
  return list;
}
