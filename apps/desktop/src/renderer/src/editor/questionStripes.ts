import { Extension, type Editor } from "@tiptap/core";
import { paperRangeOrigin } from "./paperRange";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { useCallback, useSyncExternalStore } from "react";

export const MIN_ISOLATED_PAPER_BLOCKS = 1024;

const STRIPED_NODES = new Set(["question", "questionGroup"]);

/**
 * Each question as the teacher counts them: questions at the top level and in boxes, in reading order, a group
 * counting once with its subquestions inside it.
 */
function forEachCountedQuestion(
  doc: ProseMirrorNode,
  visit: (node: ProseMirrorNode, position: number, afterQuestion: boolean) => boolean | void
) {
  const walk = (parent: ProseMirrorNode, contentStart: number): boolean => {
    let previousWasQuestion = false, position = contentStart;
    for (let index = 0; index < parent.childCount; index++) {
      const child = parent.child(index), counted = STRIPED_NODES.has(child.type.name);
      if (counted && visit(child, position, previousWasQuestion) === false) return false;
      if (child.type.name === "box" && !walk(child, position + 1)) return false;
      previousWasQuestion = counted;
      position += child.nodeSize;
    }
    return true;
  };
  walk(doc, 0);
}

const counts = new WeakMap<ProseMirrorNode, Uint32Array>();

// Count once per paper. A visible range may start after a box, partway
// through an alternating sequence, and end before its second question.
function outsideQuestions(doc: ProseMirrorNode) {
  const origin = paperRangeOrigin(doc);
  if (!origin) return;
  const { paper, from, to } = origin;
  let prefix = counts.get(paper);
  if (!prefix) {
    const totals = new Uint32Array(paper.childCount + 1);
    let count = 0;
    paper.forEach((node, _, i) => {
      if (STRIPED_NODES.has(node.type.name)) count++;
      else if (node.type.name === "box") forEachCountedQuestion(node, () => { count++; });
      totals[i + 1] = count;
    });
    counts.set(paper, prefix = totals);
  }
  return {
    before: prefix[from], after: prefix[paper.childCount] - prefix[to],
    adjacent: from > 0 && STRIPED_NODES.has(paper.child(from - 1).type.name)
  };
}

/** Whether the paper has questions enough for alternate shading to tell them apart. */
export function chalkLeeDocumentHasStripeChoice(doc: ProseMirrorNode) {
  const outside = outsideQuestions(doc);
  let count = outside ? outside.before + outside.after : 0;
  if (count >= 2) return true;
  forEachCountedQuestion(doc, () => ++count < 2);
  return count >= 2;
}

/** Positions of the shaded questions and whether their top edge is flush. A group counts once. */
export function chalkLeeQuestionStripes(doc: ProseMirrorNode) {
  const stripes = new Map<number, boolean>();
  const outside = outsideQuestions(doc);
  let index = outside?.before ?? 0;
  forEachCountedQuestion(doc, (_node, position, afterQuestion) => {
    if (index++ % 2 === 1) stripes.set(position, !afterQuestion && !(position === 0 && outside?.adjacent));
  });
  return stripes;
}

class PaperStripes {
  private positions?: Map<number, boolean>;
  private observer?: IntersectionObserver;
  private readonly questions = new Map<HTMLElement, () => number | undefined>();
  private readonly nearby = new Set<HTMLElement>();
  private readonly awaited = new Map<HTMLElement, () => void>();

  private paint(question: HTMLElement) {
    const position = this.positions && this.questions.get(question)?.();
    const flush = position === undefined ? undefined : this.positions?.get(position);
    if (flush !== undefined) {
      if (!question.hasAttribute("data-question-stripe")) question.setAttribute("data-question-stripe", "true");
    } else if (question.hasAttribute("data-question-stripe")) question.removeAttribute("data-question-stripe");
    if (flush && !question.hasAttribute("data-stripe-top")) question.setAttribute("data-stripe-top", "flush");
    else if (!flush && question.hasAttribute("data-stripe-top")) question.removeAttribute("data-stripe-top");
  }

  setEnabled(doc: ProseMirrorNode, enabled: boolean) {
    if (enabled === Boolean(this.positions)) return;
    this.positions = enabled ? chalkLeeQuestionStripes(doc) : undefined;
    this.nearby.forEach(question => this.paint(question));
  }

  update(doc: ProseMirrorNode) {
    if (!this.positions) return;
    this.positions = chalkLeeQuestionStripes(doc);
    this.nearby.forEach(question => this.paint(question));
  }

  register(question: HTMLElement, getPos: () => number | undefined, inRange: boolean) {
    this.questions.set(question, getPos);
    const scroll = question.closest(".chalklee-editor-scroll");
    // A mounted range is already bounded by the viewport. Waiting for an
    // observer callback here leaves restored questions unshaded for a frame.
    if (!inRange && scroll && typeof IntersectionObserver !== "undefined") {
      this.observer ??= new IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
          const host = target as HTMLElement;
          if (!this.questions.has(host)) continue;
          host.toggleAttribute("data-question-offscreen", !isIntersecting);
          if (isIntersecting) {
            this.nearby.add(host);
            if (this.positions) this.paint(host);
            this.awaited.get(host)?.();
            this.awaited.delete(host);
          } else {
            this.nearby.delete(host);
            host.removeAttribute("data-question-stripe");
            host.removeAttribute("data-stripe-top");
          }
        }
      }, { root: scroll, rootMargin: "150% 0px" });
      this.observer.observe(question);
    } else {
      this.nearby.add(question);
      this.paint(question);
    }
    return () => {
      this.observer?.unobserve(question);
      this.questions.delete(question);
      this.nearby.delete(question);
      question.removeAttribute("data-question-offscreen");
      question.removeAttribute("data-question-stripe");
      question.removeAttribute("data-stripe-top");
      if (!this.questions.size) {
        this.observer?.disconnect();
        this.observer = undefined;
      }
    };
  }

  whenNearby(question: HTMLElement, run: () => void) {
    if (!this.questions.has(question) || this.nearby.has(question)) { run(); return; }
    this.awaited.set(question, run);
    return () => { this.awaited.delete(question); };
  }

  destroy() {
    this.observer?.disconnect();
    this.awaited.clear();
    this.questions.clear();
    this.nearby.clear();
  }
}

const papers = new WeakMap<Editor, PaperStripes>();
function paperStripes(editor: Editor) {
  let stripes = papers.get(editor);
  if (!stripes) { stripes = new PaperStripes(); papers.set(editor, stripes); }
  return stripes;
}

// The model determines parity for the entire paper. The same viewport observation
// bounds both stripe painting and pointer hit testing for distant questions.
export function observePaperQuestionViewport(editor: Editor, wrapper: HTMLElement, getPos: () => number | undefined) {
  if (wrapper.parentElement?.closest(".chalklee-question-object")) return;
  return paperStripes(editor).register(wrapper, getPos, !!paperRangeOrigin(editor.state.doc));
}

/** Runs now for a question in or near the window, and for one further off once it comes near. */
export function whenPaperQuestionNearby(editor: Editor, wrapper: HTMLElement, run: () => void) {
  return paperStripes(editor).whenNearby(wrapper, run);
}

export const ChalkLeeQuestionStripesExtension = Extension.create({
  name: "chalkLeeQuestionStripes",
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      view(view) {
        // Replacing the visible range creates new plugin views. The first
        // render has no update callback, but the editor still owns its stripes.
        papers.get(editor)?.update(view.state.doc);
        return {
          update(view, previous) {
            if (view.state.doc !== previous.doc) papers.get(editor)?.update(view.state.doc);
          }
        };
      }
    })];
  },
  onDestroy() {
    papers.get(this.editor)?.destroy();
    papers.delete(this.editor);
  }
});

export function setChalkLeeQuestionStripes(editor: Editor, enabled: boolean) {
  if (!editor.isDestroyed) paperStripes(editor).setEnabled(editor.state.doc, enabled);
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
