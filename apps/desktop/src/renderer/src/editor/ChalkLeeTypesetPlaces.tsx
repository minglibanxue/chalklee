import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { chalkLeeTypesetPickAt } from "./ChalkLeeBlockTypeTag";
import { chalkLeeClassOfKind } from "./questionCategories";
import { chalkLeeTypesetSelector, type ChalkLeeTypesetKind } from "./typesetTargets";

/**
 * Every place of a kind on the paper, in reading order: the ones drawn and holding something, each the outermost where
 * a place holds another of its kind (a group of a class and its subquestions are one). A part of a question is marked
 * paragraph by paragraph but is one place: a stem of two paragraphs, an option, an answer.
 */
export function chalkLeeTypesetPlaces(root: HTMLElement, kind: ChalkLeeTypesetKind, doc: ProseMirrorNode): HTMLElement[] {
  const selector = chalkLeeTypesetSelector(kind, doc);
  if (!selector) return [];
  const part = Boolean(chalkLeeClassOfKind(kind)?.part);
  const marked = [...root.querySelectorAll<HTMLElement>(selector)]
    .map(element => part ? element.closest<HTMLElement>("[data-chalklee-option], [data-chalklee-region]") ?? element : element);
  const found = [...new Set(marked)]
    .filter(element => element.getClientRects().length && (element.textContent?.trim() || element.querySelector("img, svg, math-field, canvas")));
  return found.filter(element => !found.some(other => other !== element && other.contains(element)));
}

/**
 * Whether the paper has nothing of a kind: a page may be of 练习 or 标题 2 before the document has any. Places not drawn
 * now, as the answers of a paper shown without them, are there all the same.
 */
export function chalkLeeTypesetNone(root: HTMLElement, kind: ChalkLeeTypesetKind, doc: ProseMirrorNode): boolean {
  const selector = chalkLeeTypesetSelector(kind, doc);
  return selector !== null && !root.querySelector(selector);
}

/** On the bar of a page in 排版 whose settings change nothing on the paper yet, as the document has none of it. */
export const ChalkLeeNoneInDocument = () => <span className="chalklee-typeset-places"><span>本文档暂无</span></span>;

/**
 * On the bar of a kind's page in 排版: which of its places is the one picked, of how many, and a step to the one before
 * or after, which the paper scrolls to and the kind's tag goes beside. Past the last comes the first again. A kind the
 * document has none of says so, as its settings then change nothing on the paper.
 */
export function ChalkLeeTypesetPlaces({ editor, kind, at, doc, onPick }: {
  editor: Editor;
  kind: ChalkLeeTypesetKind;
  /** Where the kind was picked on the paper; null when it was picked from the panel. */
  at: number | null;
  /** The document as shown, so the places are read again as it changes. */
  doc: ProseMirrorNode;
  onPick(at: number): void;
}) {
  const [shown, setShown] = useState<{ kind: string; index: number; count: number; none: boolean }>({ kind, index: -1, count: 0, none: false });
  // A step to a place in the same question as the last keeps its own number: the pick stands for the question.
  const stepped = useRef<{ kind: string; at: number; index: number } | null>(null);
  const read = () => {
    const root = editor.isDestroyed ? null : editor.view.dom as HTMLElement;
    return root ? chalkLeeTypesetPlaces(root, kind, editor.state.doc) : [];
  };
  useLayoutEffect(() => {
    const show = (drawn: boolean) => {
      const places = read();
      const own = stepped.current;
      let index = -1;
      if (own && own.kind === kind && own.at === at && own.index < places.length) index = own.index;
      else if (typeof at === "number") {
        const picked = editor.isDestroyed ? null : editor.view.nodeDOM(at);
        index = picked instanceof HTMLElement ? places.findIndex(place => place === picked || picked.contains(place) || place.contains(picked)) : -1;
      }
      const none = !places.length && !editor.isDestroyed && chalkLeeTypesetNone(editor.view.dom as HTMLElement, kind, editor.state.doc);
      setShown(before => before.kind === kind && (!drawn && places.length < before.count || before.index === index && before.count === places.length && before.none === none)
        ? before : { kind, index, count: places.length, none });
    };
    show(false);
    // Blocks drawn anew by the step that changed them are still empty here, and on the paper a moment later.
    const timer = window.setTimeout(() => show(true), 60);
    return () => window.clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, kind, at, doc]);
  if (shown.none) return <ChalkLeeNoneInDocument />;
  if (!shown.count) return null;
  if (shown.count === 1) return <span className="chalklee-typeset-places"><span>1 处</span></span>;
  const step = (by: 1 | -1) => {
    const places = read();
    if (!places.length) return;
    const from = shown.index < 0 ? (by > 0 ? -1 : 0) : shown.index;
    const index = (from + by + places.length) % places.length;
    const place = places[index]!;
    place.scrollIntoView({ block: "center", inline: "nearest" });
    const next = chalkLeeTypesetPickAt(editor, place);
    if (next === null) return;
    stepped.current = { kind, at: next, index };
    setShown({ kind, index, count: places.length, none: false });
    onPick(next);
  };
  return <span className="chalklee-typeset-places">
    <span title={shown.index < 0 ? undefined : `第 ${shown.index + 1} 处，共 ${shown.count} 处`}>
      {shown.index < 0 ? `${shown.count} 处` : `${shown.index + 1} / ${shown.count}`}
    </span>
    <button type="button" aria-label="上一处" title="上一处" onClick={() => step(-1)}><ChevronUp size={16} aria-hidden="true" /></button>
    <button type="button" aria-label="下一处" title="下一处" onClick={() => step(1)}><ChevronDown size={16} aria-hidden="true" /></button>
  </span>;
}
