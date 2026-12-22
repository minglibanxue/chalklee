import type { ImagePlacement } from "./imagePlacement";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, type EditorState } from "@tiptap/pm/state";

export type ChalkLeeImageSize = { widthPt: number; heightPt: number };
export type ChalkLeeImageResizeHandle = "nw" | "ne" | "sw" | "se";
export type ChalkLeeImageResizeGeometry = ChalkLeeImageSize & {
  scale: number;
  maxWidthPt: number;
  maxHeightPt: number;
  alignment: "left" | "center" | "right";
};

/** The toolbar displays millimetres. Accept a unit when a width is pasted. */
export function typedPictureWidth(text: string): number | null {
  const match = /^(\d+(?:\.\d+)?|\.\d+)\s*(mm|毫米|cm|厘米|pt|磅)?$/i.exec(text.normalize("NFKC").trim());
  if (!match) return null;
  const unit = match[2]?.toLowerCase();
  const points = Number(match[1]) * (unit === "pt" || unit === "磅" ? 1 : unit === "cm" || unit === "厘米" ? 72 / 2.54 : 72 / 25.4);
  return Number.isFinite(points) && points > 0 ? points : null;
}

/** A free picture resizes about the opposite corner. The moving corner can reach the
 * paper edge without pushing the fixed one or changing the aspect ratio. */
export function anchoredResize(size: ChalkLeeImageResizeGeometry, handle: ChalkLeeImageResizeHandle,
  room: { left: number; top: number; right: number; bottom: number }) {
  const west = handle.endsWith("w"), north = handle.startsWith("n");
  return {
    ...size, alignment: west ? "right" as const : "left" as const,
    maxWidthPt: Math.min(size.maxWidthPt, size.widthPt + Math.max(0, west ? room.left : room.right) * .75 / size.scale),
    maxHeightPt: Math.min(size.maxHeightPt, size.heightPt + Math.max(0, north ? room.top : room.bottom) * .75 / size.scale)
  };
}

/** Use the displayed ratio, including imported images with explicit dimensions. */
export function constrainChalkLeeImageSize(size: ChalkLeeImageResizeGeometry, widthPt: number): ChalkLeeImageSize {
  const ratio = size.widthPt / size.heightPt;
  const maximum = Math.max(.1, Math.min(size.maxWidthPt, size.maxHeightPt * ratio));
  const minimum = Math.min(maximum, 24);
  const width = Math.min(maximum, Math.max(minimum, widthPt));
  return { widthPt: Math.round(width * 100) / 100, heightPt: Math.round(width / ratio * 100) / 100 };
}

export function resizeChalkLeeImage(size: ChalkLeeImageResizeGeometry, handle: ChalkLeeImageResizeHandle, dx: number, dy: number): ChalkLeeImageSize {
  const pxToPt = .75 / size.scale;
  const horizontal = dx * (handle.endsWith("w") ? -1 : 1) * pxToPt * (size.alignment === "center" ? 2 : 1);
  const vertical = dy * (handle.startsWith("n") ? -1 : 1) * pxToPt * size.widthPt / size.heightPt;
  const delta = Math.abs(horizontal) >= Math.abs(vertical) ? horizontal : vertical;
  return constrainChalkLeeImageSize(size, size.widthPt + delta);
}

/** The whole gesture is one history event, targeting the original image. */
export function chalkLeeImageSizeTransaction(state: EditorState, position: number, size: ChalkLeeImageSize, placement?: ImagePlacement) {
  const node = state.doc.nodeAt(position);
  if (!node || !["image", "imageInline"].includes(node.type.name) || !Number.isFinite(size.widthPt) || !Number.isFinite(size.heightPt)
    || size.widthPt <= 0 || size.heightPt <= 0) return null;
  if (node.attrs.widthPt === size.widthPt && node.attrs.heightPt === size.heightPt) return null;
  const moved = placement?.anchor && node.attrs.pictureAnchor
    ? placement.student ? { studentAnchor: placement.anchor } : {
      pictureAnchor: placement.anchor, layout: placement.layout, textAlign: placement.textAlign,
      insetPt: placement.insetPt || null, offsetYPt: placement.offsetYPt || null
    } : {};
  const transaction = closeHistory(state.tr).setNodeMarkup(position, undefined, { ...node.attrs, ...size, ...moved });
  return transaction.setSelection(NodeSelection.create(transaction.doc, position));
}
