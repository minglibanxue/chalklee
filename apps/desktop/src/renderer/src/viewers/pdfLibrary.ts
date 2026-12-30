// Decide once, before the compatibility build can install its own polyfills.
const legacyPdf = !("withResolvers" in Promise) || !("any" in AbortSignal)
  || !("transferToFixedLength" in ArrayBuffer.prototype);

export const loadPdfCore = () => legacyPdf ? import("pdfjs-dist/legacy/build/pdf.mjs") : import("pdfjs-dist");

// Static imports inside each entry let Vite fetch the core and viewer in parallel.
// The viewer needs the matching core to be evaluated first.
export const loadPdfViewer = () => legacyPdf ? import("./LegacyPdfViewer") : import("./StandardPdfViewer");

export async function loadPdfForSplit() {
  const [pdf, worker] = await Promise.all([loadPdfCore(), legacyPdf
    ? import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")
    : import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc ||= worker.default;
  return pdf;
}
