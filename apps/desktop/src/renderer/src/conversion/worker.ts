import { pdfPageCounts, prepareImport } from "./prepareImport";
import type { FetchRemoteImage } from "../../../shared/markdown/remoteImages";
import type { ReadLocalImage } from "../../../shared/markdown/localImages";
import { renderPdfFigures } from "./pdfFigures";

/** Web-address pictures are downloaded by the main process: a page's images have no CORS grant to read. */
const fetchRemoteImage: FetchRemoteImage = async url => {
  try {
    const result = await window.chalkLee.fetchRemoteImage(url);
    return result.ok ? { mediaType: result.mediaType, bytes: new Uint8Array(result.data) } : { error: result.reason };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "网络图片下载失败。" };
  }
};

/** A picture a Markdown names beside itself is read by the main process, which knows where the workspace ends. */
const localImageReader = (sourcePath: string): ReadLocalImage => async path => {
  try {
    const result = await window.chalkLee.readLocalImage(sourcePath, path);
    return result.ok ? { mediaType: result.mediaType, bytes: new Uint8Array(result.data) } : { error: result.reason };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "本地图片读取失败。" };
  }
};

export function startConversionWorker() {  const running = new Map<string, AbortController>();
  window.chalkLee.onConversionPreparation(async request => {
    if ("cancel" in request) { running.get(request.requestId)?.abort(); return; }
    const controller = new AbortController();
    running.set(request.requestId, controller);
    try {
      if ("pages" in request) {
        window.chalkLee.reportConversionPreparation({ requestId: request.requestId, pageCounts: await pdfPageCounts(request.pages, controller.signal) });
        return;
      }
      if ("figures" in request) {
        const figures = await renderPdfFigures(request.figures.data, request.figures.regions, controller.signal);
        window.chalkLee.reportConversionPreparation({ requestId: request.requestId, figures });
        return;
      }
      const input = await prepareImport(request.sourcePath, request.data, controller.signal,
        message => window.chalkLee.reportConversionPreparation({ requestId: request.requestId, message }), request.companions, request.part, request.joined, request.splitRules, fetchRemoteImage, localImageReader(request.sourcePath));
      window.chalkLee.reportConversionPreparation({ requestId: request.requestId, input });
    } catch (error) {
      window.chalkLee.reportConversionPreparation({ requestId: request.requestId, error: error instanceof Error ? error.message : "原稿处理失败。" });
    } finally { running.delete(request.requestId); }
  });
  window.chalkLee.conversionPreparationReady();
}
