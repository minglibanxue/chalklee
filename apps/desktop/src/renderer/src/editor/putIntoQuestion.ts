import type { EditorView } from "@tiptap/pm/view";

/** 放进题目 asked for beside `anchor`: for the words selected, or for the answer waiting under the line `waiting`. */
export const CHALKLEE_PUT_EVENT = "chalklee:put-into-question";
export interface ChalkLeePutRequest { anchor: { left: number; top: number; bottom: number }; waiting?: string }

export function openChalkLeePut(view: EditorView, anchor: Element, waiting?: string) {
  const { left, top, bottom } = anchor.getBoundingClientRect();
  view.dom.dispatchEvent(new CustomEvent<ChalkLeePutRequest>(CHALKLEE_PUT_EVENT, { detail: { anchor: { left, top, bottom }, waiting } }));
}
