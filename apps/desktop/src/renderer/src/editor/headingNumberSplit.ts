import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { PluginKey } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { chalkLeeHeadingTypedNumber } from "../../../shared/document/headingNumberParts";

/**
 * A heading in two parts: the words drawn apart as its number, and the rest. The teacher sets where the first part
 * ends (`numberLength`, in characters of its words), or that there is none (0); without either, a number typed at its
 * start is the first part.
 */
export function chalkLeeHeadingNumberPart(heading: ProseMirrorNode, set: unknown = heading.attrs.numberLength): { from: number; to: number } | null {
  const text = heading.textContent;
  if (set === 0) return null;
  if (typeof set === "number" && set > 0) {
    const head = text.slice(0, set);
    const from = head.length - head.trimStart().length, to = head.trimEnd().length;
    return to > from && text.slice(set).trim() ? { from, to } : null;
  }
  return chalkLeeHeadingTypedNumber(text);
}

/**
 * While a heading's type menu is open the caret is hidden: the paper shows where it was (`caret`), and, with a split
 * highlighted in the menu, the heading drawn as it would be (`length`, as `numberLength`).
 */
export type ChalkLeeHeadingSplitPreview = { at: number; caret: number; length?: number };
export const CHALKLEE_HEADING_NUMBERS = new PluginKey<{ preview: ChalkLeeHeadingSplitPreview | null }>("chalkleeHeadingNumbers");

export function chalkLeeShowHeadingSplit(view: EditorView, preview: ChalkLeeHeadingSplitPreview | null) {
  const shown = CHALKLEE_HEADING_NUMBERS.getState(view.state)?.preview ?? null;
  if (JSON.stringify(shown) === JSON.stringify(preview)) return;
  view.dispatch(view.state.tr.setMeta(CHALKLEE_HEADING_NUMBERS, preview).setMeta("addToHistory", false));
}

/** Where a character of a heading's words is, as a position inside the heading; null within an inline node's words. */
export function chalkLeeHeadingTextPosition(heading: ProseMirrorNode, offset: number): number | null {
  let seen = 0, at = 0;
  for (let index = 0; index < heading.childCount; index += 1) {
    const child = heading.child(index), length = child.isText ? child.text!.length : child.textContent.length;
    if (child.isText ? offset <= seen + length : offset === seen) return at + offset - seen;
    seen += length;
    at += child.nodeSize;
  }
  return offset === seen ? heading.content.size : null;
}

/** How many characters of a heading's words come before a position inside it. */
export function chalkLeeHeadingTextOffset(heading: ProseMirrorNode, position: number): number {
  let seen = 0, at = 0;
  for (let index = 0; index < heading.childCount && at < position; index += 1) {
    const child = heading.child(index);
    if (child.isText) seen += Math.min(child.text!.length, position - at);
    else if (position >= at + child.nodeSize) seen += child.textContent.length;
    at += child.nodeSize;
  }
  return seen;
}

const drawsApart = new Map<string, boolean>();

/** Whether a level's look draws a heading's number as a part of its own, so splitting a heading shows. */
export function chalkLeeHeadingLevelDrawsNumberApart(css: string | undefined, level: number): boolean {
  const key = `${level}\n${css ?? ""}`;
  let found = drawsApart.get(key);
  if (found === undefined) {
    found = new RegExp(`(?:^|[\\s,}])h${level}\\b[^{}]*\\.chalklee-heading-number`, "m").test(css ?? "");
    if (drawsApart.size > 50) drawsApart.clear();
    drawsApart.set(key, found);
  }
  return found;
}
