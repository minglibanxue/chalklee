import { parseWsd } from "./wsd/document";
import { parseWord } from "./parse";

self.onmessage = async (event: MessageEvent<ArrayBuffer | { wsd: ArrayBuffer }>) => {
  try {
    const document = "wsd" in event.data ? parseWsd(new Uint8Array(event.data.wsd)) : await parseWord(new Uint8Array(event.data));
    const transfers = [...new Set(document.assets.map(a => a.bytes.buffer as ArrayBuffer))];
    self.postMessage({ ok: true, document }, { transfer: transfers });
  } catch (error) { self.postMessage({ ok: false, message: error instanceof Error ? error.message : "Word 解析失败。" }); }
};
