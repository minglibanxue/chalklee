import { chalkLeeGroupContinuesNumbers, type ChalkLeeQuestionNumber } from "@chalklee/format";
import type { QuestionContentNode } from "../../../shared/questionBank/contentEdit";
import { isQuestionContextTag, type QuestionBankEntry, type QuestionBankLocation, type QuestionBasketItem } from "../../../shared/questionBank/search";

/** What to highlight: raw query words in text, normalized tokens in formulas. */
export interface QuestionBankHighlight { words: string[]; tokens: string[] }

export function questionBankHighlight(query: string, tokens: readonly string[]): QuestionBankHighlight {
  return {
    words: query.split(/\s+/).filter(word => word && !/[\\^_{}$]/.test(word)).sort((left, right) => right.length - left.length),
    tokens: tokens.filter(token => token.length > 1)
  };
}

export const questionLocationOf = (entry: QuestionBankEntry): QuestionBankLocation => ({
  path: entry.path, relativePath: entry.relativePath, documentTitle: entry.documentTitle, questionId: entry.questionId, number: entry.number, contentHash: entry.contentHash
});

export const basketItemKey = (item: { relativePath: string; questionId: string; knowledgeId?: string }) =>
  item.knowledgeId ? `${item.relativePath}\u0000knowledge\u0000${item.knowledgeId}` : `${item.relativePath}\u0000${item.questionId}`;

/** An isolated question has no preceding questions to count. A continued group needs the paper's
 * starting position so the editor numbers both the subquestions and their solutions together. */
export function questionCardNumber(node: QuestionContentNode, item: Pick<QuestionBankEntry, "number" | "subQuestions">): ChalkLeeQuestionNumber {
  if (!chalkLeeGroupContinuesNumbers(node)) return item.number ? { mode: "fixed", label: item.number } : { mode: "none" };
  const list = node.content?.find(part => part.type === "subQuestionList");
  // A hand-written or hidden number counts towards the position but cannot tell us where the sequence starts.
  const index = list?.content?.filter(part => part.type === "question").findIndex(sub => (sub.attrs?.number?.mode ?? "auto") === "auto");
  if (index === undefined || index < 0) return { mode: "continue" };
  const start = Number(item.subQuestions[index]?.number) - index;
  return Number.isInteger(start) && start > 0 ? { mode: "continue", start } : { mode: "continue" };
}

/**
 * The tags a card shows, year and grade ones left out: the question's own, then those only its subquestions carry, with
 * the numbers of the subquestions as papers print them: (1)(3), or 41、43 in a group numbered 41–45.
 */
export function questionCardTags(item: Pick<QuestionBankEntry, "number" | "tags" | "subQuestions">): Array<{ tag: string; numbers: string }> {
  const own = [...new Set(item.tags)], parts = new Map<string, string[]>();
  const continues = item.number.includes("–");
  for (const { number, tags } of item.subQuestions) for (const tag of new Set(tags)) {
    if (!own.includes(tag)) parts.set(tag, [...parts.get(tag) ?? [], ...(number ? [!continues && /^\d+$/.test(number) ? `(${number})` : number] : [])]);
  }
  const joined = (numbers: string[]) => numbers.join(numbers.every(number => /^[(（①-⑳⑴-⒇]/.test(number)) ? "" : "、");
  return [...own.map(tag => ({ tag, numbers: "" })), ...[...parts].map(([tag, numbers]) => ({ tag, numbers: joined(numbers) }))]
    .filter(({ tag }) => !isQuestionContextTag(tag));
}

/** The question the caret is in on the paper behind, which a question picked in the basket or the library can take the place of. */
export interface QuestionReplaceTarget { id: string; label: string; path: string }

/** “替换第 3 题”, “替换例1”: replacing that question, by the name it goes by on its paper. */
export const replaceQuestionLabel = (label: string) => label === "题目" || label === "题组" ? "替换选中的题" : `替换${label}`;
/** “插到第 3 题后面”: going in after that question. */
export const insertAfterQuestionLabel = (label: string) => label === "题目" || label === "题组" ? "插到选中的题后面" : `插到${label}后面`;

/** Basket items holding this piece of knowledge, or a copy of it in another document. */
export const knowledgeBasketItems = (basket: readonly QuestionBasketItem[], piece: { relativePath: string; knowledgeId: string; wordsHash?: string }) =>
  basket.filter(item => item.knowledgeId && (item.relativePath === piece.relativePath && item.knowledgeId === piece.knowledgeId
    || Boolean(piece.wordsHash) && item.knowledge?.wordsHash === piece.wordsHash));
