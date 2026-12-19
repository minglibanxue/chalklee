import type { ChalkLeeBoxStyle } from "@chalklee/format";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { chalkLeeBoxTitleWord } from "./boxNumbering";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeQuestionFrameStyles } from "../../../shared/document/layouts";

/** What teachers call a style: its own name, the preset it came from, its title, or 默认 for an unnamed default style. */
export function chalkLeeBoxStyleTitle(name: string, style: ChalkLeeBoxStyle, defaultName?: string) {
  return style.name ?? CHALKLEE_BOX_PRESETS.find(preset => chalkLeeBoxPresetStyleName(preset.id) === name)?.name ?? (style.frame?.label || (defaultName && name === defaultName ? "默认" : name));
}

/**
 * A framed block's type, as the tag beside it says and 排版 lays it out: its style and its title, 注意 or 方法 — the
 * title without its number, so 方法1 and 方法2 are one type. A title of its own makes a type of its own: 易错提醒 in the
 * look of 注意 is set apart from 注意. A box without a title is called by its look. Its key is `box:` and both.
 */
export type ChalkLeeBoxKind = {
  key: string;
  /** The style its boxes use, by name; null where the document has none of its own. */
  style: string | null;
  /** The title without its number or brackets, empty for boxes without one. */
  word: string;
  /** What the tag and 排版 call it: its title, else its look, else 框. */
  name: string;
  /** The name of its look: the style's, its preset's, or 默认. */
  look: string;
};

const PREFIX = "box:";

export { chalkLeeQuestionFrameStyles };

/** A copy of a preset made for a document: a look a box was given, not a type its template offers. */
const chalkLeeBoxPresetCopy = (name: string) => name.startsWith("box.preset-");

export const chalkLeeIsBoxKind = (key: string | null | undefined) => Boolean(key?.startsWith(PREFIX));

const layoutOf = (doc: ProseMirrorNode) => doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;

/** The key of the type of a style and title. */
export const chalkLeeBoxKindKey = (style: string | null, word: string) => `${PREFIX}${JSON.stringify([style, word])}`;

/** The style and title a type's key names. */
export function chalkLeeBoxKindOfKey(key: string): { style: string | null; word: string } | null {
  if (!chalkLeeIsBoxKind(key)) return null;
  try {
    const [style, word] = JSON.parse(key.slice(PREFIX.length)) as [unknown, unknown];
    return { style: typeof style === "string" ? style : null, word: typeof word === "string" ? word : "" };
  } catch {
    return null;
  }
}

/** The type of a style and title, named. */
export function chalkLeeBoxKindOf(layout: ChalkLeeEditorLayout | null, styleRef: unknown, word: string): ChalkLeeBoxKind {
  const style = chalkLeeBoxStyleName(layout, styleRef);
  const shape = chalkLeeBoxStyle(layout, styleRef);
  const look = style && shape ? chalkLeeBoxStyleTitle(style, shape, layout?.boxStyleRef ?? undefined) : "默认";
  return { key: chalkLeeBoxKindKey(style, word), style, word, name: word || (look === "默认" ? "栏目" : look), look };
}

/** Reads the type of each box of a document. */
export function chalkLeeBoxKindReader(doc: ProseMirrorNode): (attrs: Record<string, unknown>) => ChalkLeeBoxKind {
  const layout = layoutOf(doc);
  return attrs => chalkLeeBoxKindOf(layout, attrs.styleRef, chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, attrs).trim()));
}

/** The boxes of a kind, by id and position, in the order of the paper. */
export function chalkLeeBoxKindMembers(doc: ProseMirrorNode, key: string): Array<{ id: string; position: number }> {
  if (!chalkLeeIsBoxKind(key)) return [];
  const kindOf = chalkLeeBoxKindReader(doc);
  const members: Array<{ id: string; position: number }> = [];
  doc.forEach((node, position) => {
    if (node.type.name === "box" && kindOf(node.attrs).key === key) members.push({ id: String(node.attrs.id), position });
  });
  return members;
}

/** The kinds of box the paper has, in the order they first appear, with how many boxes each has and where the first is. */
export function chalkLeeBoxKinds(doc: ProseMirrorNode): Array<ChalkLeeBoxKind & { count: number; position: number }> {
  const kindOf = chalkLeeBoxKindReader(doc);
  const kinds = new Map<string, ChalkLeeBoxKind & { count: number; position: number }>();
  doc.forEach((node, position) => {
    if (node.type.name !== "box") return;
    const kind = kindOf(node.attrs);
    const known = kinds.get(kind.key);
    if (known) known.count += 1;
    else kinds.set(kind.key, { ...kind, count: 1, position });
  });
  return [...kinds.values()];
}

/** What 排版 picks for the box at a position: its kind, named, at the box. */
export function chalkLeeBoxPick(doc: ProseMirrorNode, position: number): { kind: string; label: string; at: number } | null {
  const node = doc.nodeAt(position);
  if (node?.type.name !== "box") return null;
  const kind = chalkLeeBoxKindReader(doc)(node.attrs);
  return { kind: kind.key, label: kind.name, at: position };
}

/** The framed types every document offers, where it has none like them: what 讲义 frame most. */
const COMMON_TYPES = ["学习目标", "注意", "方法"];

/**
 * The framed types a block can be made: those on the paper, then those its template has, then 学习目标, 注意 and 方法
 * where it has none like them, in the template's default look. `common` says which the tag lists without 更多: the
 * ones on the paper and those three.
 */
export function chalkLeeBoxKindChoices(doc: ProseMirrorNode): Array<ChalkLeeBoxKind & { common: boolean }> {
  const layout = layoutOf(doc);
  const kinds = new Map<string, ChalkLeeBoxKind & { common: boolean }>();
  for (const kind of chalkLeeBoxKinds(doc)) kinds.set(kind.key, { ...kind, common: true });
  // A class's frame is that class's look, not a type of its own.
  const styles = layout?.boxStyles ?? {};
  const aside = chalkLeeQuestionFrameStyles(layout);
  for (const [name, style] of Object.entries(styles)) {
    const label = (style.frame?.label ?? "").trim();
    if (aside.has(name) || chalkLeeBoxPresetCopy(name)) continue;
    const kind = chalkLeeBoxKindOf(layout, name, chalkLeeBoxTitleWord(label));
    // One the menu already has under a like name (方法 for 方法总结) is not offered twice.
    const like = [...kinds.values()].some(other => other.key === kind.key || other.name.startsWith(kind.name) || kind.name.startsWith(other.name));
    if (!like) kinds.set(kind.key, { ...kind, common: false });
  }
  const list = [...kinds.values()];
  const common = COMMON_TYPES.map(word => {
    const like = list.find(kind => kind.name.startsWith(word));
    if (like) { like.common = true; return like; }
    return { ...chalkLeeBoxKindOf(layout, layout?.boxStyleRef ?? null, word), common: true };
  });
  return [...common, ...list.filter(kind => !common.includes(kind))];
}
