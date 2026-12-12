import type { QuestionContentSaveResult } from "../../../shared/questionBank/contentEdit";

type Flush = () => Promise<boolean>;

let held: Flush | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

/** The library card being edited holds its unsaved words here, so leaving or closing saves them first. */
export function holdQuestionCardEdit(flush: Flush) {
  held = flush;
  changed();
  return () => { if (held === flush) { held = null; changed(); } };
}
export const hasQuestionCardEdit = () => held !== null;
export function subscribeQuestionCardEdit(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Saves the card being edited; false when it could not be saved and stays open with the reason. */
export const flushQuestionCardEdit = () => held ? held() : Promise.resolve(true);

/** What saving an edit made on a card came to, for the note under it. */
export function contentEditText(result: QuestionContentSaveResult) {
  const names = (list: readonly string[]) => list.map(name => `《${name}》`).join("、");
  return [
    !result.papers ? (result.failed.length ? "" : "内容没有变化") : result.papers > 1 ? `已保存到 ${result.papers} 份文档` : "已保存",
    result.different.length ? `另有 ${result.different.length} 份文字不同，未修改` : "",
    result.failed.length ? `${names(result.failed)}未能同步：${result.error ?? ""}` : ""
  ].filter(Boolean).join("，");
}
