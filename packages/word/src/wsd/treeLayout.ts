import { paperScale } from "./metrics";
import { treeGeometry, type TreeLabel } from "./treeGeometry";

const math = "http://www.w3.org/1998/Math/MathML";
const svgNS = "http://www.w3.org/2000/svg";

interface MeasuredTree {
  slot: MathMLElement;
  layout: ReturnType<typeof treeGeometry>;
  color: string;
}

function label(node: MathMLElement): TreeLabel {
  // A zero-width strut exposes the axis of the line even if part of
  // the label extends far above or below it.
  const marker = document.createElementNS(math, "mspace");
  marker.setAttribute("height", ".3em");
  node.appendChild(marker);
  const box = node.getBoundingClientRect();
  const axis = marker.getBoundingClientRect().top - box.top;
  marker.remove();
  const branch = node.querySelector("[data-ee-root]");
  let link: number | undefined;
  if (branch) {
    const x = branch.getBoundingClientRect().left - box.left;
    const root = branch.getAttribute("data-ee-root");
    link = root === "previous" ? x / 2 : x + Number(root);
  }
  return { width: box.width, height: box.height, axis: Math.max(0, Math.min(box.height, axis)), link };
}

function placeTree(el: MathMLElement): MeasuredTree | undefined {
  const flags = Number(el.getAttribute("data-ee-tree"));
  const style = getComputedStyle(el), em = parseFloat(style.fontSize), color = style.color;
  const gap = Number(el.getAttribute("data-ee-sibling-gap")) * paperScale;
  const parent = el.querySelector<MathMLElement>("[data-ee-parent]");
  const children = Array.from(el.querySelectorAll<MathMLElement>("[data-ee-child]"));
  if (!children.length || !em || (flags >> 12) === 2 && !parent) return;
  const layout = treeGeometry(flags, em, gap, children.map(label), parent ? label(parent) : undefined);
  const slot = document.createElementNS(math, "mpadded");
  const height = Math.min(layout.height, layout.axis + .3 * em);
  slot.setAttribute("width", layout.width + "px");
  slot.setAttribute("height", height + "px");
  slot.setAttribute("depth", layout.height - height + "px");
  slot.setAttribute("data-ee-root", String(layout.link ?? "previous"));
  slot.style.position = "relative";
  const place = (node: MathMLElement, { x, y }: { x: number; y: number }) => {
    node.removeAttribute("data-ee-parent");
    node.removeAttribute("data-ee-child");
    Object.assign(node.style, { position: "absolute", display: "block math", left: x + "px", top: y + "px", width: "max-content" });
    slot.appendChild(node);
  };
  if (parent) place(parent, layout.root);
  children.forEach((node, i) => place(node, layout.children[i]));
  el.replaceWith(slot);
  return { slot, layout, color };
}

/** Size descendants before their parents. Reuse the measured geometry
 * for the line overlay after all ancestors have reached their final size. */
export function layoutTrees(flow: HTMLElement) {
  const formulas = new Map<HTMLElement, MeasuredTree[]>();
  for (const el of Array.from(flow.querySelectorAll<MathMLElement>("[data-ee-tree]")).reverse()) {
    const span = el.closest("math")?.parentElement;
    if (!span) continue;
    const trees = formulas.get(span) ?? [];
    if (!trees.length) Object.assign(span.style, { position: "relative", display: "inline-block", textIndent: "0" });
    const tree = placeTree(el);
    if (!tree) continue;
    trees.push(tree);
    formulas.set(span, trees);
  }
  for (const [span, trees] of formulas) {
    const box = span.getBoundingClientRect();
    if (!box.width || !box.height) continue;
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    svg.setAttribute("aria-hidden", "true");
    Object.assign(svg.style, { position: "absolute", inset: "0", width: "100%", height: "100%", pointerEvents: "none" });
    for (const { slot, layout, color } of trees) {
      const rect = slot.getBoundingClientRect();
      const group = document.createElementNS(svgNS, "g");
      group.setAttribute("transform", `translate(${rect.left - box.left} ${rect.top - box.top})`);
      const path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", layout.strokes);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", color);
      path.setAttribute("stroke-width", String(layout.weight));
      group.append(path);
      if (layout.tips) {
        const tips = document.createElementNS(svgNS, "path");
        tips.setAttribute("d", layout.tips);
        tips.setAttribute("fill", color);
        group.append(tips);
      }
      svg.append(group);
    }
    span.append(svg);
  }
}
