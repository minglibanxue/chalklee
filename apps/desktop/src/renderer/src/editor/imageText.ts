import { chalkLeeSvgLabelValue, chalkLeeSvgTextRuns, type ChalkLeeSvgLabel } from "@chalklee/format";

export type ImageTextBox = { left: number; top: number; width: number; height: number };
export type ImageTextHit = { index: number; from: number; to: number };
export type ImageTextFind = { hits: ImageTextHit[]; current?: number };
export function imageTextFind(decorations: readonly { spec?: unknown }[]): ImageTextFind | undefined {
  for (const decoration of decorations) {
    const find = (decoration.spec as { imageFind?: ImageTextFind } | undefined)?.imageFind;
    if (find) return find;
  }
}
const ns = "http://www.w3.org/2000/svg";
const typeAttributes = ["x", "y", "dx", "dy", "rotate", "textLength", "lengthAdjust", "text-anchor",
  "dominant-baseline", "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "transform"];

/**
 * Measure just the lettering, on demand. The original SVG stays an image: never mount or import any
 * of its elements, styles or references. The measuring sheet uses fresh nodes with only geometry and lettering.
 * Coordinates as shares of the picture follow zoom, page width and resizing without a second measure.
 */
export function imageTextBoxes(source: string, labels: readonly ChalkLeeSvgLabel[], hits?: readonly ImageTextHit[]): Array<ImageTextBox | undefined> {
  const runs = chalkLeeSvgTextRuns(source);
  if (!runs.length || runs.length !== labels.length) return [];
  const root = new DOMParser().parseFromString(source, "image/svg+xml").documentElement;
  const view = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (root.localName !== "svg" || view?.length !== 4 || !view.every(Number.isFinite) || view[2] <= 0 || view[3] <= 0) return [];
  const sheet = document.createElementNS(ns, "svg");
  sheet.setAttribute("viewBox", view.join(" "));
  const scale = 1200 / Math.max(view[2], view[3]);
  Object.assign(sheet.style, { position: "fixed", visibility: "hidden", pointerEvents: "none", top: "0", left: "0",
    width: view[2] * scale + "px", height: view[3] * scale + "px", whiteSpace: "pre" });
  sheet.setAttribute("aria-hidden", "true");
  const originals = root.querySelectorAll("text");
  const groups = runs.some(run => run.math) ? root.querySelectorAll("g") : null;
  const probes: Array<SVGGraphicsElement | undefined> = [];
  const copyType = (from: Element, into: Element) => {
    for (const name of typeAttributes) {
      const value = from.getAttribute(name);
      if (value !== null) into.setAttribute(name, value);
    }
  };
  // A child picture can have its own origin, scale and crop. Share the
  // measuring containers between labels in the same picture.
  const containers = new Map<Element, SVGGraphicsElement>([[root, sheet]]);
  const clips = new Map<Element, SVGRectElement>();
  function container(original: Element) {
    const path: Element[] = [];
    let parent = original.parentElement;
    while (parent && !containers.has(parent)) {
      path.push(parent);
      parent = parent.parentElement;
    }
    let target = parent ? containers.get(parent)! : sheet;
    for (const from of path.reverse()) {
      const transform = from.getAttribute("transform");
      if (from.localName === "svg") {
        const viewport = document.createElementNS(ns, "svg");
        const clip = document.createElementNS(ns, "rect");
        for (const attr of ["x", "y", "width", "height", "transform", "viewBox", "preserveAspectRatio"]) {
          const value = from.getAttribute(attr) ?? (attr === "width" || attr === "height" ? "100%" : null);
          if (value === null) continue;
          viewport.setAttribute(attr, value);
          if (attr !== "viewBox" && attr !== "preserveAspectRatio") clip.setAttribute(attr, value);
        }
        // The SVG's own bounding box includes ink outside its viewport.
        if (from.getAttribute("overflow") !== "visible") {
          target.append(clip);
          clips.set(viewport, clip);
        }
        target.append(viewport);
        target = viewport;
      } else if (transform) {
        const group = document.createElementNS(ns, "g");
        group.setAttribute("transform", transform);
        target.append(group);
        target = group;
      }
      containers.set(from, target);
    }
    return target;
  }
  for (let i = 0; i < runs.length;) {
    const { element: index, math } = runs[i];
    const original = math ? groups?.[index] : originals[index];
    if (!original) return [];
    const group = container(original);
    if (math) {
      const frame = document.createElementNS(ns, "rect");
      frame.setAttribute("width", String(math.width));
      frame.setAttribute("height", String(math.above + math.below));
      frame.setAttribute("y", String(-math.above));
      probes[i++] = frame;
      group.append(frame);
      continue;
    }
    const text = document.createElementNS(ns, "text");
    copyType(original, text);
    const walker = original.ownerDocument.createTreeWalker(original, NodeFilter.SHOW_TEXT);
    for (let part = walker.nextNode(); part; part = walker.nextNode()) {
      if (!part.textContent?.trim()) continue;
      if (runs[i]?.element !== index || runs[i].math || runs[i].text.replace(/\r\n?/g, "\n") !== part.textContent) return [];
      const span = document.createElementNS(ns, "tspan");
      if (part.parentElement?.localName === "tspan") copyType(part.parentElement, span);
      // An erased label can be filled again at its original position.
      span.textContent = chalkLeeSvgLabelValue(labels[i]) || part.textContent;
      text.append(span);
      probes[i++] = span;
    }
    if (runs[i]?.element === index && !runs[i].math) return [];
    group.append(text);
  }
  document.body.append(sheet);
  try {
    const bounds = sheet.getBoundingClientRect();
    const crops = new Map([...clips].map(([node, clip]) => [node, clip.getBoundingClientRect()]));
    const relative = (probe?: SVGGraphicsElement, box = probe?.getBoundingClientRect()) => {
      if (!box?.width || !box.height || !bounds.width || !bounds.height) return;
      let { left, top, right, bottom } = box;
      for (let node: Element | null | undefined = probe?.parentElement; node && node !== sheet; node = node.parentElement) {
        const clip = crops.get(node);
        if (!clip) continue;
        left = Math.max(left, clip.left);
        top = Math.max(top, clip.top);
        right = Math.min(right, clip.right);
        bottom = Math.min(bottom, clip.bottom);
      }
      left = Math.max(0, (left - bounds.left) / bounds.width);
      top = Math.max(0, (top - bounds.top) / bounds.height);
      const width = Math.min(1, (right - bounds.left) / bounds.width) - left;
      const height = Math.min(1, (bottom - bounds.top) / bounds.height) - top;
      if (width > 0 && height > 0) return { left, top, width, height };
    };
    if (!hits) return probes.map(probe => relative(probe));
    const range = document.createRange();
    return hits.map(({ index, from, to }) => {
      if (runs[index]?.math) return relative(probes[index]);
      const text = probes[index]?.firstChild;
      if (!text || to > (text.textContent?.length ?? 0)) return;
      range.setStart(text, from);
      range.setEnd(text, to);
      return relative(probes[index], range.getBoundingClientRect());
    });
  } finally {
    sheet.remove();
  }
}

/** The smallest text box at the pointer wins when adjacent labels overlap a little. */
export function imageTextAt(boxes: Array<ImageTextBox | undefined>, x: number, y: number): number {
  let result = -1, area = Infinity;
  boxes.forEach((box, index) => {
    if (box && x >= box.left && x <= box.left + box.width && y >= box.top && y <= box.top + box.height
      && box.width * box.height < area) {
      result = index;
      area = box.width * box.height;
    }
  });
  return result;
}
