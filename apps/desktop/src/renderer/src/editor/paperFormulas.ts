import type { Editor } from "@tiptap/core";
import type { Node } from "@tiptap/pm/model";
import { renderChalkLeeMathMarkup } from "./mathMarkup";
import { yieldToEditorInput } from "./editing";

export type PaperFormulaDraws = Map<HTMLElement, () => void>;
const batches = new WeakMap<Editor, PaperFormulaDraws>();
const prepared = new WeakMap<Editor, Map<Node, HTMLElement>>();

/** Defer only formulas constructed in this synchronous mount. Input and any
 * other views must keep drawing normally while a background batch yields. */
export function collectPaperFormulas(editor: Editor, mount: (tasks: PaperFormulaDraws) => void) {
  const tasks: PaperFormulaDraws = new Map();
  const previous = batches.get(editor);
  batches.set(editor, tasks);
  try { mount(tasks); }
  finally {
    if (previous) batches.set(editor, previous);
    else batches.delete(editor);
  }
  return tasks.values();
}

export function drawPaperFormula(editor: Editor | undefined, host: HTMLElement, node: Node, latex: string) {
  const draw = () => {
    const cache = editor && prepared.get(editor);
    const glyphs = cache?.get(node);
    if (cache && glyphs) {
      cache.delete(node);
      host.replaceChildren(...glyphs.childNodes);
    } else host.innerHTML = latex.trim() ? renderChalkLeeMathMarkup(latex) : '<span class="chalklee-math-empty">空公式</span>';
    // Drawn whole again: the paper breaks it once more if it is still too wide for its line.
    host.removeAttribute("data-broken");
    for (const child of host.children) child.setAttribute("aria-hidden", "true");
  };
  const pending = editor && batches.get(editor);
  if (pending) pending.set(host, draw);
  else draw();
}

/** Retain at most one adjacent range. Nodes are immutable, and a glyph tree
 * belongs to just one mount, even for two occurrences of the same formula. */
export async function preparePaperFormulas(editor: Editor, doc: Node, from: number, to: number, current: () => boolean) {
  if (editor.isDestroyed || !current()) return;
  const earlier = prepared.get(editor);
  const cache = new Map<Node, HTMLElement>();
  prepared.set(editor, cache);
  let start = performance.now();
  for (let i = from; i < to && cache.size < 160; i++) {
    const nodes: Node[] = [];
    doc.child(i).descendants(node => {
      if ((node.type.name === "mathInline" || node.type.name === "blockMath") && String(node.attrs.latex ?? "").trim()) nodes.push(node);
    });
    for (const node of nodes) {
      if (cache.size >= 160) return;
      if (cache.has(node)) continue;
      if (performance.now() - start >= 2) {
        await yieldToEditorInput();
        if (!current() || editor.isDestroyed || prepared.get(editor) !== cache) return;
        start = performance.now();
      }
      const glyphs = earlier?.get(node) ?? document.createElement("span");
      if (!glyphs.hasChildNodes()) glyphs.innerHTML = renderChalkLeeMathMarkup(node.attrs.latex);
      cache.set(node, glyphs);
    }
  }
}
