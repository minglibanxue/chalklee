import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Ungroup, X } from "lucide-react";
import type {
  ImageCaptureTarget, PreviewController, SourceCapturedImage, SourceFigureFrame, SourceFigureOffer, SourceFrameLayer, SourceQuestionFrame,
  SourceQuestionOffer, SourceReplaceOffer, SourceTarget
} from "../viewers/types";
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
/** What a picture framed for ChalkLee AI to read is drawn at: enough for small print, light to send. */
const READING_DPI = 200;

/** A part of what the teacher framed, on one page. */
interface DraftPart { id: string; page: number; box: SourceBox }
/**
 * What the teacher framed: drawn, or a question's frame pulled wider (`base`), with parts on other pages joined by Shift;
 * or a picture's frame pulled to where it should have been cut (`figure`).
 */
interface Draft { parts: DraftPart[]; active: string; base?: string; figure?: string }
type Gesture =
  | { kind: "draw"; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; join: boolean }
  | { kind: "move" | "resize"; edge?: Edge; part: string; question?: string; figure?: string; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; box: SourceBox; moved: boolean };
/** A question, or a picture (`figure`), selected on the original; its tools stand by the part of it clicked. */
interface Selected { id: string; part: number; figure?: boolean }
/** What the pointer is over: a picture, and the question it is in or the one the pointer is in. */
interface Hovered { question?: string; figure?: string }
type Action = "move" | "replace" | "merge" | "place" | "reread" | "screenshot";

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
/** A question as a button names it: 第 7 题, or 这道题 for one without a number. */
const questionName = (name: string) => name && name !== "题目" && name !== "题组" ? name : "这道题";
/**
 * Whether what a box holds that the document lacks is a picture rather than words: its text layer holds no more than
 * a figure's letters, as "A B C O". A scan, which has no text layer, reads as a picture.
 */
const pictureLike = (text: string) => text.replace(/\s+/g, "").replace(/第\d{1,3}题图(?:[（(]\d+[)）])?/g, "").length <= 8;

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
 * Correcting the conversion on the PDF original beside the document, one question or picture at a time. The question or
 * picture pointed at or selected is framed where it is printed, the question numbered as in the document, so a material
 * left out or a picture cut short shows where the teacher looks; selecting one in either pane selects it in the other.
 * A question can be read again from the original by ChalkLee AI, and a group taken apart. A picture's frame pulled to
 * where it should have been cut replaces it, as does a box drawn round it; a box round a picture the document lacks puts
 * it in its question. Drawing round material and questions, round a question and what the conversion left after it, or
 * round paragraphs makes them one question; so does pulling a question's frame over more, or framing more with Shift
 * held while it is selected. What is framed but missing from the document can be recognized; any box is a screenshot.
 * The frames follow the document as it changes, so one place after another is put right without leaving.
 */
export function SourceQuestionFrames({ sourceController, documentController, sourceId, onClose, onNotice }: SourceQuestionFramesProps) {
  const [layers, setLayers] = useState<SourceFrameLayer[]>([]);
  useEffect(() => sourceController.sourceFrameLayers?.(setLayers), [sourceController]);
  const [frames, setFrames] = useState<SourceQuestionFrame[]>([]);
  const [figures, setFigures] = useState<SourceFigureFrame[]>([]);
  useEffect(() => {
    if (!documentController?.setQuestionFramesListener || !sourceId) return;
    documentController.setQuestionFramesListener(sourceId, (nextFrames, nextFigures) => { setFrames(nextFrames); setFigures(nextFigures); });
    return () => documentController.setQuestionFramesListener?.(sourceId, null);
  }, [documentController, sourceId]);

  const [selected, setSelected] = useState<Selected | null>(null);
  const [hovered, setHovered] = useState<Hovered>({});
  const [draft, setDraft] = useState<Draft | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);
  // A question taken apart, put together or undone, or a picture taken out, is let go of once the frames say so: a
  // question just made is selected before its frame comes.
  useEffect(() => {
    setSelected(current => current && !(current.figure ? figures : frames).some(frame => frame.id === current.id) ? null : current);
  }, [figures, frames]);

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

  /** A place on the original brought into sight where it is out of it, a third of the way down. */
  const bringIntoSight = useCallback((page: number, box: SourceBox) => {
    const scroller = sourceController.scrollElement?.(), layer = layers.find(item => item.page === page)?.element;
    if (!scroller || !layer) return;
    const view = scroller.getBoundingClientRect(), sheet = layer.getBoundingClientRect();
    const top = sheet.top + box[1] / 1000 * sheet.height, bottom = top + box[3] / 1000 * sheet.height;
    if (bottom > view.top + 24 && top < view.bottom - 24) return;
    scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + top - view.top - view.height / 3), behavior: "smooth" });
  }, [layers, sourceController]);

  // What the teacher goes to in the document is selected here, unless a box is being framed.
  const framingRef = useRef(false);
  framingRef.current = Boolean(draft || gesture);
  const framesRef = useRef({ frames, figures, bringIntoSight });
  framesRef.current = { frames, figures, bringIntoSight };
  useEffect(() => {
    if (!documentController?.setSourceTargetListener) return;
    documentController.setSourceTargetListener((goal: SourceTarget) => {
      if (framingRef.current) return;
      const { frames: shown, figures: pictures, bringIntoSight: bring } = framesRef.current;
      const picture = goal.figure ? pictures.find(item => item.id === goal.figure) : undefined;
      const question = !picture && goal.question ? shown.find(item => item.id === goal.question) : undefined;
      setSelected(picture ? { id: picture.id, part: 0, figure: true } : question ? { id: question.id, part: 0 } : null);
      if (picture) bring(picture.page, picture.box);
      else if (question?.parts[0]) bring(question.parts[0].page, question.parts[0].box);
    });
    return () => documentController.setSourceTargetListener?.(null);
  }, [documentController]);

  const parts: SourceRegionPart[] = draft && !gesture ? draft.parts.map(({ page, box }) => ({ page, box })) : [];
  const partsKey = JSON.stringify(parts), own = draft?.base;
  // The question numbers captions printed by the framed pictures name ("第5题图"), and the words printed in the box,
  // read for the box as it is now.
  const [reading, setReading] = useState<{ key: string; numbers: number[]; text: string } | null>(null);
  useEffect(() => {
    const framed = JSON.parse(partsKey) as SourceRegionPart[];
    if (!framed.length || !sourceController.sourceTextWithin) { setReading({ key: partsKey, numbers: [], text: "" }); return; }
    let current = true;
    const words = sourceController.sourceTextWithin;
    Promise.all([words(framed).then(captionNumbers, () => []), words(framed, 0).catch(() => "")])
      .then(([numbers, text]) => { if (current) setReading({ key: partsKey, numbers, text }); });
    return () => { current = false; };
  }, [partsKey, sourceController]);
  const read = reading?.key === partsKey ? reading : null;
  const [offers, setOffers] = useState<{
    merge: ReturnType<NonNullable<PreviewController["sourceMergeOffer"]>>;
    recognize: ReturnType<NonNullable<PreviewController["sourceRecognizeOffer"]>>;
    figures: SourceFigureOffer | null;
    replace: SourceReplaceOffer | null;
    question: SourceQuestionOffer | null;
    picture: boolean;
  }>({ merge: null, recognize: null, figures: null, replace: null, question: null, picture: false });
  useEffect(() => {
    const framed = JSON.parse(partsKey) as SourceRegionPart[];
    const none = { merge: null, recognize: null, figures: null, replace: null, question: null, picture: false };
    if (!framed.length || busy || !documentController || read === null) { setOffers(none); return; }
    // A picture's frame pulled is that picture cut again.
    if (draft?.figure) {
      const picture = figures.find(item => item.id === draft.figure);
      const name = picture?.question ? frames.find(frame => frame.id === picture.question)?.name ?? "" : "";
      setOffers({ ...none, replace: { id: draft.figure, name } });
      return;
    }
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
    const moving = documentController.sourceFigureOffer?.(framed, sourceId, own, read.numbers) ?? null;
    // Pictures taken to a question are not put together with what lies between, nor read again.
    if (moving) { setOffers({ ...none, figures: moving }); return; }
    const picture = pictureLike(read.text);
    let replace = own ? null : documentController.sourceReplaceOffer?.(framed, sourceId) ?? null;
    const merge = replace ? null : documentController.sourceMergeOffer?.(framed, sourceId) ?? null;
    const question = replace || merge ? null : documentController.sourceQuestionOffer?.(framed, sourceId) ?? null;
    // A box over the print of a question's one picture whose place is not known is of that picture.
    if (!replace && question?.missing && picture && question.unplacedFigure && framed.length === 1) replace = { id: question.unplacedFigure, name: question.name };
    setOffers({
      ...none, replace, merge, picture,
      question: replace ? null : question,
      // What the document lacks inside a question's frame is of that question.
      recognize: question?.missing || replace ? null : documentController.sourceRecognizeOffer?.(framed, sourceId) ?? null
    });
    // The document changing (frames) can change what the same box would do.
  }, [busy, documentController, draft?.figure, figures, frames, layers, own, partsKey, read, sourceId]);

  // The buttons the box has, and the first of them that can be done, which Enter does.
  const single = draft?.parts.length === 1;
  const placing = Boolean(offers.question?.missing && single && !offers.replace);
  const rereading = Boolean(offers.question?.recognizable);
  const actions: Action[] = [
    ...(offers.figures ? ["move" as const] : []),
    ...(offers.replace ? ["replace" as const] : []),
    ...(offers.merge ? ["merge" as const] : []),
    // A picture the document lacks is put in first; words left out are read again first.
    ...(offers.question ? (offers.picture ? [placing && "place", rereading && "reread"] : [rereading && "reread", placing && "place"]).filter((action): action is Action => Boolean(action)) : []),
    ...(single ? ["screenshot" as const] : [])
  ];
  const enabled = (action: Action) => action === "move" ? Boolean(offers.figures?.target && !offers.figures.reason)
    : action === "merge" ? Boolean(offers.merge && !offers.merge.reason) : true;
  // Pictures that cannot be taken to a question are not screenshot by Enter either.
  const primary = offers.figures && !enabled("move") ? undefined : actions.find(enabled);
  const taken = new Set(offers.figures?.target && !offers.figures.reason ? [offers.figures.target.id]
    : offers.replace ? [offers.replace.id]
      : offers.merge && !offers.merge.reason ? offers.merge.questions ?? []
        : offers.question ? [offers.question.id] : []);

  // A box's own picture, as drawn at full resolution: not as it shows on screen.
  const captureDraft = useCallback(async (dpi = 300): Promise<{ image: SourceCapturedImage; part: SourceRegionPart } | null> => {
    const active = draft?.parts.find(item => item.id === draft.active);
    if (!active || !sourceController.captureSourceParts) return null;
    const part = { page: active.page, box: active.box };
    const image = await sourceController.captureSourceParts([part], dpi);
    return image && { image, part };
  }, [draft, sourceController]);
  /** Runs one change made from what is framed, one at a time. */
  const run = useCallback(async (work: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try { await work(); }
    catch (error) { onNotice(error instanceof Error ? error.message : "操作失败，请重试", true); }
    finally { setBusy(false); }
  }, [busy, onNotice]);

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
  // The original stays framed after a screenshot, as after any change, for the next place to put right.
  const screenshot = useCallback((copy: boolean) => run(async () => {
    if (!draft) return;
    const captured = await capture();
    if (!captured) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
    const mode = copy ? "copy" : (documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET).mode;
    if ((mode === "replace" || mode === "insert") && documentController?.applyCapturedImage?.(captured, mode)) { setDraft(null); return; }
    await writePngToClipboard(captured.data);
    onNotice("已复制截图，可粘贴到文档中");
    setDraft(null);
  }), [capture, documentController, draft, onNotice, run]);
  const recognize = useCallback(() => run(async () => {
    if (!draft || !offers.recognize || offers.recognize.reason) return;
    const captured = await capture();
    if (!captured) { onNotice("请在原稿页面内框选要识别的区域", true); return; }
    if (documentController?.recognizeSourceCapture?.(captured, draft.parts.map(({ page, box }) => ({ page, box })), sourceId)) setDraft(null);
    else onNotice("框里的内容现在不能识别，请重新框选后再试", true);
  }), [capture, documentController, draft, offers.recognize, onNotice, run, sourceId]);
  const moveFigures = useCallback(() => {
    if (!draft || busy || !offers.figures?.target || offers.figures.reason) return;
    const moved = documentController?.moveSourceFigures?.(draft.parts.map(({ page, box }) => ({ page, box })), sourceId, own, read?.numbers ?? []);
    if (!moved) { onNotice("框里的图现在不能移动", true); return; }
    setDraft(null);
    // Its part by the picture, printed last of it as a figure for it comes after it.
    setSelected({ id: moved.id, part: Number.MAX_SAFE_INTEGER });
    onNotice(`已把图移到${moved.name}；可撤销`);
  }, [busy, documentController, draft, offers.figures, onNotice, own, read, sourceId]);
  const replace = useCallback(() => run(async () => {
    const figure = offers.replace?.id;
    const captured = figure ? await captureDraft() : null;
    if (!figure || !captured) { onNotice("请在原稿页面内框选这张图", true); return; }
    if (!documentController?.replaceSourceFigure?.(figure, captured.image, captured.part, sourceId)) { onNotice("这张图现在不能替换", true); return; }
    setDraft(null);
    setSelected({ id: figure, part: 0, figure: true });
  }), [captureDraft, documentController, offers.replace, onNotice, run, sourceId]);
  const place = useCallback(() => run(async () => {
    const question = offers.question;
    const captured = question ? await captureDraft() : null;
    if (!question || !captured) { onNotice("请在原稿页面内框选这张图", true); return; }
    if (!documentController?.placeSourceFigure?.(question.id, captured.image, captured.part, sourceId)) { onNotice("这张图现在不能放进这道题", true); return; }
    setDraft(null);
    setSelected({ id: question.id, part: 0 });
  }), [captureDraft, documentController, offers.question, onNotice, run, sourceId]);
  /** ChalkLee AI reads the question again from all of it as printed, with what the teacher framed of it. */
  const reread = useCallback((id: string, region: SourceRegionPart[]) => run(async () => {
    const image = await sourceController.captureSourceParts?.(region, READING_DPI);
    if (!image) { onNotice("请在原稿页面内框选这道题", true); return; }
    if (!documentController?.recognizeSourceQuestion?.(id, image)) { onNotice("这道题现在不能重新识别", true); return; }
    setDraft(null);
    setSelected({ id, part: 0 });
  }), [documentController, onNotice, run, sourceController]);
  const split = (id: string) => {
    if (documentController?.splitSourceQuestion?.(id)) setSelected(null);
  };
  const act = useCallback((action: Action | undefined) => {
    if (action === "move") moveFigures();
    else if (action === "replace") void replace();
    else if (action === "merge") merge();
    else if (action === "place") void place();
    else if (action === "reread" && offers.question) void reread(offers.question.id, offers.question.parts);
    else if (action === "screenshot") void screenshot(false);
  }, [merge, moveFigures, offers.question, place, replace, reread, screenshot]);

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
      // What was just done from the original is undone from here, as in the document.
      const command = event.metaKey || event.ctrlKey;
      if (command && !event.altKey && !typing && (!active || active === document.body || active.closest(".pdf-frame-surface"))) {
        const key = event.key.toLowerCase();
        const undo = key === "z" && !event.shiftKey, redo = key === "z" && event.shiftKey || key === "y";
        if (undo || redo) {
          event.preventDefault();
          event.stopPropagation();
          if (!busy) void (undo ? documentController?.undo?.() : documentController?.redo?.());
          return;
        }
      }
      if (typing || !draft || command || event.altKey) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        act(primary);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        setDraft(null);
      }
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [act, busy, documentController, draft, gesture, onClose, primary, selected]);

  const least = (surface: HTMLElement): [number, number] => {
    const rect = surface.getBoundingClientRect();
    return [LEAST_PX / rect.width * 1000, LEAST_PX / rect.height * 1000];
  };
  /** The picture and the question at a point of a page: the smallest of each that holds it. */
  const at = (page: number, point: [number, number]) => {
    const figure = figures.filter(item => item.page === page && inside(point, item.box)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
    const question = frames.flatMap(frame => frame.parts.flatMap((item, part) => item.page === page && inside(point, item.box) ? [{ frame, part, area: item.box[2] * item.box[3] }] : []))
      .sort((a, b) => a.area - b.area)[0];
    return { figure, question };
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
    // A selected picture's frame pulled to where it should have been cut.
    const pictured = element.closest<HTMLElement>("[data-figure]")?.dataset.figure;
    const picture = edge && pictured ? figures.find(item => item.id === pictured) : undefined;
    if (picture) { setGesture({ kind: "resize", edge, part: `figure:${picture.id}`, figure: picture.id, page, surface, from, to: from, box: picture.box, moved: false }); return; }
    // A selected question's frame pulled wider takes in what it is pulled over.
    const framed = element.closest<HTMLElement>("[data-question]");
    if (edge && framed) {
      const question = framed.dataset.question!, index = Number(framed.dataset.index);
      const box = frames.find(frame => frame.id === question)?.parts[index]?.box;
      if (box) { setGesture({ kind: "resize", edge, part: `${question}:${index}`, question, page, surface, from, to: from, box, moved: false }); return; }
    }
    setGesture({ kind: "draw", page, surface, from, to: from, join: event.shiftKey && Boolean(draft || selected && !selected.figure) });
  };
  const pointerMove = (page: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) {
      // The question or picture pointed at is framed, so what a click selects shows before it.
      const found = at(page, pointOn(event.currentTarget, event));
      const question = found.figure?.question ?? found.question?.frame.id, figure = found.figure?.id;
      setHovered(current => current.question === question && current.figure === figure ? current : { ...(question ? { question } : {}), ...(figure ? { figure } : {}) });
      return;
    }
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
    const page = done.surface.closest<HTMLElement>(".page") ?? done.surface;
    if (done.kind === "draw") {
      const box = boxBetween(done.from, done.to);
      if (box[2] / 1000 * rect.width < LEAST_PX || box[3] / 1000 * rect.height < LEAST_PX) {
        // A click: on a picture, select it; on a question's frame, the question; elsewhere, let go of what was framed.
        // The document selects it too, the focus staying here for Enter and Esc.
        const found = at(done.page, done.from);
        setDraft(null);
        if (found.figure) {
          setSelected({ id: found.figure.id, part: 0, figure: true });
          documentController?.selectSourceTarget?.({ figure: found.figure.id });
        } else if (found.question) {
          setSelected({ id: found.question.frame.id, part: found.question.part });
          documentController?.selectSourceTarget?.({ question: found.question.frame.id });
        } else setSelected(null);
        return;
      }
      const part = { id: newPartId(), page: done.page, box: inkBounds(page, box) };
      // With Shift held, what is framed joins the question selected or the box framed before, as its part on another page.
      const base = done.join ? draft?.base ?? (draft ? undefined : selected?.id) : undefined;
      const before = !done.join ? [] : draft ? draft.parts : frames.find(frame => frame.id === selected?.id)?.parts.map(item => ({ id: newPartId(), ...item })) ?? [];
      setDraft({ parts: [...before, part], active: part.id, ...(base ? { base } : {}) });
      setSelected(null);
      return;
    }
    if (!done.moved) return;
    const box = gestureBox(done);
    if (done.figure) {
      const part = { id: newPartId(), page: done.page, box: inkBounds(page, box) };
      setDraft({ parts: [part], active: part.id, figure: done.figure });
      setSelected(null);
      return;
    }
    if (done.question) {
      const frame = frames.find(item => item.id === done.question);
      if (!frame) return;
      const index = Number(done.part.split(":").pop());
      const pulled = frame.parts.map((item, at) => at === index ? { id: done.part, page: item.page, box } : { id: newPartId(), page: item.page, box: item.box });
      setDraft({ parts: pulled, active: done.part, base: frame.id });
      setSelected(null);
      return;
    }
    setDraft(current => current && { ...current, parts: current.parts.map(item => item.id === done.part ? { ...item, box } : item) });
  };

  // A number stands in the margin to the left of its frame, or inside it where the page's edge or another frame is there,
  // as for figures of several questions printed in a row.
  const numberInside = (frame: SourceQuestionFrame, page: number, box: SourceBox) => box[0] < NUMBER_ROOM || frames.some(other => other.id !== frame.id
    && other.parts.some(({ page: on, box: [x, y, width, height] }) => on === page && x + width <= box[0] + 5 && x + width > box[0] - NUMBER_ROOM && y < box[1] + box[3] && box[1] < y + height));
  const style = (box: SourceBox) => ({ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${box[2] / 10}%`, height: `${box[3] / 10}%` });
  const drawing = gesture?.kind === "draw";
  // Only the question pointed at, selected, or that a box would change is framed; the rest of the page stays as printed.
  const pointedQuestion = drawing || draft ? undefined : hovered.question;
  const selectedQuestion = selected && !selected.figure ? selected.id : selected?.figure ? figures.find(item => item.id === selected.id)?.question : undefined;
  const shownQuestion = (id: string) => id === selectedQuestion || id === pointedQuestion || taken.has(id);
  const shownFigure = (figure: SourceFigureFrame) => figure.id === draft?.figure ? false
    : selected?.figure && selected.id === figure.id || !drawing && !draft && hovered.figure === figure.id || taken.has(figure.id)
      || Boolean(figure.question && (figure.question === selectedQuestion || figure.question === pointedQuestion));
  const offerTitle = (action: Action): string => {
    const question = offers.question, name = questionName(question?.name ?? "");
    if (action === "replace") return `用框里的截图替换${offers.replace?.name ? `${questionName(offers.replace.name)}的` : "这张"}图，可撤销`;
    if (action === "place") return `把框里的图放进${name}，放在原稿中印在它前面的内容之后，可撤销`;
    return `用 ChalkLee AI 照原稿重新识别${name}，改正认错和漏掉的内容，可撤销`;
  };
  const smart = offers.replace || placing;
  const captureLabel = offers.merge || offers.recognize || offers.figures || offers.question || offers.replace
    ? smart ? "复制截图" : { insert: "插入截图", replace: target.label, copy: "复制截图" }[target.mode] : target.label;
  const button = (action: Action) => {
    const kind = action === primary ? "primary" : undefined;
    if (action === "move" && offers.figures) return <button key={action} type="button" className={kind} disabled={busy || Boolean(offers.figures.reason) || !offers.figures.target}
      title={offers.figures.reason ?? `把框里的${offers.figures.count > 1 ? ` ${offers.figures.count} 张` : ""}图${offers.figures.from ? `从${offers.figures.from}` : ""}移到${offers.figures.target?.name ?? "其他题"}，可撤销`}
      onClick={moveFigures}>{offers.figures.target && !offers.figures.reason ? `移到${offers.figures.target.name}` : "移到其他题"}</button>;
    if (action === "merge" && offers.merge) return <button key={action} type="button" className={kind} disabled={busy || Boolean(offers.merge.reason)}
      title={offers.merge.reason ?? `把框里的${offers.merge.names}合成一道题，题号不变，可撤销`} onClick={merge}>合成一道题</button>;
    if (action === "replace") return <button key={action} type="button" className={kind} disabled={busy} title={offerTitle(action)} onClick={() => void replace()}>替换题图</button>;
    if (action === "place") return <button key={action} type="button" className={kind} disabled={busy} title={offerTitle(action)} onClick={() => void place()}>放进{questionName(offers.question?.name ?? "")}</button>;
    if (action === "reread" && offers.question) return <button key={action} type="button" className={kind} disabled={busy} title={offerTitle(action)} onClick={() => void reread(offers.question!.id, offers.question!.parts)}>重新识别</button>;
    if (action === "screenshot") return <button key={action} type="button" className={kind} disabled={busy} onClick={() => void screenshot(false)}>{captureLabel}</button>;
    return null;
  };
  // A question selected can be read again where ChalkLee AI is at hand.
  const selectedFrame = selected && !selected.figure ? frames.find(frame => frame.id === selected.id) : undefined;
  const rereadable = Boolean(selectedFrame && documentController?.sourceQuestionsRecognizable);
  const hint = !draft && !selected;
  return <>
    {hint ? <div className="source-capture-hint" aria-live="polite">点选题目或图，或框出一块原稿，Esc 退出</div> : null}
    {layers.map(({ page, element }) => createPortal(
      <div className={`pdf-frame-surface${drawing ? " is-drawing" : ""}`} tabIndex={-1} role="region" aria-label="原稿框选"
        onPointerDown={pointerDown(page)} onPointerMove={pointerMove(page)} onPointerUp={pointerUp} onPointerCancel={() => setGesture(null)}
        onPointerLeave={() => { if (!gesture) setHovered(current => current.question || current.figure ? {} : current); }}>
        {frames.flatMap(frame => frame.id === draft?.base ? [] : frame.parts.flatMap((part, index) => {
          if (part.page !== page) return [];
          const pulling = gesture && gesture.kind !== "draw" && gesture.question === frame.id && gesture.part === `${frame.id}:${index}` && gesture.moved;
          if (!pulling && !shownQuestion(frame.id)) return [];
          const box = pulling ? gestureBox(gesture) : part.box, chosen = selectedFrame?.id === frame.id, badge = badgeOf(frame.name);
          const tools = chosen && !gesture && index === Math.min(selected!.part, frame.parts.length - 1) && (rereadable || frame.splittable);
          return [<div key={`${frame.id}:${index}`} data-question={frame.id} data-index={index}
            className={`pdf-frame is-question${chosen ? " is-selected" : ""}${frame.id === pointedQuestion || frame.id === selectedQuestion ? " is-hovered" : ""}${taken.has(frame.id) ? " is-taken" : ""}`}
            style={style(box)}>
            {badge ? <span className={`pdf-frame-number${numberInside(frame, page, box) ? " is-inside" : ""}`}>{index ? `${badge} 续` : badge}</span> : null}
            {chosen && !gesture ? <>
              {EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />)}
              {tools ? <span className={`pdf-frame-tools source-capture-bar${box[1] < 30 ? " is-below" : ""}`} onPointerDown={event => event.stopPropagation()}>
                {rereadable ? <button type="button" disabled={busy} title={`用 ChalkLee AI 照原稿重新识别${questionName(frame.name)}，改正认错和漏掉的内容，可撤销`}
                  onClick={() => void reread(frame.id, frame.parts)}>重新识别</button> : null}
                {frame.splittable ? <button type="button" disabled={busy} title="拆成单独的题，材料留在原处，题号不变" onClick={() => split(frame.id)}><Ungroup size={14} aria-hidden="true" />拆开</button> : null}
              </span> : null}
            </> : null}
          </div>];
        }))}
        {figures.flatMap(figure => {
          if (figure.page !== page) return [];
          const pulling = gesture && gesture.kind !== "draw" && gesture.figure === figure.id && gesture.moved;
          if (!pulling && !shownFigure(figure)) return [];
          const box = pulling ? gestureBox(gesture) : figure.box, chosen = selected?.figure && selected.id === figure.id;
          return [<div key={`figure:${figure.id}`} data-figure={figure.id} title={chosen ? "拖动边框，重新截取这张图" : undefined}
            className={`pdf-frame is-figure${chosen ? " is-selected" : ""}${hovered.figure === figure.id ? " is-hovered" : ""}${taken.has(figure.id) ? " is-taken" : ""}`}
            style={style(box)}>
            {chosen && !gesture ? EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />) : null}
          </div>];
        })}
        {draft?.parts.flatMap(part => {
          if (part.page !== page) return [];
          const moving = gesture && gesture.kind !== "draw" && !gesture.question && !gesture.figure && gesture.part === part.id && gesture.moved;
          const box = moving ? gestureBox(gesture) : part.box, active = part.id === draft.active;
          return [<div key={part.id} data-draft={part.id} className="pdf-frame is-draft" style={style(box)}>
            {active && !gesture ? <>
              {EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />)}
              <span className={`pdf-frame-tools source-capture-bar${box[1] < 30 ? " is-below" : ""}`} onPointerDown={event => event.stopPropagation()}>
                {actions.filter(action => action !== "screenshot").map(button)}
                {offers.recognize ? <button type="button" disabled={busy || Boolean(offers.recognize.reason)}
                  title={offers.recognize.reason ?? `用 ChalkLee AI 把框里的题目转成可编辑的题目，放在${offers.recognize.place}`} onClick={() => void recognize()}>识别成题目</button> : null}
                {single ? button("screenshot") : null}
                {single && !smart && target.mode !== "copy" ? <button type="button" disabled={busy} onClick={() => void screenshot(true)}>复制</button> : null}
                <button type="button" aria-label="取消" title="取消（Esc）" disabled={busy} onClick={() => setDraft(null)}><X size={14} aria-hidden="true" /></button>
              </span>
            </> : null}
          </div>];
        })}
        {drawing && gesture.page === page ? <div className="pdf-frame is-drawing" style={style(boxBetween(gesture.from, gesture.to))} /> : null}
      </div>, element, `question-frames-${page}`))}
  </>;
}
