import JSZip from "jszip";

/** Compress long papers away from input and scrolling. A short-lived worker retains no paper between saves. */
export async function compressLargeDocumentEntry(path: string, text: string, date: Date) {
  if (text.length < 256 * 1024 || typeof Worker === "undefined") return;
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL("./documentCompression.worker.ts", import.meta.url), { type: "module" });
    const active = worker;
    const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
      active.onmessage = ({ data }) => data instanceof ArrayBuffer ? resolve(data) : reject(new Error(String(data)));
      active.onerror = reject;
      active.onmessageerror = reject;
      active.postMessage({ path, text, date });
    });
    const zip = await JSZip.loadAsync(bytes);
    return zip.file(path) ?? undefined;
  } catch {
    // The ordinary archive writer can still save if a worker fails to start or compress.
    return undefined;
  } finally {
    worker?.terminate();
  }
}
