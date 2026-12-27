import type { DocumentRanges } from "../contracts";

/** Keep single IPC messages small even when a PDF requests several contiguous pages. */
export const DOCUMENT_RANGE_BYTES = 4 * 1024 * 1024;

export type ReadRange = (path: string, fingerprint: string, offset: number, length: number) => Promise<ArrayBuffer>;

export function readDocumentRange(read: ReadRange, path: string, file: DocumentRanges, begin: number, end: number, signal?: AbortSignal) {
  return readByteRanges((offset, length) => read(path, file.fingerprint, offset, length), begin, end, signal);
}

export async function readByteRanges(read: (offset: number, length: number) => Promise<ArrayBuffer>, begin: number, end: number, signal?: AbortSignal) {
  const result = end - begin > DOCUMENT_RANGE_BYTES ? new Uint8Array(end - begin) : undefined;
  for (let offset = begin; offset < end; offset += DOCUMENT_RANGE_BYTES) {
    signal?.throwIfAborted();
    const length = Math.min(DOCUMENT_RANGE_BYTES, end - offset);
    const chunk = await read(offset, length);
    if (chunk.byteLength !== length) throw new Error("未能完整读取文档，请重新打开。");
    if (!result) return chunk;
    result.set(new Uint8Array(chunk), offset - begin);
  }
  return result?.buffer ?? new ArrayBuffer(0);
}
