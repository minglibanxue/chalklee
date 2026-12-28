import { ipcRenderer, type IpcRendererEvent } from "electron";
import { webcrypto } from "node:crypto";
import { keptPngHashes, restoreKeptPngs } from "./conversion/compactPictures";
import { conversionWork } from "./conversion/conversionWork";
import { takeCropPlaces } from "./conversion/sharpFigures";
import { WORK_READY, WORK_REPLY, WORK_RUN, withoutSent, type WorkReply, type WorkRequest } from "./conversion/workTransport";

// Runs in the hidden window `conversionWorkWindow.ts` opens, not in the main process. A window with no page in it has no
// random IDs or digests of its own; Node's are the main process's.
Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
ipcRenderer.on(WORK_RUN, async (_event: IpcRendererEvent, { id, name, args, keptPngs }: WorkRequest) => {
  if (keptPngs) restoreKeptPngs(keptPngs);
  let reply: WorkReply;
  try { reply = { id, value: withoutSent(await (conversionWork[name] as (...args: unknown[]) => unknown)(...args), args) }; }
  catch (error) { reply = { id, error: error instanceof Error ? { name: error.name, message: error.message } : { name: "Error", message: String(error) } }; }
  if (name === "compactPictures") reply.keptPngs = keptPngHashes();
  // Where the figures cut here are on their pages: the main process draws them again when the paper is saved.
  ipcRenderer.send(WORK_REPLY, { ...reply, crops: takeCropPlaces() });
});
ipcRenderer.send(WORK_READY);
