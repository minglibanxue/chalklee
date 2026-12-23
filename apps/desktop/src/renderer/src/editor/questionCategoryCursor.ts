import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { CHALKLEE_OFFERED_CATEGORIES, chalkLeeCategoryNumbering, isChalkLeeNumberedCategory, type ChalkLeeQuestionCategory } from "@chalklee/format";
import { CHALKLEE_BOX_ROLE_KEYWORDS } from "../../../shared/document/layouts";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeePastedWhereItWas } from "./clipboardAttributes";
import { chalkLeeDocumentCategories } from "./questionCategories";
import { changesOnlyPictures } from "./blockContent";
import { placedPictureLine } from "./paragraphEdits";

/**
 * 新写下的题属于哪一类：文档里已经有题设成二类、三类时，再写下的题就跟着是那一类，纸上的编号（例1、练习1）和这一类
 * 的样式随即跟上，老师不用回头一道一道设。规则只有两条——沿用上一道题的类；中间换了一节，就按标题里写的话去猜，只
 * 猜文档已有的类。一道题都没设成二类、三类的文档（普通试卷）不跟：标题里的「月考」「检测」不能把新题变成别的类，猜
 * 不到时也不替老师定。
 */

/** A class numbered apart with what it prints before its numbers: 例, 练习, 变式. */
export type ChalkLeeNamedCategory = { category: ChalkLeeQuestionCategory; name: string };

/** 常用的题号前缀在标题里的说法；先问作业，再问练习，最后才是例（「课后检测」是作业，不是练习）。 */
const HEADING_WORDS: ReadonlyArray<[string, readonly string[]]> = [
  ["作业", ["作业", "检测", "课后", "课外", "测试", "周测", "月考", "自测"]],
  ["练习", CHALKLEE_BOX_ROLE_KEYWORDS.practice],
  ["例", CHALKLEE_BOX_ROLE_KEYWORDS.example]
];

/** The classes numbered apart a document has, each with the prefix it prints. */
export function chalkLeePrintedCategories(doc: ProseMirrorNode): ChalkLeeNamedCategory[] {
  const styles = (doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles;
  return chalkLeeDocumentCategories(doc).filter(isChalkLeeNumberedCategory)
    .map(category => ({ category, name: chalkLeeCategoryNumbering(styles, category)?.label ?? "" }));
}

/**
 * 一节标题说的是哪一类题，只在 `categories` 里找：标题写着这一类的题号前缀（「变式训练」是印“变式”的那一类），或
 * 说着常用的话（「二、随堂练习」是印“练习”的那一类）；说的是知识梳理这样的别的事，就没有类可说。一个字的前缀（例、
 * 练）只按常用的话认，免得标题里碰巧有这个字就算。
 */
export function chalkLeeCategoryFromHeading(heading: string, categories: readonly ChalkLeeNamedCategory[] = CHALKLEE_OFFERED_CATEGORIES.filter(isChalkLeeNumberedCategory).map(category => ({ category, name: chalkLeeCategoryNumbering(undefined, category)?.label ?? "" }))): ChalkLeeQuestionCategory | null {
  const words = heading.replace(/\s+/g, "");
  if (!words) return null;
  const named = categories.filter(item => [...item.name].length > 1 && words.includes(item.name)).sort((left, right) => right.name.length - left.name.length)[0];
  if (named) return named.category;
  for (const [name, keywords] of HEADING_WORDS) {
    const found = categories.find(item => item.name === name);
    if (found && keywords.some(keyword => words.includes(keyword))) return found.category;
  }
  return null;
}

const isQuestion = (node: ProseMirrorNode) => node.type.name === "question" || node.type.name === "questionGroup";
const categoryOf = (node: ProseMirrorNode): ChalkLeeQuestionCategory | null => isChalkLeeNumberedCategory(node.attrs.category) ? node.attrs.category : null;

/** 往前找最近的题或写着题类的标题；都没有时说 null。盒子里的题先问盒子叫什么，再问盒子外面。 */
function categoryBefore(doc: ProseMirrorNode, position: number, known: readonly ChalkLeeNamedCategory[]): ChalkLeeQuestionCategory | null {
  const $position = doc.resolve(position);
  const parent = $position.parent;
  for (let index = $position.index() - 1; index >= 0; index -= 1) {
    const node = parent.child(index);
    if (isQuestion(node)) {
      const category = categoryOf(node);
      if (category) return category;
      // 上一道题自己都没设题类：继续往前找，不让一道没标的题把游标清空。
      continue;
    }
    // 一个盒子（「随堂练习」「课后作业」）叫什么，装的题就是哪一类。
    const named = node.type.name === "box" ? chalkLeeCategoryFromHeading(String(node.attrs.label ?? ""), known) : null;
    if (named) return named;
    if (node.type.name !== "heading") continue;
    const guess = chalkLeeCategoryFromHeading(node.textContent, known);
    // 标题没说什么题类（「知识梳理」「学习目标」）就沿用更早的题类，这一节还是接着上文。
    if (guess) return guess;
  }
  if (parent.type.name !== "box" || $position.depth < 1) return null;
  // 盒子里写下的第一道题：先看盒子自己叫什么（「随堂练习」是练习），再问盒子外面这一节是什么。
  const named = chalkLeeCategoryFromHeading(String(parent.attrs.label ?? ""), known);
  return named ?? categoryBefore(doc, $position.before($position.depth), known);
}

/** 在这个位置写下一道题，它该是哪一类；前面的题和标题都没说时是 null，不替老师定。 */
export function chalkLeeCategoryCursor(doc: ProseMirrorNode, position: number): ChalkLeeQuestionCategory | null {
  return categoryBefore(doc, position, chalkLeePrintedCategories(doc));
}

/** 文档里有没有哪道题设成了二类、三类：一道都没有时，老师没在用，新题也不设。 */
function usesCategories(doc: ProseMirrorNode): boolean {
  let found = false;
  doc.descendants(node => {
    if (found) return false;
    if (isQuestion(node) && categoryOf(node)) found = true;
    return !found;
  });
  return found;
}

/** 文档里已经有的题，按 id 认：这一步之前写下的题，老师清掉的题类不替他填回去。 */
function questionIds(doc: ProseMirrorNode): Set<string> {
  const ids = new Set<string>();
  const visit = (parent: ProseMirrorNode) => parent.forEach(child => {
    if (isQuestion(child)) {
      const id = String(child.attrs.id ?? "");
      if (id) ids.add(id);
    } else if (child.type.name === "box") visit(child);
  });
  visit(doc);
  return ids;
}

/**
 * 一次改动里新写下的题，按游标补上题类：新插的一道题、自动成题的一段、粘贴进来的一批题都一样，因为它们都经过这里。
 * 已经写了题类的题不动，老题也不动，在本文档里剪切、复制再粘贴的题照原来的样子；这一步跟着造出题的那一步一起撤销。
 */
export function chalkLeeCategoryStampTransaction(oldState: EditorState, newState: EditorState): Transaction | null {
  if (oldState.doc.eq(newState.doc) || !usesCategories(oldState.doc)) return null;
  const known = questionIds(oldState.doc);
  const fresh: number[] = [];
  const visit = (parent: ProseMirrorNode, start: number) => parent.forEach((child, offset) => {
    const position = start + offset;
    if (child.type.name === "box") { visit(child, position + 1); return; }
    if (!isQuestion(child) || categoryOf(child)) return;
    const id = String(child.attrs.id ?? "");
    if (id && (known.has(id) || chalkLeePastedWhereItWas(id))) return;
    fresh.push(position);
  });
  visit(newState.doc, 0);
  if (!fresh.length) return null;
  const transaction = newState.tr;
  for (const position of fresh.reverse()) {
    const node = transaction.doc.nodeAt(position);
    const category = node ? chalkLeeCategoryCursor(newState.doc, position) : null;
    if (!node || !category) continue;
    transaction.setNodeMarkup(position, undefined, { ...node.attrs, category });
  }
  // 这不是老师做的另一个动作：撤销造出这道题的那一步，题类一起退回去。
  transaction.setMeta("addToHistory", false);
  return transaction.docChanged ? transaction : null;
}

/** 这一步造出的题属于哪一类是老师选定的（普通题也是选定的），不再跟着前面的题。 */
export const CHALKLEE_QUESTION_KIND_CHOSEN = "chalkLeeQuestionKindChosen";

/** 建一个题类游标插件；单独导出，测试和别处拼装编辑器时都能直接用。 */
export function chalkLeeQuestionCategoryCursorPlugin() {
  return new Plugin({
    key: new PluginKey("chalkLeeQuestionCategoryCursor"),
    appendTransaction(transactions, oldState, newState) {
      // 撤销删题放回来的是原来那道题，不是新写下的。
      if (transactions.every(tr => changesOnlyPictures(tr) || placedPictureLine(tr)?.depth) || transactions.some(isHistoryTransaction)) return null;
      if (transactions.some(tr => tr.getMeta(CHALKLEE_QUESTION_KIND_CHOSEN))) return null;
      return chalkLeeCategoryStampTransaction(oldState, newState);
    }
  });
}

/** 写题时题类自己跟上：见 `chalkLeeCategoryCursor`。 */
export const ChalkLeeQuestionCategoryCursor = Extension.create({
  name: "chalkLeeQuestionCategoryCursor",
  addProseMirrorPlugins() {
    return [chalkLeeQuestionCategoryCursorPlugin()];
  }
});
