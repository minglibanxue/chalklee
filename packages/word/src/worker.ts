import { parseWsd } from "./wsd/document";
import { parseWord } from "./parse";
import { sendPreview } from "./previewTransfer";

self.onmessage = async (event: MessageEvent<ArrayBuffer | { wsd: ArrayBuffer }>) => {
  try {
    const document = "wsd" in event.data ? parseWsd(new Uint8Array(event.data.wsd)) : await parseWord(new Uint8Array(event.data));
    sendPreview(document, (reply, transfer) => self.postMessage(reply, { transfer }));
  } catch (error) { self.postMessage({ ok: false, message: error instanceof Error ? error.message : "Word 解析失败。" }); }
};
