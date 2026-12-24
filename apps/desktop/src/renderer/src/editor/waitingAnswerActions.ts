import { Extension, type Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { chalkLeePlaceWaitingInto, chalkLeePlaceWaitingTransaction, chalkLeeWaitingAnswers, chalkLeeWaitingPlace, type ChalkLeeWaitingAnswer, type ChalkLeeWaitingPlace } from "./answerPlacing";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { paperViewport } from "./paperViewport";
import { bindPaperToolScale } from "./viewport";

/**
 * 放进第 3 题, on the line 第 3 题答案（待关联） itself: one press puts the answer under it into its question, or, the
 * number typed, into another. Pointed at, the lines that will go are tinted. Never printed.
 */
const waitingKey = new PluginKey<string | null>("chalkLeeWaitingAnswers");

/** Places the answers as one step to undo, and says so. */
function place(view: EditorView, made: { transaction: Transaction; notice: string } | null) {
  if (!made) return false;
  view.dispatch(closeHistory(made.transaction.setMeta(waitingKey, { over: null })));
  view.dispatch(closeHistory(view.state.tr));
  dispatchChalkLeeFreeAuthoringStatus(view, "answers-placed", made.notice);
  return true;
}
export const chalkLeePlaceWaiting = (view: EditorView, ids: readonly string[]) => place(view, chalkLeePlaceWaitingTransaction(view.state, ids));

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
  const point = (over: string | null) => { if (!view.isDestroyed && waitingKey.getState(view.state) !== over) view.dispatch(view.state.tr.setMeta(waitingKey, { over }).setMeta("addToHistory", false)); };
  holder.addEventListener("pointerenter", () => point(id));
  holder.addEventListener("pointerleave", () => point(null));
  const write = () => {
    const input = document.createElement("input");
    input.type = "text";
    input.placeholder = "题号，如 12";
    input.maxLength = 12;
    input.autocomplete = "off";
    input.setAttribute("aria-label", "放进哪道题");
    const back = () => { if (input.isConnected) input.replaceWith(other); };
    input.addEventListener("input", () => input.removeAttribute("aria-invalid"));
    input.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") { event.preventDefault(); back(); view.focus(); }
      if (event.key !== "Enter") return;
      event.preventDefault();
      if (place(view, chalkLeePlaceWaitingInto(view.state, id, input.value))) { view.focus(); return; }
      input.setAttribute("aria-invalid", "true");
      input.select();
    });
    input.addEventListener("blur", back);
    other.replaceWith(input);
    input.focus({ preventScroll: true });
  };
  const other = button(found ? "其他题" : "放进题目", write);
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
  const { state } = editor, answers = view ? chalkLeeWaitingAnswers(state.doc) : [];
  if (!view || !answers.length) return null;
  const [start, end] = paperViewport(editor)?.bounds(state.doc) ?? [0, state.doc.content.size], over = waitingKey.getState(state), decorations: Decoration[] = [];
  for (const answer of answers) {
    if (answer.to < start || answer.from > end) continue;
    const title = state.doc.nodeAt(answer.from)!, found = chalkLeeWaitingPlace(state.doc, answer);
    decorations.push(Decoration.widget(answer.from + title.nodeSize - 1, () => actions(editor, view, answer, found), {
      side: 1, ignoreSelection: true, stopEvent: () => true, destroy: node => unbindScale.get(node)?.(), key: `waiting-answer-${answer.id}-${found?.name ?? ""}-${Boolean(found?.words)}`
    }));
    if (over === answer.id) state.doc.nodesBetween(answer.from, answer.to, (node, position) => {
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
    return [new Plugin<string | null>({
      key: waitingKey,
      state: {
        init: () => null,
        apply: (transaction, over) => { const said = transaction.getMeta(waitingKey) as { over: string | null } | undefined; return said ? said.over : over; }
      },
      view: created => { view = created; return { destroy: () => { view = null; } }; },
      props: { decorations: () => decorationsFor(editor, view) }
    })];
  }
});
