import type { ChalkLeePictureAnchor } from "@chalklee/format";
import type { CSSProperties } from "react";
import type { ChalkLeeImageAlign, ChalkLeeImageLayout } from "./imageLayout";

export type ImagePlacement = {
  layout: "block" | "wrap-left" | "wrap-right";
  textAlign: ChalkLeeImageAlign;
  insetPt: number;
  offsetYPt: number;
  /** Wrapped beside whatever is there, past its own region if need be: see `freeFloat`. */
  free?: boolean;
  anchor?: ChalkLeePictureAnchor;
  student?: boolean;
  /** The preview's visual insertion point, independent of where the picture is stored. */
  slot?: number;
  /** Preview order when several floats start at the same position. */
  slotOrder?: number;
  /** Unscaled drop coordinate while the sheets reflow. Never stored in the document. */
  paperTop?: number;
  /** Free, and drawn from the top of the question before its own: see `besideQuestionId`. */
  besideQuestionId?: string;
};

type Dimensions = { id?: unknown; widthPt?: number; heightPt?: number; spaceBeforePt?: number; spaceAfterPt?: number; insetPt?: number; offsetYPt?: number; freeFloat?: boolean | null; pictureAnchor?: ChalkLeePictureAnchor | null; layout?: string | null };

/** How far down a picture stands, kept within one page. */
const imageDrop = (attrs: Dimensions) => `min(${attrs.offsetYPt}pt, max(0pt, var(--chalklee-page-content-height, 10000pt) - ${(attrs.heightPt || 0) + 12}pt))`;

/** A picture free to reach past its region is a float of its own. */
export const chalkLeeFreeFloat = (attrs: Dimensions) => Boolean(attrs.freeFloat && String(attrs.layout ?? "").startsWith("wrap-"));

/**
 * The holder of a picture free to reach past its region. Its distance down is an empty float before the picture, as
 * wide as nothing: a margin on the picture would also narrow the options and frames above it, as their boxes keep clear
 * of a float's whole margin. `data-image-free` names the side the holder floats on.
 */
export function chalkLeeImageHolderAttributes(attrs: Dimensions): Record<string, string> {
  const free = chalkLeeFreeFloat(attrs), side = attrs.layout === "wrap-left" ? "left" : "right";
  return {
    "data-image-free": free ? side : "false",
    style: free && attrs.offsetYPt ? `--chalklee-image-drop: ${imageDrop(attrs)}` : ""
  };
}

/** The preview and the saved picture use the same box. Keep the image in the flow even
 * at a custom position, so the following question clears its whole height. */
export function imageBoxStyle(attrs: Dimensions, layout: ChalkLeeImageLayout, alignment: ChalkLeeImageAlign): CSSProperties {
  const wrap = layout.startsWith("wrap-");
  const inset = layout !== "inline" && alignment !== "center" ? attrs.insetPt || 0 : 0;
  // When a narrower column or a resize leaves less room, take it from the inset first.
  const limit = wrap ? "78%" : "100%";
  const maxWidth = wrap ? "55%" : "100%";
  const available = attrs.widthPt ? `max(0pt, ${limit} - min(${maxWidth}, ${attrs.widthPt}pt))` : "50%";
  const gap = inset ? `min(${inset}pt, ${available})` : "0pt";
  const free = wrap && attrs.freeFloat;
  const top = layout !== "inline" && attrs.offsetYPt && !free ? imageDrop(attrs) : "0pt";
  const left = alignment === "left", right = alignment === "right";
  return {
    width: "fit-content", textAlign: alignment,
    maxWidth: inset && !attrs.widthPt ? `min(${maxWidth}, ${limit} - ${gap})` : maxWidth,
    marginLeft: left ? gap : wrap ? "12pt" : "auto",
    marginRight: right ? gap : wrap ? "12pt" : "auto",
    marginTop: wrap ? top : attrs.offsetYPt ? `calc(${top} + ${attrs.spaceBeforePt || 0}pt)`
      : attrs.spaceBeforePt == null ? undefined : `${attrs.spaceBeforePt}pt`,
    // Match the anchored slot while a pasted picture is still in its source block.
    marginBottom: free && attrs.pictureAnchor ? "0pt" : wrap ? "6pt" : attrs.spaceAfterPt == null ? undefined : `${attrs.spaceAfterPt}pt`,
    // Only the part beside the picture excludes text. Full lines fit above it.
    shapeOutside: wrap && attrs.offsetYPt && !free ? `inset(${top} 0 0 0) margin-box` : undefined
  };
}

/** The same box for a picture with an alignment of its own: `data-image-align` holds it over the document's CSS. */
export const ownImageBox = (box: CSSProperties) => ({ "--chalklee-image-left": String(box.marginLeft), "--chalklee-image-right": String(box.marginRight) });

/** Where a picture is seen to stand across its line: by its place between the line's edges, or null when it fills them. */
export function shownImageAlign(figure: HTMLElement, scale: number): ChalkLeeImageAlign | null {
  const line = figure.closest<HTMLElement>("p") ?? figure.parentElement;
  if (!line) return null;
  const box = figure.querySelector("img")?.getBoundingClientRect() ?? figure.getBoundingClientRect(), edge = line.getBoundingClientRect(), style = getComputedStyle(line);
  const left = box.left - edge.left - (parseFloat(style.paddingLeft) || 0) * scale, right = edge.right - (parseFloat(style.paddingRight) || 0) * scale - box.right;
  if (Math.max(left, right) < 6) return null;
  return Math.abs(left - right) < 6 ? "center" : left < right ? "left" : "right";
}

export type DragPicture = {
  width: number; height: number;
  /** Fractional grab point survives a change of available width. */
  grabX?: number; grabY?: number;
};

// The top edge is a larger target than the incidental guides from other pictures.
export const IMAGE_EDGE_SNAP = 10;

const snap = (value: number, targets: number[]) => {
  let distance = 5, best = value;
  for (const target of targets) {
    const delta = Math.abs(value - target);
    if (delta < distance) { best = target; distance = delta; }
  }
  return best;
};

/** Pointer and snap distances are screen pixels. Only the final offsets use paper points. */
export function placeImageAt(
  x: number, y: number, size: DragPicture, column: { left: number; right: number }, top: number,
  wrap: boolean, scale: number, pageHeight: number, nearby: DOMRect[]
) {
  const span = column.right - column.left;
  const width = Math.min(size.width, span * (wrap ? .55 : 1)), height = size.height * width / size.width;
  const end = column.right - width, middle = (column.left + end) / 2;
  const across = [column.left, middle, end], down: number[] = [];
  for (const other of nearby) {
    across.push(other.left, other.right - width, (other.left + other.right - width) / 2);
    down.push(other.top, other.bottom - height);
  }
  const left = Math.max(column.left, Math.min(end, snap(x - width * (size.grabX ?? .5), across)));
  const maxOffset = Math.max(0, (pageHeight - 16) * scale - height);
  const desiredTop = y - height * (size.grabY ?? .5);
  const offset = desiredTop <= top + IMAGE_EDGE_SNAP ? 0 : Math.min(maxOffset, snap(desiredTop, down) - top);
  const side = left < middle ? "left" : "right";
  const textAlign = !wrap && left === middle ? "center" : side;
  const points = (px: number) => Math.round(px * 75 / scale) / 100;
  const placement: ImagePlacement = {
    layout: wrap ? `wrap-${side}` : "block", textAlign,
    insetPt: textAlign === "center" ? 0 : points(Math.min(left - column.left, end - left)),
    offsetYPt: points(offset)
  };
  return { placement, box: { left, top: top + offset, width, height } };
}
