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

// Measurement views share the paper's React tree. Keep their short-lived
// object URLs separate from images used by the editor, printing and redraws.
type MeasuredImage = { url: string; users: number };
const measuring = new WeakMap<Editor, { urls: Set<string>; shared?: Map<string, MeasuredImage> }>();

export function trackMeasurementImages(editor: Editor, mode: "viewport" | "pagination" = "viewport") {
  const urls = new Set<string>();
  const shared = mode === "pagination" ? new Map<string, MeasuredImage>() : undefined;
  measuring.set(editor, { urls, shared });
  editor.on("destroy", () => {
    for (const url of urls) URL.revokeObjectURL(url);
    shared?.clear();
    urls.clear();
    measuring.delete(editor);
  });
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
  const ratios = new Map<string, string>();
  function open(id: string) {
    const asset = readAsset?.(id);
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
      if (image.naturalWidth && image.naturalHeight) ratios.set(id, `auto ${image.naturalWidth} / ${image.naturalHeight}`);
    },
    ratio(id: string) { return ratios.get(id); },
    measureAsset(editor: Editor, id: string, position: () => number | undefined) {
      const pending = measuring.get(editor);
      if (!pending || assets.has(id)) return;
      // A repeated header clones its images and can outlive this batch.
      const pos = position();
      if (pos == null || pos < 0 || pos >= editor.state.doc.content.size) return;
      const at = editor.state.doc.resolve(pos);
      for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === "table") return;
      const { urls, shared } = pending;
      let image = shared?.get(id);
      if (!image) {
        const url = open(id);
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
        if (--entry.users) return;
        // React detaches the old range before attaching the next. Let an
        // overlapping range take over the decoded image in that same commit.
        if (shared) queueMicrotask(revoke);
        else revoke();
      } };
    },
    getAsset(id: string) {
      const cached = assets.get(id);
      if (cached) return cached;
      const url = open(id);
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
      ratios.clear();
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
