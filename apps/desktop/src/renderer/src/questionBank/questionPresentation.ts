import type { QuestionBankEntry, QuestionBankLocation, QuestionBasketItem } from "../../../shared/questionBank/search";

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
