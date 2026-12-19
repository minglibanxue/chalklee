import { createContext } from "react";
import { Extension, type Editor } from "@tiptap/core";
import { DOMSerializer, type Fragment, type Schema } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { chalkLeeClipboardAttributes } from "./clipboardAttributes";

const imageDataPrefix = /^data:(image\/[\w.+-]+);base64,/i;
const fromBase64 = (Uint8Array as typeof Uint8Array & { fromBase64?(value: string): Uint8Array<ArrayBuffer> }).fromBase64;

/** False where a picture's bytes cannot change, as on a question library card: no crop or replace there. */
export const ChalkLeeImagePictureEditingContext = createContext(true);

export type ChalkLeeImageAsset = { mediaType: string; data: Uint8Array };
type ReadImageAsset = (id: string) => ChalkLeeImageAsset | undefined;

// Measurement views share the paper's React tree. Keep their short-lived
// object URLs separate from images used by the editor, printing and redraws.
const measuring = new WeakMap<Editor, Set<string>>();

export function trackMeasurementImages(editor: Editor) {
  const urls = new Set<string>();
  measuring.set(editor, urls);
  editor.on("destroy", () => {
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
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
  function open(id: string) {
    const asset = readAsset?.(id);
    return asset && URL.createObjectURL(new Blob([asset.data as BlobPart], { type: asset.mediaType }));
  }
  return {
    measureAsset(editor: Editor, id: string, position: () => number | undefined) {
      const pending = measuring.get(editor);
      if (!pending || assets.has(id)) return;
      // A repeated header clones its images and can outlive this batch.
      const pos = position();
      if (pos == null || pos < 0 || pos >= editor.state.doc.content.size) return;
      const at = editor.state.doc.resolve(pos);
      for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === "table") return;
      const url = open(id);
      if (!url) return;
      pending.add(url);
      return { url, release() { if (pending.delete(url)) URL.revokeObjectURL(url); } };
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
      const prefix = imageDataPrefix.exec(source);
      if (!prefix) return source;
      try {
        const encoded = source.slice(prefix[0].length);
        const bytes = fromBase64 ? fromBase64(encoded) : Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: prefix[1] }));
        urls.set(source, url);
        return url;
      } catch { return source; }
    },
    clear() {
      for (const url of assets.values()) URL.revokeObjectURL(url);
      for (const url of urls.values()) URL.revokeObjectURL(url);
      assets.clear();
      urls.clear();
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
        const id = image.parentElement!.getAttribute("data-asset-id")!;
        let source = sources.get(id);
        if (!source) {
          const asset = readAsset(id);
          if (!asset) continue;
          source = imageAssetDataUrl(asset);
          sources.set(id, source);
        }
        image.setAttribute("src", source);
      }
      return result;
    }
  }(serializer.nodes, serializer.marks);
}

/** What copying takes along that the HTML of the paper does not show: the pictures' bytes, and all a question holds. */
export function chalkLeeClipboardExtension(readAsset: ReadImageAsset) {
  return Extension.create({
    name: "chalkLeeClipboard",
    // Ahead of the tables, which write the clipboard themselves when cells are cut.
    priority: 2_000,
    addProseMirrorPlugins() {
      const { schema } = this.editor, { serializer, ...props } = chalkLeeClipboardAttributes(this.editor, schema);
      return [new Plugin({ props: { ...props, clipboardSerializer: createChalkLeeImageClipboardSerializer(schema, readAsset, serializer) } })];
    }
  });
}

export const ChalkLeeImageDisplayContext = createContext<ReturnType<typeof createChalkLeeImageDisplayUrls> | null>(null);
