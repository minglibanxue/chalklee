import { imageSvgWithText } from "../../../shared/document/svgLabels";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type Selection } from "@tiptap/pm/state";
import type { ChalkLeeCropRect } from "./ChalkLeeImageCrop";
import { pictureBeforeAnswer } from "./answerBrackets";
import { blockInsertionLocationLabel, captureEditorBlockInsertionBookmark, resolveEditorBlockInsertionBookmark } from "./blockInsertion";
import { changeChalkLeeImageBackground, cropChalkLeeImageBytes, readChalkLeeImageFile, type ChalkLeeImageData } from "./imageFiles";
import type { ChalkLeeImageBackgroundRequest } from "./imagePairs";
import { pasteOverPicture } from "./imagePaste";
import { resolveChalkLeeLineInsertTarget, type ChalkLeeLineInsertTarget } from "./lineInsert";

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
    ...found.node.attrs, assetId, src: null, redraw: null, svgText: null, heightPt: null, ...(widthPt !== undefined ? { widthPt } : {})
  }));
  return true;
}

/** The kept part of a figure's picture, staying at the same scale on the page. */
export async function croppedFigure(node: ProseMirrorNode, bytes: Uint8Array, mediaType: string, rect: ChalkLeeCropRect): Promise<ChalkLeeImageData> {
  if (node.attrs.svgText && mediaType === "image/svg+xml") {
    bytes = new TextEncoder().encode(imageSvgWithText(new TextDecoder().decode(bytes), node.attrs.svgText));
  }
  const cropped = await cropChalkLeeImageBytes(bytes, mediaType, rect);
  const widthPt = node.attrs.widthPt == null ? undefined : Math.round(Number(node.attrs.widthPt) * rect.width * 10) / 10;
  return { fileName: String(node.attrs.alt ?? "裁剪的图片"), ...cropped, widthPt };
}

// One change of backgrounds at a time on each paper: a second would start from pictures the first is replacing.
const changingBackgrounds = new WeakSet<Editor>();
/** Pictures worked on together: decoding and encoding run beside the page, reading their pixels does not. */
const BACKGROUNDS_AT_ONCE = 3;

/**
 * Takes the white background from the figures named, or puts it back, as one undoable change. The paper can be edited
 * meanwhile: a figure deleted or given another picture by then is left alone. Size, layout and caption stay.
 */
export async function changeFigureBackgrounds(
  editor: Editor, { nodeIds, to, all }: ChalkLeeImageBackgroundRequest, pictureOf: (assetId: string) => { mediaType: string; data: Uint8Array } | undefined,
  addPicture: (image: ChalkLeeImageData) => string, notice: (message: string) => void
) {
  if (changingBackgrounds.has(editor) || editor.isDestroyed || !editor.isEditable) return;
  const ids = new Set(nodeIds), wanted = new Map<string, string>();
  const figures = (visit: (node: ProseMirrorNode, position: number) => void) => editor.state.doc.descendants((node, position) => {
    if ((node.type.name === "image" || node.type.name === "imageInline") && ids.has(node.attrs.id) && node.attrs.assetId && !node.attrs.redraw && !node.attrs.svgText) visit(node, position);
  });
  figures(node => wanted.set(String(node.attrs.id), String(node.attrs.assetId)));
  const assets = [...new Set(wanted.values())], changed = new Map<string, { image: ChalkLeeImageData; id?: string }>();
  let next = 0, done = 0, failed = 0;
  const doing = to === "clear" ? "去白底" : "加白底";
  changingBackgrounds.add(editor);
  try {
    await Promise.all(Array.from({ length: Math.min(BACKGROUNDS_AT_ONCE, assets.length) }, async () => {
      while (next < assets.length && !editor.isDestroyed) {
        const assetId = assets[next++], picture = pictureOf(assetId);
        try {
          if (!picture) throw new Error("找不到原图");
          const image = await changeChalkLeeImageBackground(picture.data, picture.mediaType, to);
          if (image) changed.set(assetId, { image: { fileName: "图片", ...image } });
        } catch { failed++; }
        done++;
        if (assets.length > 10 && done % 10 === 0 && done < assets.length && !editor.isDestroyed) notice(`正在${doing}，已处理 ${done} / ${assets.length} 张`);
      }
    }));
  } finally { changingBackgrounds.delete(editor); }
  if (editor.isDestroyed || !editor.isEditable) return;
  const transaction = closeHistory(editor.state.tr);
  let count = 0;
  figures((node, position) => {
    const assetId = String(node.attrs.assetId), made = wanted.get(String(node.attrs.id)) === assetId ? changed.get(assetId) : undefined;
    if (!made) return;
    // Pictures shown in several places go on sharing one.
    made.id ??= addPicture(made.image);
    // An attribute alone keeps the picture selected, with its toolbar open.
    transaction.setNodeAttribute(position, "assetId", made.id);
    count++;
  });
  if (count) {
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
  }
  const left = failed ? `，${failed} 张没有处理成功` : "";
  notice(count ? `${to === "clear" ? all ? `已去掉 ${count} 张图片的白底` : "已去掉白底" : all ? `已给 ${count} 张图片加上白底` : "已加上白底"}，可撤销${left}`
    : failed ? "图片处理失败，没有改动" : all ? to === "clear" ? "其他图片没有白底" : "其他图片都有底色" : to === "clear" ? "这张图片没有白底" : "这张图片已有底色");
}

/** Keep the exact character position while the picker or clipboard is reading the picture. */
export function captureFigureInsertion(editor: Editor, revision: number) {
  const { $to } = editor.state.selection;
  const text = $to.parent.isTextblock && $to.parent.canReplaceWith($to.index(), $to.index(), editor.schema.nodes.imageInline)
    ? { paragraph: $to.parent, start: $to.before(), offset: $to.parentOffset } : null;
  return { text, block: captureEditorBlockInsertionBookmark(editor, revision), small: caretInOption(editor) };
}

type FigureInsertion = ReturnType<typeof captureFigureInsertion>;

function paragraphPosition(doc: ProseMirrorNode, { paragraph, start }: NonNullable<FigureInsertion["text"]>) {
  // Earlier blocks may have moved. Never apply an old offset to rewritten text.
  if (start < doc.content.size && doc.nodeAt(start) === paragraph) return start;
  let found: number | undefined;
  doc.descendants((node, pos) => {
    if (node === paragraph || paragraph.attrs.id && node.attrs.id === paragraph.attrs.id && node.eq(paragraph)) found = pos;
    return !node.isTextblock;
  });
  return found;
}

/** A paste leaves the caret after the pictures. The insert command selects the last one for editing. */
export function insertFigures(
  editor: Editor, images: readonly ChalkLeeImageData[], addPicture: (image: ChalkLeeImageData) => string,
  target: FigureInsertion | "end", revision: number, { lineTarget, paste }: { lineTarget?: ChalkLeeLineInsertTarget; paste?: boolean } = {}
) {
  if (!images.length || editor.isDestroyed || !editor.isEditable) return false;
  const { doc, schema } = editor.state;
  const last = doc.lastChild;
  let pos = last?.type.name === "paragraph" && !last.content.size ? doc.content.size - last.nodeSize : doc.content.size;
  let location = "文档末尾";
  let inline = false;
  if (target !== "end") {
    const resolution = resolveEditorBlockInsertionBookmark(editor, target.block, revision);
    if (!resolution.ok) return false;
    location = blockInsertionLocationLabel(resolution.destination);
    pos = resolution.destination.position;
    if (lineTarget) {
      const line = resolveChalkLeeLineInsertTarget(doc, lineTarget);
      if (!line) return false;
      pos = line.paragraphFrom + 1;
      location = "当前行";
      inline = true;
    } else if (target.text) {
      const start = paragraphPosition(doc, target.text);
      if (start == null) return false;
      pos = start + 1 + target.text.offset;
      inline = true;
    }
  }
  if (inline) pos = pictureBeforeAnswer(editor.state, pos) ?? pos;
  const $at = doc.resolve(pos);
  const type = inline ? schema.nodes.imageInline : schema.nodes.paragraph;
  if (!$at.parent.canReplaceWith($at.index(), $at.index(), type)) return false;
  const pictures = images.map(image => schema.nodes.imageInline.create({
    id: `node_${crypto.randomUUID()}`, assetId: addPicture(image), alt: image.fileName,
    widthPt: image.widthPt ?? (target !== "end" && target.small ? 100 : 300), layout: "block"
  }));
  const tr = closeHistory(editor.state.tr);
  if (inline) {
    if (!$at.parent.content.size && $at.parent.type.name === "paragraph" && !$at.parent.attrs.textAlign)
      tr.setNodeAttribute($at.before(), "textAlign", "center");
    tr.insert(pos, pictures);
  } else {
    tr.insert(pos, schema.nodes.paragraph.create({ id: `node_${crypto.randomUUID()}`, textAlign: "center" }, pictures));
  }
  const end = pos + (inline ? 0 : 1) + pictures.length;
  if (paste) tr.setSelection(TextSelection.create(tr.doc, end)).setMeta("paste", true).setMeta("uiEvent", "paste");
  else tr.setSelection(NodeSelection.create(tr.doc, end - 1));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.dispatch(closeHistory(editor.state.tr));
  editor.view.focus();
  return paste ? `已在${location}粘贴图片` : `已在${location}插入图片，并已选中`;
}

// Repeated paste events can arrive at the same caret before the first
// bitmap has decoded. Process them in order, with one undo step per paste.
const pendingPastes = new WeakMap<Editor, { doc: ProseMirrorNode; selection: Selection; batches: File[][] }>();

export async function pasteFigureFiles(
  editor: Editor, files: File[], addPicture: (image: ChalkLeeImageData) => string,
  revision: { current: number }, notice: (message: string) => void
) {
  if (!files.length || editor.isDestroyed || !editor.isEditable) return;
  const { doc, selection } = editor.state;
  const pending = pendingPastes.get(editor);
  if (pending?.doc === doc && pending.selection.eq(selection)) {
    pending.batches.push(files);
    return;
  }
  const queue = { doc, selection, batches: [files] };
  pendingPastes.set(editor, queue);
  try {
    while (queue.batches.length) {
      const batch = queue.batches.shift()!;
      const target = captureFigureInsertion(editor, revision.current);
      const selected = queue.selection;
      const replacing = batch.length === 1 && selected instanceof NodeSelection &&
        ["image", "imageInline"].includes(selected.node.type.name) ? selected.node : null;
      const images = await Promise.all(batch.map(file => readChalkLeeImageFile(file, target.small ? 100 : 300)));
      if (editor.isDestroyed || !editor.isEditable) return;
      let message: string | false = false;
      if (replacing) {
        const found = figurePosition(editor.state.doc, replacing.attrs.id);
        if (found?.node.eq(replacing)) {
          const tr = closeHistory(editor.state.tr).setMeta("paste", true).setMeta("uiEvent", "paste");
          editor.view.dispatch(pasteOverPicture(tr, found.position, found.node, { assetId: addPicture(images[0]) }).scrollIntoView());
          editor.view.dispatch(closeHistory(editor.state.tr));
          message = "已替换图片，大小和排版保持不变，可撤销";
        }
      } else {
        message = insertFigures(editor, images, addPicture, target, revision.current, { paste: true });
      }
      notice(message || "图片未插入，原光标位置已失效，请重新选择位置后再试");
      if (!message) return;
      queue.doc = editor.state.doc;
      queue.selection = editor.state.selection;
    }
  } catch (error) {
    notice(`图片粘贴失败，${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (pendingPastes.get(editor) === queue) pendingPastes.delete(editor);
  }
}

/** Whether the caret is in an option, where a pasted picture goes in small. */
function caretInOption(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 0; depth--) if ($from.node(depth).type.name === "option") return true;
  return false;
}
