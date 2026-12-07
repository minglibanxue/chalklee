import { Extension, type Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { useCallback, useSyncExternalStore } from "react";

const STRIPED_NODES = new Set(["question", "questionGroup"]);

/**
 * Each question as the teacher counts them: questions at the top level and in boxes, in reading order, a group
 * counting once with its subquestions inside it.
 */
function forEachCountedQuestion(
  doc: ProseMirrorNode,
  visit: (node: ProseMirrorNode, position: number, afterQuestion: boolean) => boolean | void
) {
  let stopped = false;
  const walk = (parent: ProseMirrorNode, contentStart: number) => {
    let previousSibling: ProseMirrorNode | null = null;
    parent.forEach((child, offset) => {
      if (stopped) return;
      const position = contentStart + offset;
      if (STRIPED_NODES.has(child.type.name)) {
        const afterQuestion = previousSibling !== null && STRIPED_NODES.has(previousSibling.type.name);
        if (visit(child, position, afterQuestion) === false) stopped = true;
      } else if (child.type.name === "box") {
        walk(child, position + 1);
      }
      previousSibling = child;
    });
  };
  walk(doc, 0);
}

/** Whether the paper has questions enough for alternate shading to tell them apart. */
export function chalkLeeDocumentHasStripeChoice(doc: ProseMirrorNode) {
  let count = 0;
  forEachCountedQuestion(doc, () => ++count < 2);
  return count >= 2;
}

/** Every second question gets a shade across the whole paper; questions not preceded by another question keep a flush top edge. */
export function chalkLeeQuestionStripeDecorations(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];
  let index = 0;
  forEachCountedQuestion(doc, (node, position, afterQuestion) => {
    if (index++ % 2 === 1) {
      decorations.push(Decoration.node(position, position + node.nodeSize, {
        "data-question-stripe": "true",
        ...(afterQuestion ? {} : { "data-stripe-top": "flush" })
      }));
    }
  });
  return DecorationSet.create(doc, decorations);
}

type QuestionStripesState = { enabled: boolean; decorations: DecorationSet };
const questionStripesKey = new PluginKey<QuestionStripesState>("chalkLeeQuestionStripes");

/** A view aid only: the shading is decorations, never part of the document, and off until the paper turns it on. */
export const ChalkLeeQuestionStripesExtension = Extension.create({
  name: "chalkLeeQuestionStripes",
  addProseMirrorPlugins() {
    return [new Plugin<QuestionStripesState>({
      key: questionStripesKey,
      state: {
        init: () => ({ enabled: false, decorations: DecorationSet.empty }),
        apply(transaction, value) {
          const enabled = transaction.getMeta(questionStripesKey) as boolean | undefined;
          if (typeof enabled === "boolean" && enabled !== value.enabled) {
            return { enabled, decorations: enabled ? chalkLeeQuestionStripeDecorations(transaction.doc) : DecorationSet.empty };
          }
          return value.enabled && transaction.docChanged
            ? { enabled: true, decorations: chalkLeeQuestionStripeDecorations(transaction.doc) }
            : value;
        }
      },
      props: {
        decorations(state) {
          return questionStripesKey.getState(state)?.decorations ?? DecorationSet.empty;
        }
      }
    })];
  }
});

export function setChalkLeeQuestionStripes(editor: Editor, enabled: boolean) {
  if (editor.isDestroyed || questionStripesKey.getState(editor.state)?.enabled === enabled) return;
  editor.view.dispatch(editor.state.tr.setMeta(questionStripesKey, enabled).setMeta("addToHistory", false));
}

/* One choice for every open paper, kept on this computer: shading is how the teacher likes to read, not part of a document. */
const STRIPES_KEY = "chalklee.paper.question-stripes";
const listeners = new Set<() => void>();
let printOnly = false;

/** For a window that only renders papers to print or preview them, which never shade. */
export function disableQuestionStripesInThisWindow() {
  printOnly = true;
}

function readStripes() {
  if (printOnly) return false;
  try { return localStorage.getItem(STRIPES_KEY) === "true"; } catch { return false; }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const fromOtherWindow = (event: StorageEvent) => { if (event.key === STRIPES_KEY) listener(); };
  window.addEventListener("storage", fromOtherWindow);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", fromOtherWindow);
  };
}

export function useQuestionStripesPreference(): [boolean, (visible: boolean) => void] {
  const visible = useSyncExternalStore(subscribe, readStripes, () => false);
  const setVisible = useCallback((next: boolean) => {
    try { localStorage.setItem(STRIPES_KEY, String(next)); } catch { /* Preference only. */ }
    listeners.forEach(listener => listener());
  }, []);
  return [visible, setVisible];
}
