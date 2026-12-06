import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type {
  ImageCaptureTarget, PreviewController, SourceCapturedImage, SourceFigureFrame, SourceFigureOffer, SourceFrameChoice, SourceFrameFollow, SourceFrameLayer, SourceFrameOffer,
  SourceFrameShot, SourceMissingOffer, SourceQuestionFrame, SourceReplaceOffer, SourceTarget
} from "../viewers/types";
import type { ImportFollowUpItem } from "../../../shared/conversion/types";
import { captureDocumentBoxes, DocumentFrameLayer, documentBoxAt, type DocumentBox } from "./DocumentFrames";
import type { SourceBox, SourceRegionPart } from "../editor/sourceLinks";
import { writePngToClipboard } from "./sourceCapture";
import { captionNumbers, pageInk, splitFigureRow } from "./figurePlaces";

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: Edge[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** Smaller than this on screen, a drag is a click. */
const LEAST_PX = 10;
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };
/** What a picture framed for ChalkLee AI to read is drawn at: enough for small print, light to send. */
const READING_DPI = 200;

/**
 * A box the teacher drew on the original, kept until what is framed is read, or put right otherwise, or the teacher takes
 * it away: more boxes are more places to read at the same time, or the rest of a place on another page or column. A
 * picture's frame pulled to where it should have been cut is a box of that picture (`figure`), only to cut it again.
 * `choice`: what the teacher picked in the document for it while it was the box at hand.
 */
interface FrameBox { id: string; page: number; box: SourceBox; figure?: string; choice?: SourceFrameChoice; doc?: DocumentBox; followUp?: string }
/** The box at hand, and since when, as Date.now() gives it: what the teacher selects or clicks in the document after is for it. */
interface Current { id: string; since: number }
type Gesture =
  | { kind: "draw"; page: number; surface: HTMLElement; from: [number, number]; to: [number, number] }
  | { kind: "move" | "resize"; edge?: Edge; part: string; figure?: string; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; box: SourceBox; moved: boolean };
type Action = "move" | "replace" | "merge" | "place" | "read" | "screenshot";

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


/**
 * A place to check after converting, framed on the document for the teacher to send as it is, or put right first: its
 * key, and what the check says as the box's note.
 */
export interface FollowUpFrameRequest { item: ImportFollowUpItem; key: string; note: string; seq: number }

export interface SourceQuestionFramesProps {
  /** A PDF original that lays a layer over each page. */
  sourceController: PreviewController;
  documentController: PreviewController | null;
  /** Which of the document's originals is shown, of the paper and the answer file converted with it. */
  sourceId?: string;
  /** A place to check to frame on the document, as a new box at hand. */
  followUp?: FollowUpFrameRequest | null;
  /** How ChalkLee AI's run on boxes framed for places to check is followed, by their keys. */
  follow?(keys: string[]): SourceFrameFollow | undefined;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

/**
 * Correcting the conversion on the PDF original beside the document. A box drawn on the original is what is printed
 * there, taken as it is, and stays until it is done with: the teacher frames each place to put right, one after another,
 * with a note on any, and ChalkLee AI reads them all at once, each in place of what of the document it stands for — what
 * the teacher selected in the document for it, else the questions and lines the conversion said are printed in it,
 * marked in the document before anything is done — or, where the document lacks it, puts what it reads where it is
 * printed. Where the box at hand is plainly of something the document has as it should be, a change of its own needs no
 * reading: the pictures in it taken to the question their caption names, a picture cut again, a picture the document
 * lacks put in its question, or questions all printed in it made one question with what lies between them. Pictures are
 * framed where they were cut, as that place is exact; a question's place is not shown, as where the conversion put a line
 * can be a line off. Any box is also a screenshot.
 */
export function SourceQuestionFrames({ sourceController, documentController, sourceId, followUp, follow, onClose, onNotice }: SourceQuestionFramesProps) {
  const [layers, setLayers] = useState<SourceFrameLayer[]>([]);
  useEffect(() => sourceController.sourceFrameLayers?.(setLayers), [sourceController]);
  // The questions as framed are not shown; they change with the document, and with them what the same box would do.
  const [frames, setFrames] = useState<SourceQuestionFrame[]>([]);
  const [figures, setFigures] = useState<SourceFigureFrame[]>([]);
  useEffect(() => {
    if (!documentController?.setQuestionFramesListener || !sourceId) return;
    documentController.setQuestionFramesListener(sourceId, (nextFrames, nextFigures) => { setFrames(nextFrames); setFigures(nextFigures); });
    return () => documentController.setQuestionFramesListener?.(sourceId, null);
  }, [documentController, sourceId]);

  /** The picture selected on the original. */
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [boxes, setBoxes] = useState<FrameBox[]>([]);
  const [current, setCurrent] = useState<Current | null>(null);
  // Apart from the boxes, so that typing one changes nothing the boxes offer.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [busy, setBusy] = useState(false);
  // Boxes on the document hide while it is pictured.
  const [documentHidden, setDocumentHidden] = useState(false);
  const [target, setTarget] = useState<ImageCaptureTarget>(() => documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET);
  // A picture taken out, or undone, is let go of once the frames say so.
  useEffect(() => { setSelected(current => current && !figures.some(figure => figure.id === current) ? null : current); }, [figures]);

  // What the teacher selects in the document while boxes are drawn changes what they stand for.
  const hasBoxes = boxes.length > 0;
  const [selectionTick, setSelectionTick] = useState(0);
  const refreshTarget = useCallback(() => {
    const next = documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET;
    setTarget(current => current.mode === next.mode && current.label === next.label ? current : next);
    if (hasBoxes) setSelectionTick(tick => tick + 1);
  }, [documentController, hasBoxes]);
  useEffect(() => {
    refreshTarget();
    let pending = 0;
    const schedule = () => { if (!pending) pending = window.requestAnimationFrame(() => { pending = 0; refreshTarget(); }); };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerup", schedule);
    return () => { document.removeEventListener("selectionchange", schedule); document.removeEventListener("pointerup", schedule); window.cancelAnimationFrame(pending); };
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

  // The picture the teacher goes to in the document is selected here, unless boxes are being framed.
  const framingRef = useRef(false);
  framingRef.current = Boolean(hasBoxes || gesture);
  const figuresRef = useRef({ figures, bringIntoSight });
  figuresRef.current = { figures, bringIntoSight };
  useEffect(() => {
    if (!documentController?.setSourceTargetListener) return;
    documentController.setSourceTargetListener((goal: SourceTarget) => {
      if (framingRef.current) return;
      const { figures: pictures, bringIntoSight: bring } = figuresRef.current;
      const picture = goal.figure ? pictures.find(item => item.id === goal.figure) : undefined;
      setSelected(picture?.id ?? null);
      if (picture) bring(picture.page, picture.box);
    });
    return () => documentController.setSourceTargetListener?.(null);
  }, [documentController]);

  /** The boxes, with what the teacher picked in the document for the box at hand kept with it, as another is to be. */
  const keptChoices = useCallback((list: FrameBox[]) => {
    const choice = current && documentController?.sourceFrameChoice?.(current.since);
    return choice ? list.map(item => item.id === current!.id ? { ...item, choice } : item) : list;
  }, [current, documentController]);
  /** The boxes are these from now, `id` the one at hand (by default the last drawn), with what is picked for it from now. */
  const settle = useCallback((list: FrameBox[], id?: string) => {
    const next = list.find(item => item.id === id) ?? list.at(-1);
    setBoxes(list);
    setCurrent(next ? { id: next.id, since: Date.now() } : null);
    setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => list.some(item => item.id === key))));
  }, []);
  /** Takes boxes away: once done with, or by the teacher. The box at hand stays so unless it goes. */
  const remove = useCallback((ids: readonly string[]) => {
    const list = boxes.filter(item => !ids.includes(item.id));
    if (current && !ids.includes(current.id)) {
      setBoxes(list);
      setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => !ids.includes(key))));
    } else settle(list);
  }, [boxes, current, settle]);
  // The box drawn last, whose note the teacher can type straight away.
  const freshRef = useRef<string | null>(null);

  // ChalkLee AI reads all the boxes but pictures cut again; the box at hand counts what the teacher picks in the document now.
  const since = current?.since ?? 0, currentBox = boxes.find(item => item.id === current?.id) ?? null;
  // Boxes on the document come after those on the original.
  const area = useMemo(() => {
    const readable = boxes.filter(item => !item.figure && !item.doc), framed = boxes.filter(item => item.doc);
    if (!readable.length && !framed.length) return null;
    const ids = [...readable, ...framed].map(item => item.id), at = ids.indexOf(current?.id ?? "");
    return {
      ids,
      parts: readable.map(({ page, box, choice }) => ({ page, box, ...(choice ? { choice } : {}) })),
      ...(framed.length ? { documents: framed.map(item => ({ blocks: item.doc!.blocks, after: item.doc!.after })) } : {}),
      sourceId, ...(at >= 0 ? { active: at } : {})
    };
  }, [boxes, current?.id, sourceId]);
  // The places the boxes are; what the teacher picks in the document, and the document changing, can join or part them.
  const groups = useMemo(() => !area ? [] : documentController?.sourceFrameGroups?.(area, since) ?? [area.parts.map((_, index) => index)],
    [area, documentController, frames, selectionTick, since]);
  /** Each box's place, counted as the original is read, where there is more than one. */
  const numbers = new Map<string, number>();
  if (area && groups.length > 1) groups.forEach((group, index) => group.forEach(at => numbers.set(area.ids[at], index + 1)));
  // The place of the box at hand, which a change of its own is made from.
  const currentPlace = area?.active === undefined ? undefined : groups.find(group => group.includes(area.active!));
  const placed = !currentBox ? [] : currentBox.figure || !currentPlace || !area ? [currentBox]
    : currentPlace.flatMap(at => boxes.find(item => item.id === area.ids[at]) ?? []);
  const parts: SourceRegionPart[] = gesture ? [] : placed.filter(item => !item.doc).map(({ page, box }) => ({ page, box }));
  const partsKey = JSON.stringify(parts);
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
    frame: SourceFrameOffer | null;
    figures: SourceFigureOffer | null;
    replace: SourceReplaceOffer | null;
    missing: SourceMissingOffer | null;
    picture: boolean;
  }>({ merge: null, frame: null, figures: null, replace: null, missing: null, picture: false });
  const currentFigure = currentBox?.figure;
  useEffect(() => {
    const framed = JSON.parse(partsKey) as SourceRegionPart[];
    const none = { merge: null, frame: null, figures: null, replace: null, missing: null, picture: false };
    if (busy || !documentController) { setOffers(none); return; }
    const frame = area ? documentController.sourceFrameOffer?.(area, since) ?? null : null;
    // A place framed on the document alone has nothing of the original to change from: it is for ChalkLee AI to put right.
    if (!framed.length) { setOffers({ ...none, frame }); return; }
    if (read === null) { setOffers(none); return; }
    // Other places framed are read all at once from any box.
    const others = frame && frame.groups.length > 1 ? frame : null;
    // A picture's frame pulled is that picture cut again.
    if (currentFigure) {
      const picture = figures.find(item => item.id === currentFigure);
      const name = picture?.question ? frames.find(frame => frame.id === picture.question)?.name ?? "" : "";
      setOffers({ ...none, replace: { id: currentFigure, name } });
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
    const moving = documentController.sourceFigureOffer?.(framed, sourceId, since, read.numbers) ?? null;
    // Pictures taken to a question are not put together with what lies between, nor read again.
    if (moving) { setOffers({ ...none, figures: moving, frame: others }); return; }
    const picture = pictureLike(read.text);
    let replace = documentController.sourceReplaceOffer?.(framed, sourceId) ?? null;
    const missing = replace ? null : documentController.sourceMissingOffer?.(framed, sourceId) ?? null;
    // A box over the print of a question's one picture whose place is not known is of that picture.
    if (!replace && missing && picture && missing.unplacedFigure && framed.length === 1) replace = { id: missing.unplacedFigure, name: missing.name };
    // A picture cut again is not read again.
    setOffers({
      ...none, replace, picture,
      missing: replace || !picture || framed.length !== 1 ? null : missing,
      merge: replace ? null : documentController.sourceMergeOffer?.(framed, sourceId) ?? null,
      frame: replace ? others : frame
    });
    // The document changing (frames), or what is selected in it, can change what the same box would do.
  }, [area, busy, currentFigure, documentController, figures, frames, layers, partsKey, read, selectionTick, since, sourceId]);

  // The buttons the box at hand has, and the first of them that can be done, which Enter does: a change of its own first
  // where the box is plainly of one, as it needs no reading and keeps all the document has, unless the teacher wrote a
  // note on it for ChalkLee AI.
  const single = Boolean(currentBox && !currentBox.figure && !currentBox.doc);
  const note = current ? notes[current.id]?.trim() ?? "" : "";
  const actions: Action[] = [
    ...(offers.figures ? ["move" as const] : []),
    ...(offers.replace ? ["replace" as const] : []),
    ...(offers.merge ? ["merge" as const] : []),
    ...(offers.missing ? ["place" as const] : []),
    ...(offers.frame ? ["read" as const] : []),
    ...(single ? ["screenshot" as const] : [])
  ];
  const enabled = (action: Action) => action === "move" ? Boolean(offers.figures?.target && !offers.figures.reason)
    : action === "merge" ? Boolean(offers.merge && !offers.merge.reason)
      : action === "read" ? Boolean(offers.frame && !offers.frame.reason) : true;
  // Pictures that cannot be taken to a question are not screenshot by Enter either.
  const primary = note && enabled("read") && offers.frame ? "read" as const : offers.figures && !enabled("move") ? undefined : actions.find(enabled);
  // What the first button changes is marked in the document; a picture cut again is marked here too, where it is printed.
  const changed = !currentBox || gesture ? []
    : primary === "move" ? [offers.figures!.target!.id]
      : primary === "replace" ? [offers.replace!.id]
        : primary === "merge" ? offers.merge!.ids
          : primary === "place" ? [offers.missing!.id]
            : primary === "read" ? offers.frame!.ids : [];
  const changedKey = changed.join(" ");
  useEffect(() => { documentController?.showSourceTargets?.(changedKey ? changedKey.split(" ") : []); }, [changedKey, documentController]);
  useEffect(() => () => documentController?.showSourceTargets?.([]), [documentController]);

  // The box at hand's own picture, as drawn at full resolution: not as it shows on screen.
  const captureCurrent = useCallback(async (dpi = 300): Promise<{ image: SourceCapturedImage; part: SourceRegionPart } | null> => {
    if (!currentBox || !sourceController.captureSourceParts) return null;
    const part = { page: currentBox.page, box: currentBox.box };
    const image = await sourceController.captureSourceParts([part], dpi);
    return image && { image, part };
  }, [currentBox, sourceController]);
  /** Runs one change made from what is framed, one at a time. */
  const run = useCallback(async (work: () => Promise<void> | void) => {
    if (busy) return;
    setBusy(true);
    try { await work(); }
    catch (error) { onNotice(error instanceof Error ? error.message : "操作失败，请重试", true); }
    finally { setBusy(false); }
  }, [busy, onNotice]);
  // A change of its own made from the box at hand is done with the boxes of its place; the other boxes stay to be read.
  const placedIds = placed.map(item => item.id);

  const merge = useCallback(() => {
    if (!parts.length || busy || !offers.merge || offers.merge.reason) return;
    if (!documentController?.mergeSourceQuestions?.(parts, sourceId)) { onNotice("框里的内容不能合成一道题", true); return; }
    remove(placedIds);
  }, [busy, documentController, offers.merge, onNotice, parts, placedIds, remove, sourceId]);
  // A screenshot is of the box at hand, as it shows on screen.
  const capture = useCallback(async () => {
    const element = current ? layers.map(layer => layer.element.querySelector<HTMLElement>(`[data-draft="${current.id}"]`)).find(Boolean) : null;
    const rect = element?.getBoundingClientRect();
    if (!rect || !sourceController.captureRect) return null;
    return sourceController.captureRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
  }, [current, layers, sourceController]);
  // The original stays framed after a screenshot, as after any change, for the next place to put right.
  const screenshot = useCallback((copy: boolean) => run(async () => {
    if (!current) return;
    const captured = await capture();
    if (!captured) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
    const mode = copy ? "copy" : (documentController?.imageCaptureTarget?.() ?? DEFAULT_TARGET).mode;
    if ((mode === "replace" || mode === "insert") && documentController?.applyCapturedImage?.(captured, mode)) { remove([current.id]); return; }
    await writePngToClipboard(captured.data);
    onNotice("已复制截图，可粘贴到文档中");
    remove([current.id]);
  }), [capture, current, documentController, onNotice, remove, run]);
  /** ChalkLee AI reads all the boxes in place of what they stand for: each place from a picture of its boxes one under another. */
  const readFrame = useCallback(() => run(async () => {
    if (!area || !offers.frame || offers.frame.reason || !documentController) return;
    const own = area.parts.length, noted = (index: number) => notes[area.ids[index]]?.trim() ?? "";
    const given = {
      ...area, parts: area.parts.map((part, index) => ({ ...part, note: noted(index) })),
      ...(area.documents ? { documents: area.documents.map((box, index) => ({ ...box, note: noted(own + index) })) } : {})
    };
    const groups = documentController.sourceFrameGroups?.(given, since) ?? offers.frame.groups;
    const shots: SourceFrameShot[] = [];
    const scroller = documentController.scrollElement?.();
    for (const group of groups) {
      // A place is pictured from the original where it is framed there, else from the document.
      const printed = group.filter(index => index < own);
      const image = printed.length ? await sourceController.captureSourceParts?.(printed.map(index => ({ page: given.parts[index].page, box: given.parts[index].box })), READING_DPI)
        : scroller ? await captureDocumentBoxes(scroller, group.flatMap(index => boxes.find(item => item.id === area.ids[index])?.doc ?? []), setDocumentHidden) : null;
      if (!image) { onNotice(printed.length ? "请在原稿页面内框选要识别的区域" : "请在文档页面内框选要修改的地方", true); return; }
      shots.push({ image, boxes: group });
    }
    const keys = [...new Set(boxes.flatMap(item => item.followUp && area.ids.includes(item.id) ? [item.followUp] : []))];
    if (documentController.recognizeSourceFrame?.(shots, given, since, keys.length ? follow?.(keys) : undefined)) remove(area.ids);
    else onNotice("框里的内容现在不能识别，请重新框选后再试", true);
  }), [area, boxes, documentController, follow, notes, offers.frame, onNotice, remove, run, since, sourceController]);
  const moveFigures = useCallback(() => {
    if (!parts.length || busy || !offers.figures?.target || offers.figures.reason) return;
    const moved = documentController?.moveSourceFigures?.(parts, sourceId, since, read?.numbers ?? []);
    if (!moved) { onNotice("框里的图现在不能移动", true); return; }
    remove(placedIds);
    onNotice(`已把图移到${moved.name}；可撤销`);
  }, [busy, documentController, offers.figures, onNotice, parts, placedIds, read, remove, since, sourceId]);
  const replace = useCallback(() => run(async () => {
    const figure = offers.replace?.id;
    const captured = figure ? await captureCurrent() : null;
    if (!figure || !captured || !current) { onNotice("请在原稿页面内框选这张图", true); return; }
    if (!documentController?.replaceSourceFigure?.(figure, captured.image, captured.part, sourceId)) { onNotice("这张图现在不能替换", true); return; }
    remove([current.id]);
    setSelected(figure);
  }), [captureCurrent, current, documentController, offers.replace, onNotice, remove, run, sourceId]);
  const place = useCallback(() => run(async () => {
    const question = offers.missing;
    const captured = question ? await captureCurrent() : null;
    if (!question || !captured || !current) { onNotice("请在原稿页面内框选这张图", true); return; }
    if (!documentController?.placeSourceFigure?.(question.id, captured.image, captured.part, sourceId)) { onNotice("这张图现在不能放进这道题", true); return; }
    remove([current.id]);
  }), [captureCurrent, current, documentController, offers.missing, onNotice, remove, run, sourceId]);
  const act = useCallback((action: Action | undefined) => {
    if (action === "move") moveFigures();
    else if (action === "replace") void replace();
    else if (action === "merge") merge();
    else if (action === "place") void place();
    else if (action === "read") void readFrame();
    else if (action === "screenshot") void screenshot(false);
  }, [merge, moveFigures, place, readFrame, replace, screenshot]);

  /**
   * A box drawn on the document is another place to put right, or with boxes on the original over the same of the
   * document, the rest of one. Drawn right after a box on a page that keeps no places, it is what that box stands for.
   */
  const drawOnDocument = useCallback((doc: DocumentBox) => {
    let list = keptChoices(boxes);
    const atHand = list.find(item => item.id === current?.id);
    if (atHand && !atHand.doc && !atHand.figure && doc.blocks.length && !documentController?.sourceFramePlaced?.({ page: atHand.page, box: atHand.box }, sourceId)) {
      const choice = documentController?.documentFrameChoice?.(doc.blocks);
      if (choice) list = list.map(item => item.id === atHand.id ? { ...item, choice } : item);
    }
    const id = newPartId();
    freshRef.current = id;
    settle([...list, { id, page: 0, box: [0, 0, 0, 0], doc }], id);
    setSelected(null);
  }, [boxes, current?.id, documentController, keptChoices, settle, sourceId]);
  // A place to check is framed on the document as a box at hand, with what the check says as its note to put right.
  const followUpSeen = useRef(0);
  useEffect(() => {
    if (!followUp || followUp.seq === followUpSeen.current || !documentController) return;
    followUpSeen.current = followUp.seq;
    const known = boxes.find(item => item.followUp === followUp.key);
    if (known) { settle(keptChoices(boxes), known.id); return; }
    const rect = documentController.conversionPlaceRect?.(followUp.item), scroller = documentController.scrollElement?.();
    const doc = rect && scroller ? documentBoxAt(documentController, scroller, rect) : null;
    if (!doc) { onNotice("在文档里找不到这一处，请在文档上框出要修改的地方", true); return; }
    const id = newPartId();
    freshRef.current = id;
    settle([...keptChoices(boxes), { id, page: 0, box: [0, 0, 0, 0], doc, followUp: followUp.key }], id);
    setNotes(old => ({ ...old, [id]: followUp.note }));
    // Only on a new request: the boxes changing is no new place to frame.
  }, [followUp, documentController]);

  /** Where the keys go once the box at hand is let go of: the page it was on, for Enter and Esc to stay here. */
  const surfaceOf = useCallback((page?: number) => layers.find(layer => layer.page === page)?.element.querySelector<HTMLElement>(".pdf-frame-surface") ?? null, [layers]);
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const active = document.activeElement as HTMLElement | null;
      const typing = Boolean(active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable));
      if (event.key === "Escape") {
        // In the document, Esc is the document's own.
        if (typing && active?.closest(".ProseMirror")) return;
        event.preventDefault();
        event.stopPropagation();
        // A note written is kept: Esc only leaves it.
        if (typing && active?.classList.contains("pdf-frame-note") && (active as HTMLInputElement).value.trim()) { surfaceOf(currentBox?.page)?.focus({ preventScroll: true }); return; }
        // Step by step: the box being drawn, the box at hand, the picture selected, then framing.
        if (gesture) setGesture(null);
        else if (current) { remove([current.id]); surfaceOf(currentBox?.page)?.focus({ preventScroll: true }); }
        else if (selected) setSelected(null);
        else if (boxes.length) settle(boxes);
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
      if (typing || !current || command || event.altKey) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        act(primary);
      } else if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        remove([current.id]);
      }
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [act, boxes, busy, current, currentBox?.page, documentController, gesture, onClose, primary, remove, selected, settle, surfaceOf]);

  const least = (surface: HTMLElement): [number, number] => {
    const rect = surface.getBoundingClientRect();
    return [LEAST_PX / rect.width * 1000, LEAST_PX / rect.height * 1000];
  };
  /** The picture at a point of a page: the smallest that holds it. */
  const figureAt = (page: number, point: [number, number]) =>
    figures.filter(item => item.page === page && inside(point, item.box)).sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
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
    const part = drafted ? boxes.find(item => item.id === drafted) : undefined;
    if (part) {
      // A box pressed on is the one at hand: what the teacher picks in the document from now is for it.
      if (part.id !== current?.id) settle(keptChoices(boxes), part.id);
      setGesture({ kind: edge ? "resize" : "move", edge, part: part.id, figure: part.figure, page, surface, from, to: from, box: part.box, moved: false });
      return;
    }
    // A selected picture's frame pulled to where it should have been cut.
    const pictured = element.closest<HTMLElement>("[data-figure]")?.dataset.figure;
    const picture = edge && pictured ? figures.find(item => item.id === pictured) : undefined;
    if (picture) { setGesture({ kind: "resize", edge, part: `figure:${picture.id}`, figure: picture.id, page, surface, from, to: from, box: picture.box, moved: false }); return; }
    setGesture({ kind: "draw", page, surface, from, to: from });
  };
  const pointerMove = (page: number) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!gesture) {
      // The picture pointed at is framed, so what a click selects shows before it; not under a box drawn.
      const figure = (event.target as HTMLElement).closest("[data-draft]") ? null : figureAt(page, pointOn(event.currentTarget, event))?.id ?? null;
      setHovered(current => current === figure ? current : figure);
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
        // A click: on a picture, select it, and the document too, the focus staying here for Enter and Esc; the boxes
        // drawn stay, none at hand.
        const figure = figureAt(done.page, done.from);
        setSelected(figure?.id ?? null);
        if (figure) {
          if (current) { setBoxes(keptChoices(boxes)); setCurrent(null); }
          documentController?.selectSourceTarget?.({ figure: figure.id });
        }
        return;
      }
      // Each box drawn is kept with those drawn before, as another place to put right or the rest of one.
      const part = { id: newPartId(), page: done.page, box: inkBounds(page, box) };
      freshRef.current = part.id;
      settle([...keptChoices(boxes), part], part.id);
      setSelected(null);
      return;
    }
    if (!done.moved) return;
    const box = gestureBox(done);
    if (done.figure && done.part.startsWith("figure:")) {
      // The picture is cut again from the box pulled, in place of any box of it pulled before.
      const part = { id: newPartId(), page: done.page, box: inkBounds(page, box), figure: done.figure };
      settle([...keptChoices(boxes).filter(item => item.figure !== done.figure), part], part.id);
      setSelected(null);
      return;
    }
    setBoxes(list => list.map(item => item.id === done.part ? { ...item, box } : item));
  };

  const style = (box: SourceBox) => ({ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${box[2] / 10}%`, height: `${box[3] / 10}%` });
  const drawing = gesture?.kind === "draw";
  const taken = primary === "replace" && offers.replace ? offers.replace.id : null;
  const shownFigure = (figure: SourceFigureFrame) => !boxes.some(item => item.figure === figure.id)
    && (figure.id === selected || !gesture && hovered === figure.id || figure.id === taken);
  const frame = offers.frame;
  const readTitle = frame?.reason ?? (frame?.places
    ? `用 ChalkLee AI ${frame.fixes ? "对照原稿修改框出的" : "照原稿识别框里的"} ${frame.places.length} 处：${frame.places.join("；")}，可撤销`
    : frame?.fix
      ? frame.ids.length ? `用 ChalkLee AI 对照原稿修改文档里框出的${frame.replacing}，可撤销` : `用 ChalkLee AI 对照原稿，在${frame.place}补上漏掉的内容，可撤销`
      : frame?.replacing
        ? `用 ChalkLee AI 照原稿重新识别框里的内容，替换${frame.replacing}，可撤销`
        : `用 ChalkLee AI 把框里的内容识别成题目，放在${frame?.place ?? "文档里"}，可撤销`);
  const readLabel = !frame ? "" : frame.places ? `${frame.fixes ? "修改" : "识别"} ${frame.places.length} 处` : frame.fix ? "ChalkLee AI 修改" : frame.ids.length ? "重新识别" : "识别成题目";
  const captureLabel = actions.length > (single ? 1 : 0) ? { insert: "插入截图", replace: target.label, copy: "复制截图" }[target.mode] : target.label;
  // What a place to check says stands selected in its note, to type over where it is not what is wrong.
  const noteRef = useCallback((input: HTMLInputElement | null) => {
    if (input && input.dataset.box === freshRef.current) { freshRef.current = null; input.focus({ preventScroll: true }); input.select(); }
  }, []);
  const button = (action: Action) => {
    const kind = action === primary ? "primary" : undefined;
    if (action === "move" && offers.figures) return <button key={action} type="button" className={kind} disabled={busy || Boolean(offers.figures.reason) || !offers.figures.target}
      title={offers.figures.reason ?? `把框里的${offers.figures.count > 1 ? ` ${offers.figures.count} 张` : ""}图${offers.figures.from ? `从${offers.figures.from}` : ""}移到${offers.figures.target?.name ?? "其他题"}，可撤销`}
      onClick={moveFigures}>{offers.figures.target && !offers.figures.reason ? `移到${offers.figures.target.name}` : "移到其他题"}</button>;
    if (action === "replace") return <button key={action} type="button" className={kind} disabled={busy}
      title={`用框里的截图替换${offers.replace?.name ? `${questionName(offers.replace.name)}的` : "这张"}图，可撤销`} onClick={() => void replace()}>替换题图</button>;
    if (action === "merge" && offers.merge) return <button key={action} type="button" className={kind} disabled={busy || Boolean(offers.merge.reason)}
      title={offers.merge.reason ?? `把框里的${offers.merge.names}合成一道题，题号不变，可撤销`} onClick={merge}>合成一道题</button>;
    if (action === "place") return <button key={action} type="button" className={kind} disabled={busy}
      title={`把框里的图放进${questionName(offers.missing?.name ?? "")}，放在原稿中印在它前面的内容之后，可撤销`} onClick={() => void place()}>放进{questionName(offers.missing?.name ?? "")}</button>;
    if (action === "read" && frame) return <button key={action} type="button" className={kind} disabled={busy || Boolean(frame.reason)} title={readTitle}
      onClick={() => void readFrame()}>{readLabel}</button>;
    if (action === "screenshot") return <button key={action} type="button" className={kind} disabled={busy} onClick={() => void screenshot(false)}>{captureLabel}</button>;
    return null;
  };
  /** The bar of the box at hand: its note, what can be done from it, and taking it away. */
  const toolsOf = (part: FrameBox) => <>
    {frame && !part.figure ? <input ref={noteRef} className="pdf-frame-note" data-box={part.id} placeholder="补充说明" aria-label="补充说明" disabled={busy}
      value={notes[part.id] ?? ""} onChange={event => { const value = event.target.value; setNotes(old => ({ ...old, [part.id]: value })); }}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return;
        event.preventDefault();
        act(primary);
      }} /> : null}
    {actions.filter(action => action !== "screenshot").map(button)}
    {single ? button("screenshot") : null}
    {single && target.mode !== "copy" ? <button type="button" disabled={busy} onClick={() => void screenshot(true)}>复制</button> : null}
    <button type="button" aria-label="删除这个框" title="删除这个框（Esc）" disabled={busy} onClick={() => remove([part.id])}><X size={14} aria-hidden="true" /></button>
  </>;
  const documentBoxes = boxes.flatMap(item => item.doc ? [{ id: item.id, ...item.doc }] : []);
  return <>
    {!hasBoxes && !selected ? <div className="source-capture-hint" aria-live="polite">在原稿或文档上框出要修正的地方，可框多处，Esc 退出</div>
      : boxes.length > 1 && !gesture ? <div className="source-capture-hint has-action">
        <button type="button" disabled={busy} onClick={() => settle([])}><X size={14} aria-hidden="true" />全部清除</button>
      </div> : null}
    {layers.map(({ page, element }) => createPortal(
      <div className={`pdf-frame-surface${drawing ? " is-drawing" : ""}`} tabIndex={-1} role="region" aria-label="原稿框选"
        onPointerDown={pointerDown(page)} onPointerMove={pointerMove(page)} onPointerUp={pointerUp} onPointerCancel={() => setGesture(null)}
        onPointerLeave={() => { if (!gesture) setHovered(null); }}>
        {figures.flatMap(figure => {
          if (figure.page !== page) return [];
          const pulling = gesture && gesture.kind !== "draw" && gesture.part === `figure:${figure.id}` && gesture.moved;
          if (!pulling && !shownFigure(figure)) return [];
          const box = pulling ? gestureBox(gesture) : figure.box, chosen = selected === figure.id;
          return [<div key={`figure:${figure.id}`} data-figure={figure.id} title={chosen ? "拖动边框，重新截取这张图" : undefined}
            className={`pdf-frame is-figure${chosen ? " is-selected" : ""}${hovered === figure.id ? " is-hovered" : ""}${taken === figure.id ? " is-taken" : ""}`}
            style={style(box)}>
            {chosen && !gesture ? EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />) : null}
          </div>];
        })}
        {boxes.flatMap(part => {
          if (part.page !== page) return [];
          const moving = gesture && gesture.kind !== "draw" && gesture.part === part.id && gesture.moved;
          const box = moving ? gestureBox(gesture) : part.box, active = part.id === current?.id, number = numbers.get(part.id), written = notes[part.id]?.trim();
          return [<div key={part.id} data-draft={part.id} className={`pdf-frame is-draft${active ? " is-current" : ""}`} style={style(box)}
            title={!active && written ? written : undefined}>
            {number ? <span className="pdf-frame-number" aria-label={`第 ${number} 处`}>{number}</span> : null}
            {active && !gesture ? <>
              {EDGES.map(edge => <span key={edge} className={`source-capture-handle pdf-frame-handle ${edge}`} data-edge={edge} />)}
              <span className={`pdf-frame-tools source-capture-bar${box[1] < 30 ? " is-below" : ""}${box[0] + box[2] / 2 < 500 ? " is-left" : ""}`}
                onPointerDown={event => event.stopPropagation()}>
                {toolsOf(part)}
              </span>
            </> : null}
          </div>];
        })}
        {drawing && gesture.page === page ? <div className="pdf-frame is-drawing" style={style(boxBetween(gesture.from, gesture.to))} /> : null}
      </div>, element, `question-frames-${page}`))}
    {documentController ? <DocumentFrameLayer controller={documentController} boxes={documentBoxes} current={currentBox?.doc ? currentBox.id : null}
      numbers={numbers} notes={notes} busy={busy} hidden={documentHidden} tools={currentBox?.doc && !gesture ? toolsOf(currentBox) : null}
      onDraw={drawOnDocument} onPick={id => settle(keptChoices(boxes), id)}
      onAdjust={(id, doc) => setBoxes(list => list.map(item => item.id === id ? { ...item, doc } : item))} /> : null}
  </>;
}
