import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import type { Node as PaperNode } from "@tiptap/pm/model";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EQUALS_SIGNS } from "../../../shared/document/equalsAlign";
import { equalsMarks } from "./equalsAlignment";
import { chalkLeeElementScale } from "./viewport";

const shift = "--chalklee-equals-shift";

/** Find the glyph on the printed line. A sum's lower limit and the contents of a fraction are on other baselines. */
function signRect(line: HTMLElement) {
  const doc = line.ownerDocument;
  const walker = doc.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let remaining = Number(line.dataset.equalsSign);
  let nested: Range | undefined;
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const words = text.nodeValue ?? "";
    for (let index = 0; index < words.length; index++) {
      if (!EQUALS_SIGNS.has(words[index])) continue;
      const element = text.parentElement!;
      if (element.closest(".chalklee-math-tools, .chalklee-page-gap, .ProseMirror-widget")) continue;
      const inside = element.closest(".ML__msubsup, .ML__frac, .ML__sqrt, .ML__vlist, .ML__leftright");
      if (!inside && remaining-- > 0) continue;
      const range = doc.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + 1);
      if (!inside) return range.getBoundingClientRect();
      // An array opening with '=' is itself a step.
      nested ??= range;
    }
  }
  return nested?.getBoundingClientRect();
}

/** Each step still wraps and paginates as a separate paragraph. Only its extra margin is measured, never saved. */
export function fitChalkLeeEquals(content: HTMLElement, scale: number) {
  type Line = { element: HTMLElement; x: number; width: number; old: number };
  const changes: { element: HTMLElement; value: number }[] = [];
  let group: Line[] = [];
  const finish = () => {
    if (group.length < 2) return;
    const target = Math.max(...group.map(line => line.x));
    for (const { element, x, width, old } of group) {
      // Keep room for the result even when a long left side fills a narrow column.
      const value = Math.max(0, Math.min(target - x, width - x - 24));
      if (Math.abs(value - old) > .1) changes.push({ element, value });
    }
  };
  for (const element of content.querySelectorAll<HTMLElement>("[data-equals-sign]")) {
    if (element.hasAttribute("data-equals-head")) { finish(); group = []; }
    const box = element.getClientRects()[0];
    if (!box || !box.width || element.querySelector(".chalklee-inline-math-editing")) continue;
    const sign = signRect(element);
    if (!sign?.width) continue;
    const old = parseFloat(element.style.getPropertyValue(shift)) || 0;
    // Relative to the paragraph, so crossing a column or page does not move the target.
    group.push({ element, x: ((sign.left + sign.right) / 2 - box.left) / scale, width: box.width / scale + old, old });
  }
  finish();
  if (!changes.length) return false;
  const view = content.closest<HTMLElement & { editor?: Editor }>(".ProseMirror")?.editor?.view;
  const observer = (view as unknown as { domObserver?: { stop(): void; start(): void } } | undefined)?.domObserver;
  observer?.stop();
  try {
    for (const { element, value } of changes) element.style.setProperty(shift, `${value.toFixed(2)}px`);
  } finally { observer?.start(); }
  return true;
}

function decorations(doc: PaperNode) {
  const marks = equalsMarks(doc).map(({ from, to, head, nth }) =>
    Decoration.node(from, to, { "data-equals-sign": String(nth), ...(head ? { "data-equals-head": "" } : {}) }));
  return marks.length ? DecorationSet.create(doc, marks) : DecorationSet.empty;
}

const key = new PluginKey<DecorationSet>("chalkLeeEquals");
export function chalkLeeEqualsPlugin() {
  return new Plugin<DecorationSet>({
    key,
    state: {
      init: (_, state) => decorations(state.doc),
      apply: (transaction, previous) => transaction.docChanged ? decorations(transaction.doc) : previous
    },
    props: { decorations: state => key.getState(state) },
    view(view) {
      let frame = 0;
      const schedule = () => {
        if (frame || key.getState(view.state) === DecorationSet.empty) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const dom = view.dom;
          const scale = dom.closest(".chalklee-paper") ? chalkLeeElementScale(dom) : dom.offsetWidth && dom.getBoundingClientRect().width / dom.offsetWidth || 1;
          fitChalkLeeEquals(dom, scale);
        });
      };
      schedule();
      return {
        update(current, previous) { if (current.state.doc !== previous.doc) schedule(); },
        destroy() { cancelAnimationFrame(frame); }
      };
    }
  });
}

export const ChalkLeeEqualsExtension = Extension.create({
  name: "chalkLeeEquals",
  addProseMirrorPlugins: () => [chalkLeeEqualsPlugin()]
});
