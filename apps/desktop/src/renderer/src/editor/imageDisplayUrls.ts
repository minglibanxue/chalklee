import { imageSvgWithText } from "../../../shared/document/svgLabels";
import { createContext } from "react";
import { chalkLeeGraphicPicture, type ChalkLeeSvgLabel } from "@chalklee/format";
import { Extension, type Editor } from "@tiptap/core";
import { DOMSerializer, type Fragment, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { chalkLeeClipboardAttributes, type ChalkLeePasteDocument } from "./clipboardAttributes";
import { imageFromDataUrl } from "./imageFiles";

/** False where a picture's bytes cannot change, as on a question library card: no crop or replace there. */
export const ChalkLeeImagePictureEditingContext = createContext(true);

export type ChalkLeeImageAsset = { mediaType: string; data: Uint8Array };
type ReadImageAsset = (id: string) => ChalkLeeImageAsset | undefined;

type PictureSize = { width: number; height: number };

/** Only use unambiguous intrinsic sizes. Let the browser handle orientation
 * metadata, unfamiliar encodings and incomplete headers. */
function pictureSize({ data, mediaType }: ChalkLeeImageAsset): PictureSize | undefined {
  const bytes = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (mediaType === "image/png" && data.length >= 57 && bytes.getUint32(0) === 0x89504e47
    && bytes.getUint32(4) === 0x0d0a1a0a && bytes.getUint32(8) === 13 && bytes.getUint32(12) === 0x49484452) {
    const width = bytes.getUint32(16), height = bytes.getUint32(20);
    if (!width || !height || width > 65535 || height > 65535) return;
    let pixels = false;
    for (let at = 33; at + 12 <= data.length;) {
      const length = bytes.getUint32(at), type = bytes.getUint32(at + 4);
      if (at + length + 12 > data.length || type === 0x65584966) return; // eXIf
      if (type === 0x49444154 && length) pixels = true; // IDAT
      if (type === 0x49454e44) return pixels && !length ? { width, height } : undefined; // IEND
      at += 12 + length;
    }
  }
  if (mediaType === "image/jpeg" && data[0] === 0xff && data[1] === 0xd8) {
    let size: PictureSize | undefined;
    for (let at = 2; at + 4 <= data.length && data[at] === 0xff;) {
      const marker = data[at + 1], length = bytes.getUint16(at + 2);
      if (length < 2 || at + 2 + length > data.length || marker === 0xe1) return; // APP1 can rotate the image
      if (marker === 0xda) return size; // start of scan
      if (marker >= 0xc0 && marker <= 0xc2 && length >= 11) {
        const width = bytes.getUint16(at + 7), height = bytes.getUint16(at + 5);
        if (width && height) size = { width, height };
      }
      at += 2 + length;
    }
  }
}

// Measurement views share the paper's React tree. Keep their short-lived
// object URLs separate from images used by the editor, printing and redraws.
type MeasuredImage = { url: string; users: number };
const measuring = new WeakMap<Editor, { urls: Set<string>; shared?: Map<string, MeasuredImage>; print: boolean }>();

export function trackMeasurementImages(editor: Editor, mode: "viewport" | "pagination" | "print" = "viewport") {
  if (measuring.has(editor)) return;
  const urls = new Set<string>();
  const shared = mode === "viewport" ? undefined : new Map<string, MeasuredImage>();
  measuring.set(editor, { urls, shared, print: mode === "print" });
  editor.on("destroy", () => {
    for (const url of urls) URL.revokeObjectURL(url);
    shared?.clear();
    urls.clear();
    measuring.delete(editor);
  });
}

/** A repeated header is cloned into other pages and can outlive the range
 * that measured it. Images in ordinary table rows belong to the range. */
function rangeImage(editor: Editor, position: () => number | undefined) {
  const pos = position(), doc = editor.state.doc;
  if (pos == null || pos < 0 || pos >= doc.content.size) return false;
  const at = doc.resolve(pos);
  for (let depth = at.depth; depth > 0; depth--) {
    if (at.node(depth).type.name !== "table") continue;
    const row = at.node(depth + 1);
    if (row?.type.name !== "tableRow" || row.attrs.repeatAsHeader) return false;
  }
  return true;
}

export function imageAssetDataUrl(asset: ChalkLeeImageAsset) {
  return `data:${asset.mediaType};base64,${base64(asset.data)}`;
}

export function base64(data: Uint8Array) {
  const nativeEncode = (data as Uint8Array & { toBase64?: () => string }).toBase64;
  if (nativeEncode) return nativeEncode.call(data);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < data.length; offset += chunkSize) {
    binary += String.fromCharCode(...data.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

/** Share short DOM URLs. Archived images can use their verified bytes directly. */
export function createChalkLeeImageDisplayUrls(readAsset?: ReadImageAsset) {
  const urls = new Map<string, string>();
  const assets = new Map<string, string>();
  // Keep only the intrinsic proportions when a measurement view releases its URL.
  // A remounted, width-only image can reserve its height before the first paint.
  const sizes = new Map<string, PictureSize>();
  function open(asset: ChalkLeeImageAsset | undefined) {
    return asset && URL.createObjectURL(new Blob([asset.data as BlobPart], { type: asset.mediaType }));
  }
  function originalSvg(id: string) {
    const asset = readAsset?.(id);
    return asset?.mediaType === "image/svg+xml" ? new TextDecoder().decode(asset.data) : undefined;
  }
  return {
    originalSvg,
    /** Unchanged drawings share their ordinary asset URL. Only placements with edits need their own picture. */
    textPicture(id: string, labels: readonly ChalkLeeSvgLabel[]) {
      const original = originalSvg(id);
      if (!original) return;
      try {
        const edited = imageSvgWithText(original, labels);
        if (edited !== original) return chalkLeeGraphicPicture(edited);
      } catch { /* Keep the original visible if a drawing and its labels no longer agree. */ }
    },
    rememberRatio(id: string, image: HTMLImageElement) {
      if (image.naturalWidth && image.naturalHeight) sizes.set(id, { width: image.naturalWidth, height: image.naturalHeight });
    },
    ratio(id: string) {
      const size = sizes.get(id);
      return size && `auto ${size.width} / ${size.height}`;
    },
    paginationRatio(editor: Editor, id: string, position: () => number | undefined) {
      const pending = measuring.get(editor);
      if (!pending?.shared || pending.print || !rangeImage(editor, position)) return;
      let size = sizes.get(id);
      if (!size) {
        const asset = readAsset?.(id);
        if (!asset) return;
        size = pictureSize(asset);
        if (!size) return;
        sizes.set(id, size);
      }
      return `${size.width} / ${size.height}`;
    },
    measureAsset(editor: Editor, id: string, position: () => number | undefined) {
      const pending = measuring.get(editor);
      if (!pending || assets.has(id) || !rangeImage(editor, position)) return;
      const { urls, shared } = pending;
      let image = shared?.get(id);
      if (!image) {
        const url = open(readAsset?.(id));
        if (!url) return;
        urls.add(url);
        image = { url, users: 0 };
        shared?.set(id, image);
      }
      const entry = image;
      entry.users++;
      let held = true;
      const revoke = () => {
        if (entry.users || !urls.delete(entry.url)) return;
        shared?.delete(id);
        URL.revokeObjectURL(entry.url);
      };
      return { url: entry.url, release() {
        if (!held) return;
        held = false;
        // The print snapshot keeps earlier ranges until the dialog closes.
        if (--entry.users || pending.print) return;
        // React detaches the old range before attaching the next. Let an
        // overlapping range take over the decoded image in that same commit.
        if (shared) queueMicrotask(revoke);
        else revoke();
      } };
    },
    getAsset(id: string) {
      const cached = assets.get(id);
      if (cached) return cached;
      const url = open(readAsset?.(id));
      if (url) assets.set(id, url);
      return url;
    },
    get(source: string) {
      const cached = urls.get(source);
      if (cached) return cached;
      const picture = imageFromDataUrl(source);
      if (!picture) return source;
      const url = URL.createObjectURL(new Blob([picture.data], { type: picture.mediaType }));
      urls.set(source, url);
      return url;
    },
    clear() {
      for (const url of assets.values()) URL.revokeObjectURL(url);
      for (const url of urls.values()) URL.revokeObjectURL(url);
      assets.clear();
      urls.clear();
      sizes.clear();
    }
  };
}

/** Embed actual image bytes when copying or dragging content out of the editor. */
export function createChalkLeeImageClipboardSerializer(schema: Schema, readAsset: ReadImageAsset, serializer = DOMSerializer.fromSchema(schema)): DOMSerializer {
  return new class extends DOMSerializer {
    serializeFragment(fragment: Fragment, options?: { document?: Document }, target?: HTMLElement | DocumentFragment) {
      const result = serializer.serializeFragment(fragment, options, target);
      const sources = new Map<string, string>();
      for (const image of result.querySelectorAll("[data-chalklee-image][data-asset-id] > img:not([src])")) {
        const container = image.parentElement!;
        const id = container.getAttribute("data-asset-id")!;
        let source = sources.get(id);
        if (!source) {
          const asset = readAsset(id);
          if (!asset) continue;
          source = imageAssetDataUrl(asset);
          sources.set(id, source);
        }
        // HTML readers show the edited copy. A paste into another paper brings the reusable original too.
        const labels = container.getAttribute("data-image-text");
        const asset = labels && !container.hasAttribute("data-image-redraw") ? readAsset(id) : undefined;
        if (asset?.mediaType === "image/svg+xml") {
          const original = new TextDecoder().decode(asset.data);
          const edited = imageSvgWithText(original, JSON.parse(labels!));
          if (edited !== original) {
            container.setAttribute("data-image-original", source);
            source = imageAssetDataUrl({ data: new TextEncoder().encode(edited), mediaType: asset.mediaType });
          }
        }
        image.setAttribute("src", source);
      }
      return result;
    }
  }(serializer.nodes, serializer.marks);
}

/** What copying takes along that the HTML of the paper does not show: the pictures' bytes, and all a question holds. */
export function chalkLeeClipboardExtension(readAsset: ReadImageAsset, into: ChalkLeePasteDocument) {
  return Extension.create({
    name: "chalkLeeClipboard",
    // Ahead of the tables, which write the clipboard themselves when cells are cut.
    priority: 2_000,
    addProseMirrorPlugins() {
      const { schema } = this.editor, { serializer, ...props } = chalkLeeClipboardAttributes(this.editor, schema, into);
      return [new Plugin({ props: { ...props, clipboardSerializer: createChalkLeeImageClipboardSerializer(schema, readAsset, serializer) } })];
    }
  });
}

export const ChalkLeeImageDisplayContext = createContext<ReturnType<typeof createChalkLeeImageDisplayUrls> | null>(null);
