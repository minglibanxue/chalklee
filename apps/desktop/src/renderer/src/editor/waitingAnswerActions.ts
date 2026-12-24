import { Extension, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { chalkLeePlaceWaitingTransaction, chalkLeeWaitingAnswers, chalkLeeWaitingPlace, type ChalkLeeWaitingAnswer, type ChalkLeeWaitingPlace } from "./answerPlacing";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import type { ChalkLeePutWords } from "./intoQuestion";
import { paperViewport } from "./paperViewport";
import { openChalkLeePut } from "./putIntoQuestion";
import { bindPaperToolScale } from "./viewport";

/**
 * 放进第 3 题, on the line 第 3 题答案（待关联） itself: one press puts the answer under it into its question, or, from
 * 其他题, into one picked from the list. Pointed at, the lines that will go are tinted, as are any words while the list is
 * open for them. Never printed.
 */
interface Marked { over: string | null; words: ChalkLeePutWords["taken"] | null }
const NOTHING: Marked = { over: null, words: null };
const waitingKey = new PluginKey<Marked>("chalkLeeWaitingAnswers");
const mark = (view: EditorView, marked: Partial<Marked>) => { if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(waitingKey, marked).setMeta("addToHistory", false)); };

/** Tints the words 放进题目 is open for, or, null, no longer. */
export const chalkLeeMarkPutWords = (view: EditorView, words: Marked["words"]) => mark(view, { words });

/** Moves the words as one step to undo, and says so. */
export function chalkLeePlace(view: EditorView, made: { transaction: Transaction; notice: string } | null) {
  if (!made) return false;
  view.dispatch(closeHistory(made.transaction.setMeta(waitingKey, NOTHING)));
  view.dispatch(closeHistory(view.state.tr));
  dispatchChalkLeeFreeAuthoringStatus(view, "answers-placed", made.notice);
  return true;
}
export const chalkLeePlaceWaiting = (view: EditorView, ids: readonly string[]) => chalkLeePlace(view, chalkLeePlaceWaitingTransaction(view.state, ids));

function button(text: string, press: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  // The caret stays where the teacher has it.
  element.addEventListener("mousedown", event => event.preventDefault());
  element.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); press(); });
  return element;
}

/** Keeps the buttons their size on screen; those of a paper just opening are made before it is on the page. */
const unbindScale = new WeakMap<Node, () => void>();
function bindScale(holder: HTMLElement, editor: Editor) {
  const unbind = bindPaperToolScale(holder, editor);
  if (unbind) { unbindScale.set(holder, unbind); return; }
  const frame = requestAnimationFrame(() => { if (!editor.isDestroyed) bindScale(holder, editor); });
  unbindScale.set(holder, () => cancelAnimationFrame(frame));
}

function actions(editor: Editor, view: EditorView, { id }: ChalkLeeWaitingAnswer, found: ChalkLeeWaitingPlace | null) {
  const holder = document.createElement("span");
  holder.className = "chalklee-waiting-answer";
  holder.contentEditable = "false";
  const bar = holder.appendChild(document.createElement("span"));
  const point = (over: string | null) => { if (waitingKey.getState(view.state)?.over !== over) mark(view, { over }); };
  holder.addEventListener("pointerenter", () => point(id));
  holder.addEventListener("pointerleave", () => point(null));
  const other = button(found ? "其他题" : "放进题目", () => openChalkLeePut(view, holder, id));
  if (found) {
    const into = button(found.words ? "设为题目并放进答案" : `放进${found.name}`, () => { chalkLeePlaceWaiting(view, [id]); });
    into.className = "is-primary";
    bar.append(into);
  }
  bar.append(other);
  bindScale(holder, editor);
  return holder;
}

function decorationsFor(editor: Editor, view: EditorView | null) {
  const { state } = editor, answers = view ? chalkLeeWaitingAnswers(state.doc) : [], { over, words } = waitingKey.getState(state) ?? NOTHING;
  if (!view || !answers.length && !words) return null;
  const [start, end] = paperViewport(editor)?.bounds(state.doc) ?? [0, state.doc.content.size], decorations: Decoration[] = [];
  for (const { from, to, whole } of words ?? []) decorations.push((whole ? Decoration.node : Decoration.inline)(from, to, { class: "chalklee-put-range" }));
  for (const answer of answers) {
    if (answer.to < start || answer.from > end) continue;
    const title = state.doc.nodeAt(answer.from)!, found = chalkLeeWaitingPlace(state.doc, answer);
    decorations.push(Decoration.widget(answer.from + title.nodeSize - 1, () => actions(editor, view, answer, found), {
      side: 1, ignoreSelection: true, stopEvent: () => true, destroy: node => unbindScale.get(node)?.(), key: `waiting-answer-${answer.id}-${found?.name ?? ""}-${Boolean(found?.words)}`
    }));
    if (over === answer.id && !words) state.doc.nodesBetween(answer.from, answer.to, (node, position) => {
      if (position >= answer.from) decorations.push(Decoration.node(position, position + node.nodeSize, { class: "chalklee-waiting-answer-range" }));
      return position < answer.from;
    });
  }
  return DecorationSet.create(state.doc, decorations);
}

export const ChalkLeeWaitingAnswerExtension = Extension.create({
  name: "chalkLeeWaitingAnswers",
  addProseMirrorPlugins() {
    const { editor } = this;
    let view: EditorView | null = null;
    return [new Plugin<Marked>({
      key: waitingKey,
      state: {
        init: () => NOTHING,
        apply: (transaction, marked) => {
          const said = transaction.getMeta(waitingKey) as Partial<Marked> | undefined;
          return said ? { ...marked, ...said } : transaction.docChanged && marked.words ? { ...marked, words: null } : marked;
        }
      },
      view: created => { view = created; return { destroy: () => { view = null; } }; },
      props: { decorations: () => decorationsFor(editor, view) }
    })];
  }
});
