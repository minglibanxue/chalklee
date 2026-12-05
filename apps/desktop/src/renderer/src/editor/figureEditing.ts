import type { Editor, JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { ChalkLeeCropRect } from "./ChalkLeeImageCrop";
import { cropChalkLeeImageBytes, type ChalkLeeImageData } from "./imageFiles";

/** Where a figure is on the paper, by its node id. */
export function figurePosition(doc: ProseMirrorNode, nodeId: string): { node: ProseMirrorNode; position: number } | null {
  let found: { node: ProseMirrorNode; position: number } | null = null;
  doc.descendants((node, position) => {
    if (found) return false;
    if ((node.type.name === "image" || node.type.name === "imageInline") && node.attrs.id === nodeId) found = { node, position };
    return !found;
  });
  return found;
}

/**
 * Puts another picture in a figure: its size (unless `widthPt` says otherwise), layout and caption stay, and a redrawing
 * of the old picture goes. False when the figure is gone.
 */
export function replaceFigureAsset(editor: Editor, nodeId: string, assetId: string, widthPt?: number): boolean {
  const found = figurePosition(editor.state.doc, nodeId);
  if (!found) return false;
  editor.view.dispatch(editor.state.tr.setNodeMarkup(found.position, undefined, {
    ...found.node.attrs, assetId, src: null, redraw: null, heightPt: null, ...(widthPt !== undefined ? { widthPt } : {})
  }));
  return true;
}

/** The kept part of a figure's picture, staying at the same scale on the page. */
export async function croppedFigure(node: ProseMirrorNode, bytes: Uint8Array, mediaType: string, rect: ChalkLeeCropRect): Promise<ChalkLeeImageData> {
  const cropped = await cropChalkLeeImageBytes(bytes, mediaType, rect);
  const widthPt = node.attrs.widthPt == null ? undefined : Math.round(Number(node.attrs.widthPt) * rect.width * 10) / 10;
  return { fileName: String(node.attrs.alt ?? "裁剪的图片"), ...cropped, widthPt };
}

/** A figure for a new picture, centred on its own line. */
export function newFigure(assetId: string, image: ChalkLeeImageData): JSONContent {
  return { type: "image", attrs: { id: `node_${crypto.randomUUID()}`, assetId, alt: image.fileName, widthPt: image.widthPt ?? 300, textAlign: "center" } };
}

/** Whether the caret is in an option, where a pasted picture goes in small. */
export function caretInOption(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 0; depth--) if ($from.node(depth).type.name === "option") return true;
  return false;
}
