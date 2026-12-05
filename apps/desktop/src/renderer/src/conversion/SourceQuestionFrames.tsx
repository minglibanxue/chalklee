import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Ungroup, X } from "lucide-react";
import type { ImageCaptureTarget, PreviewController, SourceFigureOffer, SourceFrameLayer, SourceQuestionFrame } from "../viewers/types";
import type { SourceBox, SourceRegionPart } from "../editor/sourceLinks";
import { writePngToClipboard } from "./sourceCapture";
import { captionNumbers, pageInk, splitFigureRow } from "./figurePlaces";

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: Edge[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** The room a frame's number takes to its left, in thousandths of the page. */
const NUMBER_ROOM = 40;
/** Smaller than this on screen, a drag is a click. */
const LEAST_PX = 10;
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };

/** A part of what the teacher framed, on one page. */
interface DraftPart { id: string; page: number; box: SourceBox }
/** What the teacher framed: drawn, or a question's frame pulled wider (`base`), with parts on other pages joined by Shift. */
interface Draft { parts: DraftPart[]; active: string; base?: string }
type Gesture =
  | { kind: "draw"; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; join: boolean }
  | { kind: "move" | "resize"; edge?: Edge; part: string; question?: string; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; box: SourceBox; moved: boolean };

let made = 0;
const newPartId = () => `part_${++made}`;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** Where a pointer is on a page, in thousandths of it. */
function pointOn(surface: HTMLElement, event: { clientX: number; clientY: number }): [number, number] {
  const rect = surface.getBoundingClientRect();
  return [clamp((event.clientX - rect.left) / rect.width * 1000, 0, 1000), clamp((event.clientY - rect.top) / rect.height * 1000, 0, 1000)];
}
const boxBetween = ([x1, y1]: [number, number], [x2, y2]: [number, number]): SourceBox => [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)];
function resized(box: SourceBox, edge: Edge | undefined, dx: number, dy: number, least: [number, number]): SourceBox {
  if (!edge) return [clamp(box[0] + dx, 0, 1000 - box[2]), clamp(box[1] + dy, 0, 1000 - box[3]), box[2], box[3]];
  let [left, top] = box, right = box[0] + box[2], bottom = box[1] + box[3];
  if (edge.includes("w")) left = clamp(left + dx, 0, right - least[0]);
  if (edge.includes("e")) right = clamp(right + dx, left + least[0], 1000);
  if (edge.includes("n")) top = clamp(top + dy, 0, bottom - least[1]);
  if (edge.includes("s")) bottom = clamp(bottom + dy, top + least[1], 1000);
  return [left, top, right - left, bottom - top];
}
const inside = ([x, y]: [number, number], box: SourceBox) => x >= box[0] && x <= box[0] + box[2] && y >= box[1] && y <= box[1] + box[3];
/** What a frame's corner says: 7 for 第 7 题, 7–11 for a group numbered on, 例 1 as it is; nothing for a question without a number. */
const badgeOf = (name: string) => /^第 (.+) 题$/.exec(name)?.[1] ?? (name === "题目" || name === "题组" ? "" : name);

/**
 * Where in a box the page prints, with a little room around it: a box drawn loosely is drawn round what it frames. The
 * box as drawn where the page has not been drawn on screen or prints nothing in it.
 */
export function inkBounds(page: HTMLElement, box: SourceBox): SourceBox {
  const canvas = page.querySelector<HTMLCanvasElement>(".canvasWrapper canvas");
  if (!canvas?.width || !canvas.height || !page.clientWidth || !page.clientHeight) return box;
  const sx = canvas.width / 1000, sy = canvas.height / 1000;
  const left = Math.max(0, Math.floor(box[0] * sx)), top = Math.max(0, Math.floor(box[1] * sy));
  const width = Math.min(canvas.width - left, Math.ceil(box[2] * sx)), height = Math.min(canvas.height - top, Math.ceil(box[3] * sy));
  if (width <= 0 || height <= 0) return box;
  let pixels: Uint8ClampedArray;
  try { pixels = canvas.getContext("2d")!.getImageData(left, top, width, height).data; } catch { return box; }
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      // Light grey, as a watermark or a page's shading, is not what the page prints.
      if (pixels[at] + pixels[at + 1] + pixels[at + 2] >= 600) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return box;
  const roomX = 6 / page.clientWidth * 1000, roomY = 6 / page.clientHeight * 1000;
  const x0 = Math.max(box[0], (left + minX) / sx - roomX), y0 = Math.max(box[1], (top + minY) / sy - roomY);
  const x1 = Math.min(box[0] + box[2], (left + maxX + 1) / sx + roomX), y1 = Math.min(box[1] + box[3], (top + maxY + 1) / sy + roomY);
  return [x0, y0, x1 - x0, y1 - y0];
}

export interface SourceQuestionFramesProps {
  /** A PDF original that lays a layer over each page. */
  sourceController: PreviewController;
  documentController: PreviewController | null;
  /** Which of the document's originals is shown, of the paper and the answer file converted with it. */
  sourceId?: string;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

/**
 * Correcting where the conversion's questions begin and end, on the PDF original beside the document: each question and
 * group is framed where it is printed, numbered as in the document, so a material left out or questions cut apart show at a
 * glance. A click on a frame goes to its question, and a group framed there can be taken apart. Drawing round material and
 * questions, round a question and what the conversion left after it, or round paragraphs makes them one question; so does
 * pulling a question's frame over more, or framing more with Shift held while it is selected, as for the half of it printed
 * on the next page. What is framed but missing from the document can be recognized; a box drawn round a figure is a
 * screenshot. The frames follow the document as it changes, so one place after another is put right without leaving.
 */
export function SourceQuestionFrames({ sourceController, documentController, sourceId, onClose, onNotice }: SourceQuestionFramesProps) {
  const [layers, setLayers] = useState<SourceFrameLayer[]>([]);
  useEffect(() => sourceController.sourceFrameLayers?.(setLayers), [sourceController]);
  const [frames, setFrames] = useState<SourceQuestionFrame[]>([]);
  useEffect(() => {
    if (!documentController?.setQuestionFramesListener || !sourceId) return;
    documentController.setQuestionFramesListener(sourceId, setFrames);
    return () => documentController.setQuestionFramesListener?.(sourceId, null);
  }, [documentController, sourceId]);

  // The question selected, and which of its parts the teacher clicked: its tools stand by that part.
  const [selected, setSelected] = useState<{ id: string; part: number } | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);
  // A question taken apart, put together or undone is let go of, once the frames say so: a question just made is selected
  // before its frame comes.
  useEffect(() => {
    setSelected(current => current && !frames.some(frame => frame.id === current.id) ? null : current);
  }, [frames]);

  const refreshTarget = useCallback(() => {
    const next = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
    setTarget(current => current.mode === next.mode && current.label === next.label ? current : next);
  }, [documentController]);
  useEffect(() => {
    refreshTarget();
    const schedule = () => window.requestAnimationFrame(refreshTarget);
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerup", schedule);
    return () => { document.removeEventListener("selectionchange", schedule); document.removeEventListener("pointerup", schedule); };
  }, [refreshTarget]);

  const parts: SourceRegionPart[] = draft && !gesture ? draft.parts.map(({ page, box }) => ({ page, box })) : [];
  const partsKey = JSON.stringify(parts), own = draft?.base;
  // The question numbers captions printed by the framed pictures name ("第5题图"), read for the box as it is now.
  const [captions, setCaptions] = useState<{ key: string; numbers: number[] } | null>(null);
  useEffect(() => {
    const framed = JSON.parse(partsKey) as SourceRegionPart[];
    if (!framed.length || !sourceController.sourceTextWithin) { setCaptions({ key: partsKey, numbers: [] }); return; }
    let current = true;
    sourceController.sourceTextWithin(framed).then(text => captionNumbers(text), () => [])
      .then(numbers => { if (current) setCaptions({ key: partsKey, numbers }); });
    return () => { current = false; };
  }, [partsKey, sourceController]);
  const read = captions?.key === partsKey ? captions.numbers : null;
  const [offers, setOffers] = useState<{
    merge: ReturnType<NonNullable<PreviewController["sourceMergeOffer"]>>;
    recognize: ReturnType<NonNullable<PreviewController["sourceRecognizeOffer"]>>;
    figures: SourceFigureOffer | null;
  }>({ merge: null, recognize: null, figures: null });
  useEffect(() => {
    const framed = JSON.parse(partsKey) as SourceRegionPart[];
    if (!framed.length || busy || !documentController || read === null) { setOffers({ merge: null, recognize: null, figures: null }); return; }
    // Pictures printed side by side and read into one paragraph are found one by one in the print, before the box asks
    // which of them it holds.
    if (sourceId) {
      const places = (documentController.sourceFigureRows?.(sourceId, [...new Set(framed.map(part => part.page))]) ?? []).flatMap(row => {
        const page = layers.find(layer => layer.page === row.page)?.element.parentElement;
        const ink = page && pageInk(page, row.box), boxes = ink && splitFigureRow(ink.area, row.figures.map(figure => figure.widthPt));
        return ink && boxes ? row.figures.map((figure, index) => ({ id: figure.id, page: row.page, box: ink.toPage(boxes[index]) })) : [];
      });
      if (places.length) documentController.placeSourceFigures?.(sourceId, places);
    }
    const figures = documentController.sourceFigureOffer?.(framed, sourceId, own, read) ?? null;
    setOffers({
      // Pictures taken to a question are not put together with what lies between.
      merge: figures ? null : documentController.sourceMergeOffer?.(framed, sourceId) ?? null,
      recognize: documentController.sourceRecognizeOffer?.(framed, sourceId) ?? null,
      figures
    });
    // The document changing (frames) can change what the same box would do.
  }, [busy, documentController, frames, layers, own, partsKey, read, sourceId]);
  const taken = new Set(offers.figures?.target && !offers.figures.reason ? [offers.figures.target.id]
    : offers.merge && !offers.merge.reason ? offers.merge.questions ?? [] : []);

  const merge = useCallback(() => {
    if (!draft || busy || !offers.merge || offers.merge.reason) return;
    const id = documentController?.mergeSourceQuestions?.(draft.parts.map(({ page, box }) => ({ page, box })), sourceId);
    if (!id) { onNotice("框里的内容不能合成一道题", true); return; }
    setDraft(null);
    setSelected({ id, part: 0 });
  }, [busy, documentController, draft, offers.merge, onNotice, sourceId]);
  // A screenshot is of the box the teacher is at, as it shows on screen.
  const capture = useCallback(async () => {
    const element = draft ? layers.map(layer => layer.element.querySelector<HTMLElement>(`[data-draft="${draft.active}"]`)).find(Boolean) : null;
    const rect = element?.getBoundingClientRect();
    if (!rect || !sourceController.captureRect) return null;
    return sourceController.captureRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }, [draft, layers, sourceController]);
  const screenshot = useCallback(async (copy: boolean) => {
    if (!draft || busy) return;
    setBusy(true);
    try {
      const captured = await capture();
      if (!captured) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
      const mode = copy ? "copy" : (documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET).mode;
      if ((mode === "replace" || mode === "insert") && documentController?.applyCapturedImage?.(captured, mode)) { onClose(); return; }
      await writePngToClipboard(captured.data);
      onNotice("已复制截图，可粘贴到文档中");
      onClose();
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "截图失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [busy, capture, documentController, draft, onClose, onNotice]);
  const recognize = useCallback(async () => {
    if (!draft || busy || !offers.recognize || offers.recognize.reason) return;
    setBusy(true);
    try {
      const captured = await capture();
      if (!captured) { onNotice("请在原稿页面内框选要识别的区域", true); return; }
      if (documentController?.recognizeSourceCapture?.(captured, draft.parts.map(({ page, box }) => ({ page, box })), sourceId)) setDraft(null);
      else onNotice("框里的内容现在不能识别，请重新框选后再试", true);
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "截图失败，请重试", true);
    } finally {
      setBusy(false);
    }
  }, [busy, capture, documentController, draft, offers.recognize, onNotice, sourceId]);
  const moveFigures = useCallback(() => {
    if (!draft || busy || !offers.figures?.target || offers.figures.reason) return;
    const moved = documentController?.moveSourceFigures?.(draft.parts.map(({ page, box }) => ({ page, box })), sourceId, own, read ?? []);
    if (!moved) { onNotice("框里的图现在不能移动", true); return; }
    setDraft(null);
    // Its part by the picture, printed last of it as a figure for it comes after it.
    setSelected({ id: moved.id, part: Number.MAX_SAFE_INTEGER });
    onNotice(`已把图移到${moved.name}；可撤销`);
  }, [busy, documentController, draft, offers.figures, onNotice, own, read, sourceId]);
  const split = (id: string) => {
    if (documentController?.splitSourceQuestion?.(id)) setSelected(null);
  };

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const typing = Boolean(active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable));
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (gesture) setGesture(null);
        else if (draft) setDraft(null);
        else if (selected) setSelected(null);
        else onClose();
        return;
      }
      if (typing || !draft || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        // As the bar's first button: a screenshot is of one box.
        if (offers.figures?.target && !offers.figures.reason) moveFigures();
        else if (offers.figures) return;
        else if (offers.merge && !offers.merge.reason) merge();
        else if (draft.parts.length === 1) void screenshot(false);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        setDraft(null);
      }
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [draft, gesture, merge, moveFigures, offers.figures, offers.merge, onClose, screenshot, selected]);

  const least = (surface: HTMLElement): [number, number] => {
    const rect = surface.getBoundingClientRect();
    return [LEAST_PX / rect.width * 1000, LEAST_PX / rect.height * 1000];
  };
  const pointerDown = (page: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || busy) return;
    const surface = event.currentTarget, element = event.target as HTMLElement;
    if (element.closest(".pdf-frame-tools")) return;
    event.preventDefault();
    event.stopPropagation();
    // Enter and Delete then go to what is framed here, not to the document the teacher was typing in.
    surface.focus({ preventScroll: true });
    surface.setPointerCapture(event.pointerId);
    const from = pointOn(surface, event), edge = element.dataset.edge as Edge | undefined;
    const drafted = element.closest<HTMLElement>("[data-draft]")?.dataset.draft;
    const part = drafted ? draft?.parts.find(item => item.id === drafted) : undefined;
    if (part) {
      setDraft(current => current && { ...current, active: part.id });
      setGesture({ kind: edge ? "resize" : "move", edge, part: part.id, page, surface, from, to: from, box: part.box, moved: false });
      return;
    }
    // A selected question's frame pulled wider takes in what it is pulled over.
    const framed = element.closest<HTMLElement>("[data-question]");
    if (edge && framed) {
      const question = framed.dataset.question!, index = Number(framed.dataset.index);
      const box = frames.find(frame => frame.id === question)?.parts[index]?.box;
      if (box) { setGesture({ kind: "resize", edge, part: `${question}:${index}`, question, page, surface, from, to: from, box, moved: false }); return; }
    }
    setGesture({ kind: "draw", page, surface, from, to: from, join: event.shiftKey && Boolean(draft || selected) });
  };
  const pointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    const to = pointOn(gesture.surface, event);
    if (gesture.kind === "draw") { setGesture({ ...gesture, to }); return; }
    const rect = gesture.surface.getBoundingClientRect();
    const moved = gesture.moved || Math.hypot((to[0] - gesture.from[0]) / 1000 * rect.width, (to[1] - gesture.from[1]) / 1000 * rect.height) > 3;
    setGesture({ ...gesture, moved, to });
  };
  const gestureBox = (done: Extract<Gesture, { kind: "move" | "resize" }>) =>
    resized(done.box, done.kind === "resize" ? done.edge : undefined, done.to[0] - done.from[0], done.to[1] - done.from[1], least(done.surface));
  const pointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) return;
    const done = { ...gesture, to: pointOn(gesture.surface, event) } as Gesture;
    setGesture(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const rect = done.surface.getBoundingClientRect();
    if (done.kind === "draw") {
      const box = boxBetween(done.from, done.to);
      if (box[2] / 1000 * rect.width < LEAST_PX || box[3] / 1000 * rect.height < LEAST_PX) {
        // A click: on a question's frame, go to the question; elsewhere, let go of what was framed.
        const hit = frames.flatMap(frame => frame.parts.flatMap((item, part) => item.page === done.page && inside(done.from, item.box) ? [{ frame, part, area: item.box[2] * item.box[3] }] : []))
          .sort((a, b) => a.area - b.area)[0];
        setDraft(null);
        setSelected(hit ? { id: hit.frame.id, part: hit.part } : null);
        if (hit) documentController?.revealQuestion?.(hit.frame.id);
        return;
      }
      const part = { id: newPartId(), page: done.page, box: inkBounds(done.surface.closest<HTMLElement>(".page") ?? done.surface, box) };
      // With Shift held, what is framed joins the question selected or the box framed before, as its part on another page.
      const base = done.join ? draft?.base ?? (draft ? undefined : selected?.id) : undefined;
      const before = !done.join ? [] : draft ? draft.parts : frames.find(frame => frame.id === selected?.id)?.parts.map(item => ({ id: newPartId(), ...item })) ?? [];
      setDraft({ parts: [...before, part], active: part.id, ...(base ? { base } : {}) });
      setSelected(null);
      return;
    }
    if (!done.moved) return;
    const box = gestureBox(done);
    if (done.question) {
      const frame = frames.find(item => item.id === done.question);
      if (!frame) return;
      const at = Number(done.part.split(":").pop());
      const pulled = frame.parts.map((item, index) => index === at ? { id: done.part, page: item.page, box } : { id: newPartId(), page: item.page, box: item.box });
      setDraft({ parts: pulled, active: done.part, base: frame.id });
      setSelected(null);
      return;
    }
    setDraft(current => current && { ...current, parts: current.parts.map(item => item.id === done.part ? { ...item, box } : item) });
  };

  // A number stands in the margin to the left of its frame, or inside it where the page's edge or another frame is there,
  // as for figures of several questions printed in a row.
  const numberInside = (frame: SourceQuestionFrame, page: number, box: SourceBox) => box[0] < NUMBER_ROOM || frames.some(other => other.id !== frame.id
    && other.parts.some(({ page: at, box: [x, y, width, height] }) => at === page && x + width <= box[0] + 5 && x + width > box[0] - NUMBER_ROOM && y < box[1] + box[3] && box[1] < y + height));
  const style = (box: SourceBox) => ({ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${box[2] / 10}%`, height: `${box[3] / 10}%` });
  const hidden = draft?.base;
  const mergeOffer = offers.merge, recognizeOffer = offers.recognize, figureOffer = offers.figures;
  const captureLabel = mergeOffer || recognizeOffer || figureOffer ? { insert: "插入截图", replace: target.label, copy: "复制截图" }[target.mode] : target.label;
  return <>
    {!draft && !selected ? <div className="source-capture-hint" aria-live="polite">框出一道题或一张图，Esc 退出</div> : null}
    {layers.map(({ page, element }) => createPortal(
      <div className={`pdf-frame-surface${gesture?.kind === "draw" ? " is-drawing" : ""}`} tabIndex={-1} role="region" aria-label="原稿框选"
        onPointerDown={pointerDown(page)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => setGesture(null)}>
        {frames.flatMap(frame => frame.id === hidden ? [] : frame.parts.flatMap((part, index) => {
          if (part.page !== page) return [];
          const pulling = gesture && gesture.kind !== "draw" && gesture.question === frame.id && gesture.part === `${frame.id}:${index}` && gesture.moved;
          const box = pulling ? gestureBox(gesture) : part.box, chosen = selected?.id === frame.id, badge = badgeOf(frame.name);
          return [<div key={`${frame.id}:${index}`} data-question={frame.id} data-index={index} title={frame.name}
            className={`pdf-frame is-question${chosen ? " is-selected" : ""}${hovered === frame.id ? " is-hovered" : ""}${taken.has(frame.id) ? " is-taken" : ""}`}
            style={style(box)} onPointerEnter={() => setHovered(frame.id)} onPointerLeave={() => setHovered(current => current === frame.id ? null : current)}>
            {badge ? <span className={`pdf-frame-number${numberInside(frame, page, box) ? " is-inside" : ""}`}>{index ? `${badge} 续` : badge}</span> : null}
            {chosen && !gesture ? <>
              {EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />)}
              {index === Math.min(selected!.part, frame.parts.length - 1) && frame.splittable ? <span className={`pdf-frame-tools source-capture-bar${box[1] < 30 ? " is-below" : ""}`} onPointerDown={event => event.stopPropagation()}>
                <button type="button" title="拆成单独的题，材料留在原处，题号不变" onClick={() => split(frame.id)}><Ungroup size={14} aria-hidden="true" />拆开</button>
              </span> : null}
            </> : null}
          </div>];
        }))}
        {draft?.parts.flatMap(part => {
          if (part.page !== page) return [];
          const moving = gesture && gesture.kind !== "draw" && !gesture.question && gesture.part === part.id && gesture.moved;
          const box = moving ? gestureBox(gesture) : part.box, active = part.id === draft.active;
          return [<div key={part.id} data-draft={part.id} className="pdf-frame is-draft" style={style(box)}>
            {active && !gesture ? <>
              {EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />)}
              <span className={`pdf-frame-tools source-capture-bar${box[1] < 30 ? " is-below" : ""}`} onPointerDown={event => event.stopPropagation()}>
                {figureOffer ? <button type="button" className="primary" disabled={busy || Boolean(figureOffer.reason)}
                  title={figureOffer.reason ?? `把框里的${figureOffer.count > 1 ? ` ${figureOffer.count} 张` : ""}图${figureOffer.from ? `从${figureOffer.from}` : ""}移到${figureOffer.target!.name}，可撤销`}
                  onClick={moveFigures}>{figureOffer.target && !figureOffer.reason ? `移到${figureOffer.target.name}` : "移到其他题"}</button> : null}
                {mergeOffer ? <button type="button" className="primary" disabled={busy || Boolean(mergeOffer.reason)}
                  title={mergeOffer.reason ?? `把框里的${mergeOffer.names}合成一道题，题号不变，可撤销`} onClick={merge}>合成一道题</button> : null}
                {recognizeOffer ? <button type="button" disabled={busy || Boolean(recognizeOffer.reason)}
                  title={recognizeOffer.reason ?? `用 ChalkLee AI 把框里的题目转成可编辑的题目，放在${recognizeOffer.place}`} onClick={() => void recognize()}>识别成题目</button> : null}
                {draft.parts.length === 1 ? <button type="button" className={mergeOffer || figureOffer ? undefined : "primary"} disabled={busy} onClick={() => void screenshot(false)}>{captureLabel}</button> : null}
                {draft.parts.length === 1 && target.mode !== "copy" ? <button type="button" disabled={busy} onClick={() => void screenshot(true)}>复制</button> : null}
                <button type="button" aria-label="取消" title="取消（Esc）" disabled={busy} onClick={() => setDraft(null)}><X size={14} aria-hidden="true" /></button>
              </span>
            </> : null}
          </div>];
        })}
        {gesture?.kind === "draw" && gesture.page === page ? <div className="pdf-frame is-drawing" style={style(boxBetween(gesture.from, gesture.to))} /> : null}
      </div>, element, `question-frames-${page}`))}
  </>;
}
