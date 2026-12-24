import type { EditorState } from "@tiptap/pm/state";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { CHALKLEE_ROLE_VALUE, chalkLeeActiveBlockStyle, chalkLeeCanSetBlockStyle } from "./numberedBlocks";
import { chalkLeeStyleKeyLabel } from "./paragraphStyleEdits";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import type { ChalkLeeAnswerOffer, ChalkLeeSolutionPart } from "./answerPlacing";
import { CHALKLEE_KNOWLEDGE_KIND_VALUE, type ChalkLeeBoxKindChoice } from "./boxKinds";
import { CHALKLEE_COMMON_QUESTION_KINDS, CHALKLEE_KIND_NAME_LIMIT } from "../../../shared/document/blockKinds";
import { chalkLeeKindLookWords } from "./kindLook";
import { CHALKLEE_ORDINARY_CATEGORY, isChalkLeeNumberedCategory } from "@chalklee/format";
import { CHALKLEE_QUESTION_KIND_VALUE, chalkLeeCanSetCategory, chalkLeeCategoryChoice, chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn, chalkLeeDocumentCategories, chalkLeeKeyedQuestionKinds } from "./questionCategories";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";

/**
 * 段落类型, as the tag beside a block on the paper tells it and changes it, in four groups: 标题 (大标题, 标题 1…), 正文
 * (正文 itself, 学习目标, 说明), 题目 (普通题, 例题, 练习 and the document's other kinds) and 知识 (知识要点, 方法, 注意 and
 * its other kinds). One list of choices for the paragraph the caret is in, a question and a framed block, so what a
 * block is is said and changed in one place, where the teacher is looking. ＋ 新种类 at the end of 题目 and 知识 adds a
 * kind by its name. What is seldom wanted waits under 更多.
 */
export const CHALKLEE_TYPE_JOIN = "join";
/** The selected words as a question's answer or analysis, or each as its label says; after `:to:`, of the question numbered so. */
const ANSWER = "answer-of:";
const ANSWER_PARTS = { answer: "questionAnswer", analysis: "questionAnalysis", labelled: null } as const;
/** What such a choice asks: the part, or null for what the words say, and the number typed; null for any other choice. */
export function chalkLeeAnswerChoice(choice: string): { part: ChalkLeeSolutionPart | null; typed?: string } | null {
  const [, name, , typed] = /^answer-of:(answer|analysis|labelled)(:to:(.*))?$/su.exec(choice) ?? [];
  return name ? { part: ANSWER_PARTS[name as keyof typeof ANSWER_PARTS], ...(typed === undefined ? {} : { typed }) } : null;
}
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
  value: CHALKLEE_TYPE_TYPESET, label: "调整样式", meta: offer.shortcut, group: ACTIONS, action: true, title: "进入排版模式，改全文这一类的样子"
}] : [];

/** The groups of the menu, named as they are in 排版 and in a template. */
const HEADINGS = "标题", BODY = "正文和其他", QUESTIONS = "题目", ANSWERS = "答案和解析", KNOWLEDGE = "知识";
/** How a kind only remembered, which no block of the document is, is taken off the menu. */
const FORGET = "不再列出";

/** What a selection can be made into besides a paragraph type: 设为题目 or 并入 a question, a framed kind. */
export type ChalkLeeTypeOffers = {
  /** The selected words read as questions (make), or as more of the question before them (join, with its name). */
  question?: { kind: "make" | "join"; name: string | null } | null;
  /** The question whose answer or analysis the selected words can be made. */
  answer?: ChalkLeeAnswerOffer | null;
  /** The framed kinds the paragraph, or the paragraphs selected, can be made; none for words in a question. */
  frames?: ChalkLeeBoxKindChoice[] | null;
  /** The kinds of question the teacher added before, in this document or another. */
  questionKinds?: readonly string[];
  /** A paragraph the teacher formatted by hand: its kind's name, and whether others of the kind can take its look. */
  look?: ChalkLeeKindLookChoice | null;
  /** 更多 was chosen: every type is listed. */
  more?: boolean;
  /** While writing: 调整样式 at the end. */
  typeset?: ChalkLeeTypesetOffer | null;
  /** How the menu writes a shortcut, as ⌥⌘2. */
  shortcut?(level: number): string;
  /** How it writes the key of a kind of question by its place, as ⌥1. */
  kindShortcut?(digit: number): string;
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

/** The framed kinds of a group as menu choices. */
const frameOptions = (frames: readonly ChalkLeeBoxKindChoice[], more: boolean, of: ChalkLeeBoxKindChoice["group"], group: string): AppSelectOption[] =>
  frames.filter(kind => kind.group === of && (more || kind.common)).map(kind => ({ value: kind.key, label: kind.name, group, ...kind.remembered ? { removeLabel: FORGET } : {} }));

/** ＋ 新种类: the kind's name written in the menu itself. */
const newKind = (value: string, group: string, placeholder: string, maxLength: number): AppSelectOption => ({ value, label: "新种类", group, action: true, input: { placeholder, maxLength } });

/**
 * The document's kinds of question, those every document offers and those the teacher added; then ＋ 新种类. Beside
 * each is how it numbers its first question, or, where `shortcut` writes them, its key, as beside the headings.
 */
function questionOptions(state: EditorState, remembered: readonly string[], valueOf: (category: number) => string, enabled: (category: number) => boolean, shortcut?: (digit: number) => string): AppSelectOption[] {
  const keyed = shortcut ? chalkLeeKeyedQuestionKinds(state.doc) : [];
  const noted = (choice: string, number: string) => {
    const place = keyed.indexOf(choice);
    return shortcut ? { title: `题号如“${number}”`, ...(place >= 0 ? { meta: shortcut(place) } : {}) } : { meta: number };
  };
  const listed = chalkLeeDocumentCategories(state.doc).map(category => ({
    value: valueOf(category), label: chalkLeeCategoryNameIn(state.doc, category), group: QUESTIONS, disabled: !enabled(category),
    ...noted(chalkLeeQuestionTypeValue(category), chalkLeeCategoryFirstNumber(state.doc, category))
  }));
  const names = new Set(listed.map(option => option.label));
  const common = CHALKLEE_COMMON_QUESTION_KINDS.filter(kind => !names.has(kind.name));
  const disabled = !enabled(CHALKLEE_ORDINARY_CATEGORY + 1);
  return [...listed,
    ...common.map(kind => ({ value: `${CHALKLEE_QUESTION_KIND_VALUE}${kind.name}`, label: kind.name, group: QUESTIONS, disabled,
      ...noted(`${CHALKLEE_QUESTION_KIND_VALUE}${kind.name}`, `${kind.name}${kind.numberStyle === "sub" ? "1-1" : "1"}`) })),
    ...remembered.filter(name => !names.has(name) && !common.some(kind => kind.name === name))
      .map(name => ({ value: `${CHALKLEE_QUESTION_KIND_VALUE}${name}`, label: name, group: QUESTIONS, disabled, removeLabel: FORGET, ...noted("", `${name}1`) })),
    ...disabled ? [] : [newKind(CHALKLEE_QUESTION_KIND_VALUE, QUESTIONS, "如跟踪训练", 8)]];
}

/** 更多, after the rest, where something is left to show. */
const moreOption = (shown: boolean, hidden: boolean): AppSelectOption[] =>
  !shown && hidden ? [{ value: CHALKLEE_TYPE_MORE, label: "更多", group: "  ", toggle: true, title: "列出所有段落类型" }] : [];

/** What the paragraph the caret is in is: `paragraph`, `heading-2`, `ordered`, `bullet`. */
export function chalkLeeParagraphTypeValue(state: EditorState): string {
  return chalkLeeActiveBlockStyle(state);
}

/** The types any paragraph of the document can be, a list item aside, for setting many at once. */
export function chalkLeePlainTypeOptions(state: EditorState): AppSelectOption[] {
  const styles = (state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  const role = (name: string, group: string): AppSelectOption => ({ value: `${CHALKLEE_ROLE_VALUE}${name}`, label: chalkLeeStyleKeyLabel(`role.${name}`, styles), group });
  const heading = (level: number): AppSelectOption => ({ value: `heading-${level}`, label: chalkLeeHeadingLevelName(level), group: HEADINGS });
  return [
    heading(1), role("subtitle", HEADINGS), ...[2, 3, 4, 5, 6].map(heading),
    { value: "paragraph", label: "正文", group: BODY }, ...ROLES.filter(name => name !== "subtitle").map(name => role(name, BODY))
  ];
}

/** The choices for the paragraph the caret is in, or for the paragraphs selected. */
export function chalkLeeParagraphTypeOptions(state: EditorState, offers: ChalkLeeTypeOffers = {}): AppSelectOption[] {
  const key = offers.shortcut ?? (() => undefined);
  const question = offers.question ?? null;
  const current = chalkLeeParagraphTypeValue(state);
  const more = Boolean(offers.more);
  const used = usedOnPaper(state.doc);
  const deepest = Math.max(0, ...used.levels);
  // 大标题 and 标题 1 to 标题 3, the levels the paper has, the next one down, and the one the paragraph is.
  const level = (value: number) => more || value <= 4 || used.levels.has(value) || value === Math.max(deepest, 1) + 1 || current === `heading-${value}`;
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
    // hand is likeliest to be for, and 排版. Lines selected after a question are first of all its answer.
    ...lookOptions(offers.look),
    ...answerOptions(offers.answer),
    ...typesetOption(offers.typeset),
    // 大标题 and 副标题 under it, then the sections: 标题 1 is ⌥⌘1.
    ...[1, 2, 3, 4, 5, 6].filter(level).flatMap(value => [{
      value: `heading-${value}`, label: chalkLeeHeadingLevelName(value), meta: value > 1 ? key(value - 1) : undefined, group: HEADINGS,
      disabled: !chalkLeeCanSetBlockStyle(state, `heading-${value}`)
    }, ...value === 1 ? roleOptions(["subtitle"], HEADINGS) : []]),
    { value: "paragraph", label: "正文", meta: key(0), group: BODY },
    ...frameOptions(frames, more, "body", BODY),
    ...roleOptions(ROLES.filter(name => name !== "subtitle"), BODY),
    ...[{ value: "ordered", label: "有序列表", group: BODY }, { value: "bullet", label: "无序列表", group: BODY }].filter(option => list(option.value)),
    // A selection is read as questions the way a pasted paper is, and so is the question around the caret, of any kind.
    ...questionOptions(state, offers.questionKinds ?? [], category => category === CHALKLEE_ORDINARY_CATEGORY ? "question" : chalkLeeCategoryChoice(category),
      category => question?.kind === "make" || (category === CHALKLEE_ORDINARY_CATEGORY ? chalkLeeCanSetBlockStyle(state, "question") : chalkLeeCanSetCategory(state)), offers.kindShortcut),
    ...joinOption(question, QUESTIONS),
    ...frames.length ? [...frameOptions(frames, more, "knowledge", KNOWLEDGE), newKind(CHALKLEE_KNOWLEDGE_KIND_VALUE, KNOWLEDGE, "如记忆口诀", CHALKLEE_KIND_NAME_LIMIT)] : [],
    ...moreOption(more, hidden)
  ];
}

/** 并入第 3 题: the options, answer and analysis selected after a question go back into it. */
function joinOption(question: ChalkLeeTypeOffers["question"], group: string): AppSelectOption[] {
  return question?.kind === "join" && question.name ? [{
    value: CHALKLEE_TYPE_JOIN, label: `并入${question.name}`, group, action: true, title: `把选中的选项、答案和解析放回${question.name}`
  }] : [];
}

/** 第 3 题的答案, 第 3 题的解析: of the question the words follow, or of another by the number the teacher types. */
function answerOptions(offer: ChalkLeeAnswerOffer | null | undefined): AppSelectOption[] {
  if (!offer) return [];
  const typed = { placeholder: "题号，如 12", maxLength: 12, accept: offer.accepts };
  if (offer.labelled) return [
    ...offer.name ? [{ value: `${ANSWER}labelled`, label: `放进${offer.name}`, group: ANSWERS, action: true, title: "按写着的“答案”“解析”分别放好" }] : [],
    { value: `${ANSWER}labelled:to:`, label: "放进其他题", group: ANSWERS, action: true, input: typed }
  ];
  const parts = [["answer", "答案"], ["analysis", "解析"]].filter(([key]) => ANSWER_PARTS[key as "answer"] !== offer.inside);
  return [
    ...offer.name ? parts.map(([key, name]) => ({ value: `${ANSWER}${key}`, label: `${offer.name}的${name}`, group: ANSWERS, action: true })) : [],
    ...[["answer", "答案"], ["analysis", "解析"]].map(([key, name]) => ({ value: `${ANSWER}${key}:to:`, label: `其他题的${name}`, group: ANSWERS, action: true, input: typed }))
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

/** What a question is: `question` for 普通题, or the kind numbered apart it is. */
export function chalkLeeQuestionTypeValue(category: unknown): string {
  return isChalkLeeNumberedCategory(category) ? chalkLeeCategoryChoice(category) : "question";
}

/** The choices for a whole question: each kind of question, and 正文 when it can go back to the words it was read from. */
export function chalkLeeQuestionTypeOptions(state: EditorState, { unmarkable, join = null, answer = null, look = null, typeset = null, kinds = [], shortcut }: {
  unmarkable: boolean;
  /** The question the selection starts in, by name, where the words selected after it can go into it. */
  join?: string | null;
  /** The lines selected in it, or after it, that can be made an answer or analysis. */
  answer?: ChalkLeeAnswerOffer | null;
  look?: ChalkLeeKindLookChoice | null; typeset?: ChalkLeeTypesetOffer | null; kinds?: readonly string[];
  /** How the menu writes the key of a kind by its place, as ⌥1. */
  shortcut?(digit: number): string;
}): AppSelectOption[] {
  return [
    ...joinOption(join === null ? null : { kind: "join", name: join }, ACTIONS),
    ...answerOptions(answer),
    // The paragraph of the question the caret is in, formatted by hand: its part (题干, 答案…) can take its look.
    ...lookOptions(look),
    ...typesetOption(typeset),
    ...questionOptions(state, kinds, chalkLeeQuestionTypeValue, () => true, shortcut),
    { value: "paragraph", label: "正文", group: " ", disabled: !unmarkable, title: "不再算作题目，题号和内容留在原处" }
  ];
}
