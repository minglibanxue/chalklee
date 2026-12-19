import type { EditorState } from "@tiptap/pm/state";
import { CHALKLEE_KNOWLEDGE_WORD } from "./knowledgeBoxes";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { CHALKLEE_ROLE_VALUE, chalkLeeActiveBlockStyle, chalkLeeCanSetBlockStyle } from "./numberedBlocks";
import { chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import type { ChalkLeeBoxKind } from "./boxKinds";
import { chalkLeeKindLookWords } from "./kindLook";
import { CHALKLEE_ORDINARY_CATEGORY, isChalkLeeNumberedCategory } from "@chalklee/format";
import { chalkLeeCanSetCategory, chalkLeeCategoryChoice, chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn, chalkLeeDocumentCategories } from "./questionCategories";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";

/**
 * 段落类型, as the tag beside a block on the paper tells it and changes it: 正文, a 标题, a question of one of the
 * document's classes (一类题, 二类题 …), a paragraph written for something (副标题, 导语), a framed type (学习目标,
 * 注意, 方法 and those the template or the teacher made) and the lists. One list of choices for the paragraph the
 * caret is in, a question and a framed block, so what a block is is said and changed in one place, where the teacher
 * is looking. Words selected are made 知识 by an action at the top; in a piece of knowledge its plain words are 知识,
 * as a framed type's are that type and a question's its class, its 标题 still 标题. What is seldom wanted waits
 * under 更多.
 */
export const CHALKLEE_TYPE_JOIN = "join";
export const CHALKLEE_TYPE_KNOWLEDGE = "knowledge";
/** 不是知识: the piece of knowledge the paragraph is in goes back to plain paragraphs, its words where they are. */
export const CHALKLEE_TYPE_UNKNOWLEDGE = "not-knowledge";
/** 更多: the menu shows every type, not only those the document uses and the common ones. */
export const CHALKLEE_TYPE_MORE = "more";
/** 所有标题 2 都改成这样: the paragraph's hand formatting becomes its kind's look; and back to the kind's look. */
export const CHALKLEE_TYPE_LOOK_SPREAD = "look-everywhere";
export const CHALKLEE_TYPE_LOOK_RESTORE = "look-restore";
/** What can be done to the paragraph the caret is in, one section at the top of its menu, before the types it can be. */
const ACTIONS = "    ";

/** 调整样式: 排版, with the block's kind picked, its look beside the paper. */
export const CHALKLEE_TYPE_TYPESET = "typeset";

/** The last choice while writing: this kind's look, in 排版. `shortcut` is how its key is written. */
export type ChalkLeeTypesetOffer = { shortcut?: string };
const typesetOption = (offer: ChalkLeeTypesetOffer | null | undefined): AppSelectOption[] => offer ? [{
  value: CHALKLEE_TYPE_TYPESET, label: "调整样式", meta: offer.shortcut, group: ACTIONS, action: true, title: "进入排版，改全文这一类的样子"
}] : [];

/** The framed types a block can be made, with whether the menu lists each without 更多. */
export type ChalkLeeFrameChoices = Array<ChalkLeeBoxKind & { common: boolean }>;

/** What a selection can be made into besides a paragraph type: 设为题目 or 并入 a question, 设为知识, a framed type. */
export type ChalkLeeTypeOffers = {
  /** The selected words read as questions (make), or as more of the question before them (join, with its name). */
  question?: { kind: "make" | "join"; name: string | null } | null;
  knowledge?: boolean;
  /** The paragraph is in a piece of knowledge while writing: its plain words are 知识, and it can stop being knowledge. */
  inKnowledge?: boolean;
  /** The framed types the paragraph, or the paragraphs selected, can be made; none for words in a question. */
  frames?: ChalkLeeFrameChoices | null;
  /** The 栏目 the menu is for, listed though it is 知识. */
  frameKept?: string;
  /** A paragraph the teacher formatted by hand: its kind's name, and whether others of the kind can take its look. */
  look?: ChalkLeeKindLookChoice | null;
  /** 更多 was chosen: every type is listed. */
  more?: boolean;
  /** While writing: 调整样式 at the end. */
  typeset?: ChalkLeeTypesetOffer | null;
  /** How the menu writes a shortcut, as ⌥⌘2. */
  shortcut?(level: number): string;
};

/** The uses a paragraph can be written for, 副标题 first, as the menu lists them. */
const ROLES = ["subtitle", "byline", "lead", "key", "quote", "note"];
/** Those listed without 更多. */
const COMMON_ROLES = new Set(["subtitle"]);

/** The heading levels and uses the paper has, so the menu lists those and the next level down. */
function usedOnPaper(doc: EditorState["doc"]) {
  const levels = new Set<number>(), roles = new Set<string>();
  doc.descendants(node => {
    if (node.type.name === "heading") levels.add(Number(node.attrs.level) || 1);
    if (node.type.name === "paragraph" && typeof node.attrs.role === "string" && node.attrs.role) roles.add(node.attrs.role);
    return !["question", "questionGroup"].includes(node.type.name);
  });
  return { levels, roles };
}

/** The 栏目 as menu choices: 知识 first, which also makes the words knowledge, then 方法, 注意 and the paper's own. */
function frameOptions(frames: ChalkLeeFrameChoices, more: boolean, group: string, knowledge: boolean, kept?: string): AppSelectOption[] {
  return [
    ...knowledge ? [{ value: CHALKLEE_TYPE_KNOWLEDGE, label: CHALKLEE_KNOWLEDGE_WORD, group, title: "放进知识栏目，可在题库中搜到" }] : [],
    // Where 知识 above makes the words knowledge, the paper's own 知识 栏目 is that choice; the one in hand stays listed.
    ...frames.filter(kind => (more || kind.common) && (!knowledge || kind.word !== CHALKLEE_KNOWLEDGE_WORD || kind.key === kept))
      .sort((a, b) => Number(b.word === CHALKLEE_KNOWLEDGE_WORD) - Number(a.word === CHALKLEE_KNOWLEDGE_WORD))
      .map(kind => ({ value: kind.key, label: kind.name, group }))
  ];
}

/** 更多, after the rest, where something is left to show. */
const moreOption = (shown: boolean, hidden: boolean): AppSelectOption[] =>
  !shown && hidden ? [{ value: CHALKLEE_TYPE_MORE, label: "更多", group: "     ", toggle: true, title: "列出所有段落类型" }] : [];

/** What the paragraph the caret is in is: `paragraph`, `heading-2`, `ordered`, `bullet`. */
export function chalkLeeParagraphTypeValue(state: EditorState): string {
  return chalkLeeActiveBlockStyle(state);
}

/** The choices for the paragraph the caret is in, or for the paragraphs selected. */
export function chalkLeeParagraphTypeOptions(state: EditorState, offers: ChalkLeeTypeOffers = {}): AppSelectOption[] {
  const key = offers.shortcut ?? (() => undefined);
  const question = offers.question ?? null;
  const categories = chalkLeeDocumentCategories(state.doc);
  const current = chalkLeeParagraphTypeValue(state);
  const more = Boolean(offers.more);
  const used = usedOnPaper(state.doc);
  const deepest = Math.max(0, ...used.levels);
  // 大标题 and 标题 1, the levels the paper has, the next one down, and the one the paragraph is.
  const level = (value: number) => more || value <= 2 || used.levels.has(value) || value === Math.max(deepest, 1) + 1 || current === `heading-${value}`;
  const role = (name: string) => more || COMMON_ROLES.has(name) || used.roles.has(name) || current === `${CHALKLEE_ROLE_VALUE}${name}`;
  const frames = offers.frames ?? [];
  // Lists have their buttons on the toolbar: the menu has them under 更多, and the one the paragraph is.
  const list = (value: string) => more || current === value;
  const roleOptions = (names: readonly string[], group: string): AppSelectOption[] => names.filter(role).map(name => ({
    value: `${CHALKLEE_ROLE_VALUE}${name}`, label: chalkLeeStyleKeyLabel(`role.${name}`, (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles), group }));
  const hidden = [1, 2, 3, 4, 5, 6].some(value => !level(value)) || ROLES.some(name => !role(name)) || frames.some(kind => !kind.common)
    || ["ordered", "bullet"].some(value => !list(value));
  return [
    // First what can be done to the paragraph here, nearest the tag: where a menu opened on a paragraph formatted by
    // hand is likeliest to be for, and 排版.
    ...lookOptions(offers.look),
    // The piece of knowledge the caret is in undone: its 知识 栏目 go, its words stay.
    ...offers.inKnowledge ? [{ value: CHALKLEE_TYPE_UNKNOWLEDGE, label: "不是知识", group: ACTIONS, action: true, title: "只去掉知识标记，内容留在原处" }] : [],
    ...typesetOption(offers.typeset),
    { value: "paragraph", label: offers.inKnowledge ? "知识" : "正文", meta: key(0), group: "" },
    // 大标题 and 副标题 under it, then the sections: 标题 1 is ⌥⌘1.
    ...[1, 2, 3, 4, 5, 6].filter(level).flatMap(value => [{
      value: `heading-${value}`, label: chalkLeeHeadingLevelName(value), meta: value > 1 ? key(value - 1) : undefined, group: "",
      disabled: !chalkLeeCanSetBlockStyle(state, `heading-${value}`)
    }, ...value === 1 ? roleOptions(["subtitle"], "") : []]),
    // A selection is read as questions the way a pasted paper is; one line becomes one question, of 一类 or a class
    // numbered apart.
    ...categories.map(category => category === CHALKLEE_ORDINARY_CATEGORY ? {
      value: "question", label: chalkLeeCategoryNameIn(state.doc, category), meta: chalkLeeCategoryFirstNumber(state.doc, category), group: " ",
      disabled: !(question?.kind === "make" || chalkLeeCanSetBlockStyle(state, "question"))
    } : {
      value: chalkLeeCategoryChoice(category), label: chalkLeeCategoryNameIn(state.doc, category), meta: chalkLeeCategoryFirstNumber(state.doc, category), group: " ",
      disabled: !chalkLeeCanSetCategory(state)
    }),
    ...question?.kind === "join" && question.name ? [{
      value: CHALKLEE_TYPE_JOIN, label: `并入${question.name}`, group: " ", action: true,
      title: `把选中的选项、答案和解析放回${question.name}`
    }] : [],
    // What a paragraph is written for: 注释, 引用; then the 栏目: 知识, 学习目标, 注意, 方法.
    ...roleOptions(ROLES.filter(name => name !== "subtitle"), "  "),
    ...frameOptions(frames, more, "      ", Boolean(offers.knowledge), offers.frameKept),
    ...[{ value: "ordered", label: "有序列表", group: "   " }, { value: "bullet", label: "无序列表", group: "   " }].filter(option => list(option.value)),
    ...moreOption(more, hidden)
  ];
}

export type ChalkLeeKindLookChoice = { label: string; spread: boolean };

/** A section of the menu for a paragraph formatted by hand: give its look to its kind, or take its kind's back. */
function lookOptions(look: ChalkLeeKindLookChoice | null | undefined): AppSelectOption[] {
  if (!look) return [];
  const words = chalkLeeKindLookWords(look.label);
  return [
    ...look.spread ? [{ value: CHALKLEE_TYPE_LOOK_SPREAD, label: words.spread, meta: "F3", group: ACTIONS, action: true, title: "全文同类一起改，之后新加的也一样" }] : [],
    { value: CHALKLEE_TYPE_LOOK_RESTORE, label: words.restore, group: ACTIONS, action: true, title: "去掉这一段单独改的格式" }
  ];
}

/** What a question is: `question` for 一类, or the class numbered apart it is. */
export function chalkLeeQuestionTypeValue(category: unknown): string {
  return isChalkLeeNumberedCategory(category) ? chalkLeeCategoryChoice(category) : "question";
}

/**
 * The choices for a whole question: each class of the document, and 正文 when the question can go back to the words
 * it was read from. `group` names the section when the tag says something else, as 题干 does in 排版.
 */
export function chalkLeeQuestionTypeOptions(state: EditorState, { unmarkable, group = " ", look = null, typeset = null }: {
  unmarkable: boolean; group?: string; look?: ChalkLeeKindLookChoice | null; typeset?: ChalkLeeTypesetOffer | null;
}): AppSelectOption[] {
  return [
    // The paragraph of the question the caret is in, formatted by hand: its part (题干, 答案…) can take its look.
    ...lookOptions(look),
    ...typesetOption(typeset),
    ...chalkLeeDocumentCategories(state.doc).map(category => ({
      value: chalkLeeQuestionTypeValue(category), label: chalkLeeCategoryNameIn(state.doc, category), meta: chalkLeeCategoryFirstNumber(state.doc, category), group
    })),
    // A section of its own after the question's, whatever that is called.
    { value: "paragraph", label: "正文", group: "\t", disabled: !unmarkable, title: "不再算作题目，题号和内容留在原处" }
  ];
}

