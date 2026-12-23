import type { WordBlock, WordDocument } from "./model";

export type PreviewReply =
  | { offset: number; blocks: WordBlock[] }
  | { ok: true; document: WordDocument; counts?: number[] }
  | { ok: false; message: string };

/** Cloning a single large tree of equations blocks the receiving UI thread.
 * Transfer the image buffers once and send long bodies in ordered messages.
 * Only the final message can complete the document. */
export function sendPreview(document: WordDocument, post: (reply: PreviewReply, transfer: ArrayBuffer[]) => void) {
  const buffers = [...new Set(document.assets.map(a => a.bytes.buffer as ArrayBuffer))];
  if (document.format !== "wsd" || document.sections.reduce((n, s) => n + s.blocks.length, 0) <= 1024) {
    post({ ok: true, document }, buffers);
    return;
  }
  const counts = document.sections.map(s => s.blocks.length);
  const blocks = document.sections.flatMap(s => s.blocks);
  const batch = 384;
  for (let offset = 0; offset < blocks.length; offset += batch) {
    post({ offset, blocks: blocks.slice(offset, offset + batch) }, []);
  }
  const sections = document.sections.map(s => ({ ...s, blocks: [] }));
  post({ ok: true, document: { ...document, sections }, counts }, buffers);
}
