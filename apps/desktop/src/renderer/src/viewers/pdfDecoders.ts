/**
 * Data pdf.js needs from outside its own code to read some PDFs. Each piece is inlined in its own chunk, so it
 * loads the same from the dev server and from the packaged app's file:// page, and only when a document needs it.
 */

const bytesOf = async (dataUrl: string) => new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());

/**
 * The OpenJPEG module pdf.js decodes JPEG 2000 images with. Scanned books (ABBYY FineReader and the like) store
 * every page image that way; without it pdf.js draws those pages blank and conversion receives white pages.
 */
class BundledWasmFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    if (filename !== "openjpeg.wasm") throw new Error(`${filename} is not bundled`);
    return bytesOf((await import("pdfjs-dist/wasm/openjpeg.wasm?url&inline")).default);
  }
}

/**
 * pdf.js's packed character maps. Chinese PDFs that leave SimSun and the like unembedded encode their text with
 * predefined maps such as UniGB-UCS2-H or GBK-EUC-H; without them that text is neither drawn nor extracted.
 * The glob reaches pdfjs-dist through the workspace's hoisted node_modules.
 */
const CMAPS = import.meta.glob<string>("../../../../../../node_modules/pdfjs-dist/cmaps/*.bcmap", {
  query: "?url&inline",
  import: "default",
  exhaustive: true
});
const cMapLoaders = new Map(Object.entries(CMAPS).map(([file, load]) => [file.slice(file.lastIndexOf("/") + 1, -".bcmap".length), load]));

class BundledCMapReaderFactory {
  async fetch({ name }: { name: string }): Promise<{ cMapData: Uint8Array; isCompressed: boolean }> {
    const load = cMapLoaders.get(name);
    if (!load) throw new Error(`CMap ${name} is not bundled`);
    return { cMapData: await bytesOf(await load()), isCompressed: true };
  }
}

/** Spread into every `getDocument` call. */
export const PDF_DECODERS = { WasmFactory: BundledWasmFactory, CMapReaderFactory: BundledCMapReaderFactory };
