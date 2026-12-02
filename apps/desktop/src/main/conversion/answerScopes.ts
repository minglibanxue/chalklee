import type { ChalkLeeBlockNode } from "@chalklee/format";
import { importText } from "../../shared/conversion/importDocument";
import { chapterLabel, importPartKey, isImportAnswerHeading, testSetLabel } from "../../shared/conversion/answerSource";
import { wordBareLabel } from "../../shared/conversion/wordSource";

/** Where a question or answer stands in a book: its chapter, and the part of the chapter printed over it. */
export interface AnswerScope { chapter?: string; part?: string }

export interface AnswerScopes {
  scope: Map<string, AnswerScope>;
  /** The answer key's own chapter and part titles, which head nothing once their answers have moved to the questions. */
  keyTitles: string[];
  /** The key names its chapters, so an answer belongs to a question of the same chapter only. */
  keyHasChapters: boolean;
  questionsHaveChapters: boolean;
}

type Side = "questions" | "answers";

/** A title without its spacing, its own number ("三、练 习 题") or brackets, as it may be printed over the answers. */
const titleKey = (text: string) => text.normalize("NFKC").replace(/\s/g, "").replace(/^(?:[一二三四五六七八九十]+|[IVX]+)[、.]/, "").replace(/^【(.+)】$/, "$1").replace(/[:：]$/, "");

/** A heading, or a line printed like one. */
function titleText(block: ChalkLeeBlockNode): string | undefined {
  if (block.type !== "heading" && block.type !== "paragraph") return undefined;
  const text = importText(block).trim();
  // A line of the table of contents ("第一讲 找规律 …… 1") is not the chapter's own title.
  if (!text || isImportAnswerHeading(text) || wordBareLabel.test(text) || /[….·]{2,}\s*\d*$/.test(text)) return undefined;
  if (block.type === "heading") return text;
  return block.content?.every(node => node.type === "text") && text.length <= 30 && !/[。；？！，,;?!=＝]|\.$/.test(text) ? text : undefined;
}

/**
 * Chapter by chapter, a book starts its question numbers again, and prints the answers to all of them at the end under
 * the same titles. Only with those titles do the numbers say which question an answer is for. A part is compared by a
 * title found over both the questions and the answers ("练习题", "测试题"), so titles used on one side only, such as
 * "A组", don't keep them apart. Papers without chapters get undefined, and are matched as before.
 */
export function answerScopes(blocks: readonly ChalkLeeBlockNode[], isAnswer: (id: string) => boolean): AnswerScopes | undefined {
  type Item = { block: ChalkLeeBlockNode; side: Side } | { block: ChalkLeeBlockNode; side?: undefined; title: string; chapter?: string; key: string };
  // "习题解答": what is printed above it is not part of the answers, even a chapter that has no questions of its own.
  const keyTitle = new Set(blocks.filter(block => {
    if (block.type !== "heading" && block.type !== "paragraph") return false;
    const text = importText(block).trim();
    return isImportAnswerHeading(text) && (block.type === "heading" || !wordBareLabel.test(text));
  }));
  const keyStarts = new Set<ChalkLeeBlockNode>();
  let afterKeyTitle = false;
  const items = blocks.flatMap((block): Item[] => {
    if (keyTitle.has(block)) { afterKeyTitle = true; return []; }
    if (afterKeyTitle && (block.type === "question" || block.type === "questionGroup" || titleText(block))) { keyStarts.add(block); afterKeyTitle = false; }
    if (block.type === "question" || block.type === "questionGroup") return [{ block, side: isAnswer(block.attrs.id) ? "answers" : "questions" }];
    const title = titleText(block);
    return title ? [{ block, title, chapter: chapterLabel(title) ?? testSetLabel(title), key: titleKey(title) }] : [];
  });
  if (!items.some(item => !item.side && item.chapter)) return undefined;
  // A title belongs with what is printed under it; the last ones, with nothing after them, with what came before.
  let side: Side | undefined;
  const sides = new Map<ChalkLeeBlockNode, Side>();
  for (const item of [...items].reverse()) {
    if (item.side) side = item.side;
    else if (side) sides.set(item.block, side);
    if (keyStarts.has(item.block)) side = undefined;
  }
  side = undefined;
  for (const item of items) {
    if (keyStarts.has(item.block)) side = "answers";
    if (item.side) side = item.side;
    else if (!sides.has(item.block)) sides.set(item.block, side ?? "questions");
  }
  const titles = { questions: new Set<string>(), answers: new Set<string>() };
  for (const item of items) if (!item.side && !item.chapter && item.key.length >= 2) titles[sides.get(item.block)!].add(item.key);

  // "测试题五" over the questions and "测试题" over their answers are the same part, unless the other side has that very title.
  const common = (key: string, at: Side) => {
    const other = titles[at === "answers" ? "questions" : "answers"];
    const name = other.has(key) ? undefined : importPartKey(key);
    return name && [...other].some(title => importPartKey(title) === name) ? name : key;
  };
  const scopes: AnswerScopes = { scope: new Map(), keyTitles: [], keyHasChapters: false, questionsHaveChapters: false };
  const current: Record<Side, AnswerScope> = { questions: {}, answers: {} };
  for (const item of items) {
    if (item.side) { scopes.scope.set(item.block.attrs.id, current[item.side]); continue; }
    const at = sides.get(item.block)!;
    if (item.chapter) {
      current[at] = { chapter: item.chapter };
      if (at === "answers") scopes.keyHasChapters = true; else scopes.questionsHaveChapters = true;
    } else if (titles.questions.has(item.key) && titles.answers.has(item.key) || common(item.key, at) !== item.key
      || [...titles[at === "answers" ? "questions" : "answers"]].some(title => title !== item.key && common(title, at === "answers" ? "questions" : "answers") === item.key)
      || at === "answers" && item.block.type === "heading" || at === "questions" && importPartKey(item.key)) {
      current[at] = { ...current[at], part: common(item.key, at) };
    } else continue;
    if (at === "answers") scopes.keyTitles.push(item.block.attrs.id);
  }
  // Where one part's title over the answers is lost, the answers before the next title are the one part left for them.
  const parts = (side: Side) => {
    const found = new Map<string, Set<string>>();
    for (const item of items) {
      const scope = item.side === side ? scopes.scope.get(item.block.attrs.id) : undefined;
      if (scope?.chapter && scope.part) found.set(scope.chapter, (found.get(scope.chapter) ?? new Set()).add(scope.part));
    }
    return found;
  };
  const asked = parts("questions"), answered = parts("answers");
  for (const item of items) {
    const scope = item.side === "answers" ? scopes.scope.get(item.block.attrs.id) : undefined;
    if (!scope?.chapter || scope.part) continue;
    const named = answered.get(scope.chapter), open = [...asked.get(scope.chapter) ?? []].filter(part => !named?.has(part));
    if (named?.size && open.length === 1) scopes.scope.set(item.block.attrs.id, { ...scope, part: open[0] });
  }
  return scopes;
}

/**
 * Whether an answer can be for a question, going by where they are printed. In a book only partly converted an answer
 * whose chapter isn't known stays where it is: the question it is for may not be here yet, and another chapter's may
 * have the same number.
 */
export function answerFitsScope(scopes: AnswerScopes, answerId: string, questionId: string, partial: boolean): boolean {
  const answer = scopes.scope.get(answerId) ?? {}, question = scopes.scope.get(questionId) ?? {};
  if (scopes.keyHasChapters || partial && scopes.questionsHaveChapters) {
    if (answer.chapter !== question.chapter || partial && !answer.chapter) return false;
  }
  return answer.part === undefined || answer.part === question.part;
}
