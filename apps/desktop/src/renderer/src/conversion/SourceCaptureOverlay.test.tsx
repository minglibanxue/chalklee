import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceCaptureOverlay } from "./SourceCaptureOverlay";
import type { ImageCaptureTarget, PreviewController, SourceCapturedImage } from "../viewers/types";

let host: HTMLElement;
let root: Root;

function baseController(overrides: Partial<PreviewController> = {}): PreviewController {
  return {
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    beginZoomGesture: vi.fn(),
    setZoom: vi.fn(),
    endZoomGesture: vi.fn(),
    fitWidth: vi.fn(),
    goToPage: vi.fn(),
    goToOutline: vi.fn(),
    ...overrides
  };
}

function fakePng(clippedRect = { left: 120, top: 140, width: 100, height: 80 }): SourceCapturedImage {
  return {
    data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    mediaType: "image/png",
    widthPt: 150,
    fileName: "原稿第1页截图.png",
    clippedRect
  };
}

function pointerEvent(type: string, clientX: number, clientY: number) {
  const event = new window.Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(event, {
    button: { value: 0 },
    pointerId: { value: 1 },
    clientX: { value: clientX },
    clientY: { value: clientY }
  });
  return event;
}

function keyEvent(key: string) {
  const event = new window.Event("keydown", { bubbles: true, cancelable: true }) as KeyboardEvent;
  Object.defineProperty(event, "key", { value: key });
  return event;
}

function dragOverlay(overlay: HTMLElement, x1: number, y1: number, x2: number, y2: number) {
  act(() => { overlay.dispatchEvent(pointerEvent("pointerdown", x1, y1)); });
  act(() => { overlay.dispatchEvent(pointerEvent("pointermove", x2, y2)); });
  act(() => { overlay.dispatchEvent(pointerEvent("pointerup", x2, y2)); });
}

beforeEach(() => {
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  window.requestAnimationFrame = ((callback: FrameRequestCallback) => setTimeout(() => callback(0), 0) as unknown as number) as typeof window.requestAnimationFrame;
  (window.HTMLElement.prototype as unknown as { setPointerCapture?: () => void }).setPointerCapture = vi.fn();
  (window.HTMLElement.prototype as unknown as { focus?: () => void }).focus = vi.fn();
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.getElementById("root")!;
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SourceCaptureOverlay", () => {
  it("draws a box, allows Enter to replace the selected figure, and closes", async () => {
    const captured = fakePng();
    const captureRect = vi.fn(async () => captured);
    const applyCapturedImage = vi.fn(() => true);
    const onClose = vi.fn();
    const onNotice = vi.fn();
    const sourceController = baseController({ captureRect, captureNeedsCleanViewport: false });
    const documentController = baseController({
      imageCaptureTarget: (): ImageCaptureTarget => ({ mode: "replace", label: "替换所选图片" }),
      applyCapturedImage
    });

    act(() => {
      root.render(
        <SourceCaptureOverlay
          sourceController={sourceController}
          documentController={documentController}
          onClose={onClose}
          onNotice={onNotice}
        />
      );
    });
    const overlay = host.querySelector<HTMLElement>(".source-capture-overlay")!;
    overlay.getBoundingClientRect = () => ({
      left: 100, top: 100, right: 540, bottom: 700, width: 440, height: 600, x: 100, y: 100, toJSON: () => ({})
    });

    expect(host.querySelector(".source-capture-hint")?.textContent).toContain("拖动框选");
    dragOverlay(overlay, 120, 140, 220, 220);

    const primary = host.querySelector<HTMLButtonElement>(".source-capture-bar button.primary")!;
    expect(primary.textContent).toBe("替换所选图片");
    expect(host.querySelectorAll(".source-capture-handle").length).toBe(8);

    await act(async () => {
      window.dispatchEvent(keyEvent("Enter"));
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(captureRect).toHaveBeenCalledWith({ left: 120, top: 140, width: 100, height: 80 });
    expect(applyCapturedImage).toHaveBeenCalledWith(captured, "replace");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers to make the material and questions framed on a PDF one question, and does so on Enter", async () => {
    const parts = [{ page: 2, box: [100, 200, 800, 300] as [number, number, number, number] }];
    const sourceRectParts = vi.fn(() => parts);
    const captureRect = vi.fn(async () => fakePng());
    const sourceMergeOffer = vi.fn(() => ({ names: "材料和第 7–11 题" }));
    const mergeSourceQuestions = vi.fn(() => true);
    const onClose = vi.fn();
    act(() => {
      root.render(
        <SourceCaptureOverlay
          sourceController={baseController({ captureRect, sourceRectParts })}
          documentController={baseController({ imageCaptureTarget: (): ImageCaptureTarget => ({ mode: "insert", label: "插入到光标处" }), sourceMergeOffer, mergeSourceQuestions })}
          sourceId="original"
          onClose={onClose}
          onNotice={vi.fn()}
        />
      );
    });
    const overlay = host.querySelector<HTMLElement>(".source-capture-overlay")!;
    overlay.getBoundingClientRect = () => ({
      left: 100, top: 100, right: 540, bottom: 700, width: 440, height: 600, x: 100, y: 100, toJSON: () => ({})
    });
    expect(host.querySelector(".source-capture-hint")?.textContent).toContain("一道题");
    dragOverlay(overlay, 120, 140, 420, 520);

    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".source-capture-bar button")];
    expect(buttons.map(button => button.textContent)).toEqual(["合成一道题", "插入截图", "复制", "去白边", "取消"]);
    expect(buttons[0].className).toBe("primary");
    expect(buttons[0].title).toContain("材料和第 7–11 题");
    expect(sourceRectParts).toHaveBeenCalledWith({ left: 120, top: 140, width: 300, height: 380 });
    expect(sourceMergeOffer).toHaveBeenCalledWith(parts, "original");

    await act(async () => {
      window.dispatchEvent(keyEvent("Enter"));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(mergeSourceQuestions).toHaveBeenCalledWith(parts, "original");
    expect(captureRect).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers ChalkLee AI for what the document lacks, saying where it goes, and hands it the framed picture", async () => {
    const parts = [{ page: 2, box: [60, 460, 420, 150] as [number, number, number, number] }];
    const captured = await fakePng();
    const captureRect = vi.fn(async () => captured);
    const sourceRecognizeOffer = vi.fn(() => ({ place: "第 6 题后面" }));
    const recognizeSourceCapture = vi.fn(() => true);
    const onClose = vi.fn();
    act(() => {
      root.render(
        <SourceCaptureOverlay
          sourceController={baseController({ captureRect, sourceRectParts: () => parts })}
          documentController={baseController({ imageCaptureTarget: (): ImageCaptureTarget => ({ mode: "copy", label: "复制" }), sourceMergeOffer: () => null, sourceRecognizeOffer, recognizeSourceCapture })}
          sourceId="original"
          onClose={onClose}
          onNotice={vi.fn()}
        />
      );
    });
    const overlay = host.querySelector<HTMLElement>(".source-capture-overlay")!;
    overlay.getBoundingClientRect = () => ({
      left: 100, top: 100, right: 540, bottom: 700, width: 440, height: 600, x: 100, y: 100, toJSON: () => ({})
    });
    dragOverlay(overlay, 120, 140, 420, 520);
    const buttons = [...host.querySelectorAll<HTMLButtonElement>(".source-capture-bar button")];
    expect(buttons.map(button => button.textContent)).toEqual(["复制截图", "识别成题目", "去白边", "取消"]);
    expect(buttons[1].title).toContain("第 6 题后面");
    await act(async () => {
      buttons[1].click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(recognizeSourceCapture).toHaveBeenCalledWith(captured, parts, "original");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the overlay before Word capturePage and copies to clipboard when target is copy", async () => {
    let wasHiddenDuringCapture = false;
    const copyImagePng = vi.fn(async () => undefined);
    (window as unknown as { chalkLee?: unknown }).chalkLee = { copyImagePng };
    const sourceController = baseController({
      captureNeedsCleanViewport: true,
      captureRect: vi.fn(async () => {
        wasHiddenDuringCapture = host.querySelector(".source-capture-overlay")!.classList.contains("is-capturing");
        return fakePng();
      })
    });
    const documentController = baseController({
      imageCaptureTarget: (): ImageCaptureTarget => ({ mode: "copy", label: "复制" })
    });
    const onClose = vi.fn();
    const onNotice = vi.fn();

    act(() => {
      root.render(
        <SourceCaptureOverlay
          sourceController={sourceController}
          documentController={documentController}
          onClose={onClose}
          onNotice={onNotice}
        />
      );
    });
    const overlay = host.querySelector<HTMLElement>(".source-capture-overlay")!;
    overlay.getBoundingClientRect = () => ({
      left: 0, top: 0, right: 440, bottom: 600, width: 440, height: 600, x: 0, y: 0, toJSON: () => ({})
    });
    dragOverlay(overlay, 40, 60, 160, 160);

    const primary = host.querySelector<HTMLButtonElement>(".source-capture-bar button.primary")!;
    expect(primary.textContent).toBe("复制");

    await act(async () => {
      primary.click();
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    expect(wasHiddenDuringCapture).toBe(true);
    expect(copyImagePng).toHaveBeenCalledTimes(1);
    expect(onNotice).toHaveBeenCalledWith("已复制截图，可粘贴到文档中");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("exits on Escape", () => {
    const onClose = vi.fn();
    act(() => {
      root.render(
        <SourceCaptureOverlay
          sourceController={baseController()}
          documentController={baseController()}
          onClose={onClose}
          onNotice={vi.fn()}
        />
      );
    });
    act(() => {
      window.dispatchEvent(keyEvent("Escape"));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
