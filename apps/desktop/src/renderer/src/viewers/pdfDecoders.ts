/**
 * Hands pdf.js the OpenJPEG module it decodes JPEG 2000 images with. Scanned books (ABBYY FineReader and the
 * like) store every page image that way; without the module pdf.js draws those pages blank and conversion
 * receives white pages. The bytes are inlined so they load the same from the dev server and from the
 * packaged app's file:// page, and only when a document actually has such an image.
 */
class BundledWasmFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    if (filename !== "openjpeg.wasm") throw new Error(`${filename} is not bundled`);
    const { default: dataUrl } = await import("pdfjs-dist/wasm/openjpeg.wasm?url&inline");
    return new Uint8Array(await (await fetch(dataUrl)).arrayBuffer());
  }
}

/** Spread into every `getDocument` call. */
export const PDF_DECODERS = { WasmFactory: BundledWasmFactory };
