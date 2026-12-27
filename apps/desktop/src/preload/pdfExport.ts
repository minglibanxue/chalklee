import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("readChalkLeePreviewChunk", (id: number, offset: number, length: number): Promise<ArrayBuffer> =>
  ipcRenderer.invoke(`chalklee:preview-input:${id}`, offset, length));
