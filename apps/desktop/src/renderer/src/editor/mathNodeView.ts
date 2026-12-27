import type { NodeViewRendererProps } from "@tiptap/core";
import type { NodeView } from "@tiptap/pm/view";
import { requestChalkLeeMathEdit, type ChalkLeeMathCaret } from "./mathEditing";
import { bindPaperToolHole } from "./floatingBarPlacement";
import { bindPaperToolScale } from "./viewport";
import { drawPaperFormula } from "./paperFormulas";
import { standingFormulaAlign } from "../../../shared/document/mathLatex";

const SVG = "http://www.w3.org/2000/svg";
// lucide "trash-2", the icon other things on the paper are deleted with.
const TRASH = ["M3 6h18", "M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6", "M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2", "M10 11v6", "M14 11v6"];

function trashIcon() {
  const svg = document.createElementNS(SVG, "svg");
  for (const [name, value] of Object.entries({
    width: "15", height: "15", viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.9",
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true"
  })) svg.setAttribute(name, value);
  for (const d of TRASH) {
    const path = document.createElementNS(SVG, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The formula is static on the paper; it is written in its place once clicked or asked for. */
export function chalkLeeMathNodeView({ editor, node, getPos }: NodeViewRendererProps): NodeView {
  if (!(editor as typeof editor & { contentComponent?: unknown }).contentComponent) {
    return { dom: document.createElement(node.type.name === "mathInline" ? "span" : "div") };
  }
  return mathView(node, editor, caret => {
    const position = getPos();
    if (typeof position !== "number") return;
    editor.commands.setNodeSelection(position);
    requestChalkLeeMathEdit(editor, { kind: "edit", position, ...(caret ? { caret } : {}) });
  }, () => {
    const position = getPos();
    if (typeof position === "number") editor.chain().focus().setNodeSelection(position).deleteSelection().run();
  });
}

export function readOnlyMathView(node: NodeViewRendererProps["node"]): NodeView {
  return mathView(node);
}

function mathView(node: NodeViewRendererProps["node"], editor?: NodeViewRendererProps["editor"], edit?: (caret?: ChalkLeeMathCaret) => void, remove?: () => void): NodeView {
  const inline = node.type.name === "mathInline";
  const tag = inline ? "span" : "div";
  const dom = document.createElement(tag);
  // Keep an outer box for editor selection and the formula's existing line metrics.
  dom.className = `node-${node.type.name}`;
  const formula = document.createElement(tag);
  formula.className = `chalklee-math-node ${inline ? "inline" : "block"}`;
  formula.setAttribute(inline ? "data-chalklee-inline-math" : "data-chalklee-block-math", "");
  formula.style.whiteSpace = "normal";
  formula.setAttribute("role", "group");
  const render = document.createElement("span");
  render.className = "chalklee-math-render";
  render.setAttribute("role", "math");
  formula.append(render);
  dom.append(formula);

  const updateLayout = () => {
    if (node.attrs.id == null) delete formula.dataset.nodeId;
    else formula.dataset.nodeId = String(node.attrs.id);
    if (!inline) formula.style.textAlign = standingFormulaAlign(node.attrs);
  };
  const updateFormula = () => {
    const latex = String(node.attrs.latex ?? "");
    const label = latex || "空公式";
    formula.setAttribute("aria-label", `公式：${label}`);
    render.setAttribute("aria-label", label);
    drawPaperFormula(editor, render, node, latex);
  };
  updateLayout();
  updateFormula();

  if (!edit) return { dom, ignoreMutation: () => true };
  formula.setAttribute("aria-keyshortcuts", "Enter F2");
  formula.title = "点击编辑公式";
  // A plain click writes in the formula (inlineMathEditing.ts), selecting it on the way from the press: it shows no
  // outline or buttons until the click is over and has not opened it. Dragged from the press, the formula opens at
  // once with what is dragged over selected, as in the field. One selected before the press is dragged away instead.
  formula.addEventListener("mousedown", event => {
    if (!(event instanceof MouseEvent) || event.button !== 0 || event.detail > 1 || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || !editor?.isEditable) return;
    const from = { x: event.clientX, y: event.clientY };
    const selected = formula.classList.contains("selected");
    formula.classList.add("is-pressed");
    const press = new AbortController();
    const over = () => {
      press.abort();
      window.requestAnimationFrame(() => formula.classList.remove("is-pressed"));
    };
    window.addEventListener("mouseup", over, { signal: press.signal });
    window.addEventListener("dragstart", over, { signal: press.signal });
    if (selected) return;
    window.addEventListener("mousemove", move => {
      if (!(move.buttons & 1)) { over(); return; }
      // Further than the editor takes for a click.
      if (Math.abs(move.clientX - from.x) <= 4 && Math.abs(move.clientY - from.y) <= 4) return;
      over();
      edit({ x: move.clientX, y: move.clientY, from });
    }, { signal: press.signal });
  });
  formula.addEventListener("dblclick", event => {
    event.preventDefault();
    event.stopPropagation();
    edit();
  });

  let tools: HTMLSpanElement | undefined;
  const toolButton = (label: string, run: () => void) => {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.addEventListener("click", event => {
      event.stopPropagation();
      run();
    });
    return button;
  };
  let unbind: (() => void) | undefined;
  return {
    dom,
    update(next) {
      if (next.type !== node.type) return false;
      const latexChanged = next.attrs.latex !== node.attrs.latex;
      const layoutChanged = next.attrs.id !== node.attrs.id || next.attrs.textAlign !== node.attrs.textAlign;
      node = next;
      if (layoutChanged || latexChanged) updateLayout();
      if (latexChanged) updateFormula();
      return true;
    },
    selectNode() {
      dom.classList.add("ProseMirror-selectednode");
      formula.classList.add("selected");
      if (tools) return;
      tools = document.createElement("span");
      tools.className = "chalklee-math-tools";
      tools.setAttribute("contenteditable", "false");
      tools.setAttribute("role", "toolbar");
      tools.setAttribute("aria-label", "公式操作");
      tools.addEventListener("mousedown", event => {
        event.preventDefault();
        event.stopPropagation();
      });
      const write = toolButton("编辑公式", edit);
      write.textContent = "编辑";
      tools.append(write);
      if (remove) {
        const trash = toolButton("删除公式", remove);
        trash.className = "danger";
        trash.title = "删除公式（可撤销）";
        trash.append(trashIcon());
        const preview = (on: boolean) => () => formula.classList.toggle("is-delete-preview", on);
        for (const name of ["mouseenter", "focus"]) trash.addEventListener(name, preview(true));
        for (const name of ["mouseleave", "blur"]) trash.addEventListener(name, preview(false));
        tools.append(trash);
      }
      formula.append(tools);
      const paper = editor?.view.dom.closest<HTMLElement>(".chalklee-paper");
      const unbindScale = bindPaperToolScale(tools, editor);
      const unbindHole = paper ? bindPaperToolHole(paper, tools) : undefined;
      unbind = () => { unbindScale?.(); unbindHole?.(); };
    },
    deselectNode() {
      dom.classList.remove("ProseMirror-selectednode");
      formula.classList.remove("selected", "is-delete-preview", "is-pressed");
      unbind?.();
      unbind = undefined;
      tools?.remove();
      tools = undefined;
    },
    destroy() { unbind?.(); },
    stopEvent: event => Boolean(tools?.contains(event.target as globalThis.Node)),
    // The formula is atomic; its rendered glyphs and buttons never become document content.
    ignoreMutation: () => true
  };
}
