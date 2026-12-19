import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { ImageCaptureTarget, PreviewController, SourceFrameChoice, SourceFrameFollow, SourceFrameLayer, SourceFrameOffer, SourceFrameShot } from "../viewers/types";
import type { ImportFollowUpItem } from "../../../shared/conversion/types";
import { captureDocumentBoxes, caretInNoteOf, DocumentFrameLayer, documentBoxAt, FrameTag, noteCaret, type DocumentBox } from "./DocumentFrames";
import { FrameHint, FrameSendBar, handOffFrames, type FrameDockRefs, type FrameHandOffApi, type FramePlaceItem, type FrameSendBarHandle } from "./FrameSendBar";
import type { SourceBox } from "../editor/sourceLinks";
import { writePngToClipboard } from "./sourceCapture";

type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
const EDGES: Edge[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** Smaller than this on screen, a drag is a click. */
const LEAST_PX = 10;
const DEFAULT_TARGET: ImageCaptureTarget = { mode: "copy", label: "复制" };
/** What a picture framed for ChalkLee AI to read is drawn at: enough for small print, light to send. */
const READING_DPI = 200;
/** What a box's screenshot button says, by where the picture goes. */
/** Where a screenshot of a framed place goes: copied rather than put at the end of a converted document, far from it. */
export function framedCaptureTarget(controller: PreviewController | null | undefined): ImageCaptureTarget {
  const target = controller?.imageCaptureTarget?.();
  return !target || target.mode === "insert" && target.atEnd ? DEFAULT_TARGET : target;
}
export const CAPTURE_LABELS: Record<ImageCaptureTarget["mode"], string> = { insert: "插入截图", replace: "替换所选图片", copy: "复制截图" };

/**
 * A box the teacher drew on the original, or on the document beside it (`doc`), kept until the places are sent or the
 * teacher takes it away: more boxes are more places, or the rest of a place on another page or column. `choice`: what of
 * the document a box drawn on it right after stands for, where the original's page keeps no places.
 */
interface FrameBox { id: string; page: number; box: SourceBox; choice?: SourceFrameChoice; doc?: DocumentBox; followUp?: string }
type Gesture =
  | { kind: "draw"; page: number; surface: HTMLElement; from: [number, number]; to: [number, number] }
  | { kind: "move" | "resize"; edge?: Edge; part: string; page: number; surface: HTMLElement; from: [number, number]; to: [number, number]; box: SourceBox; moved: boolean };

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
  /** A place to check to frame on the document, with the others framed. */
  followUp?: FollowUpFrameRequest | null;
  /** How ChalkLee AI's run on boxes framed for places to check is followed, by their keys. */
  follow?(keys: string[]): SourceFrameFollow | undefined;
  /** Handing the places to an AI app outside ChalkLee where no model service is set up. */
  handOff?: FrameHandOffApi | null;
  /** Centers the framing hint and send dock across the document + original pair. */
  dockRefs?: FrameDockRefs | null;
  onClose(): void;
  onNotice(message: string, alert?: boolean): void;
}

/**
 * Correcting the conversion on the PDF original beside the document. Each box drawn on the original, or on the document,
 * stays until it is sent or taken away: the teacher frames each place to put right, one after another, with a note on
 * any and one for all of them, and sends them to ChalkLee AI at once, each read in place of what of the document it
 * stands for — what the conversion said is printed in it, or what a box on the document beside it holds, marked in the
 * document before anything is done — or, where the document lacks it, put where it is printed; on a page that keeps no
 * places, ChalkLee AI finds what it is of itself. A box on the original is also a screenshot.
 */
export function SourceQuestionFrames({ sourceController, documentController, sourceId, followUp, follow, handOff, dockRefs, onClose, onNotice }: SourceQuestionFramesProps) {
  const [layers, setLayers] = useState<SourceFrameLayer[]>([]);
  useEffect(() => sourceController.sourceFrameLayers?.(setLayers), [sourceController]);
  // What the boxes stand for changes with the document.
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!documentController?.setDocumentChangeListener) return;
    documentController.setDocumentChangeListener(() => setTick(value => value + 1));
    return () => documentController.setDocumentChangeListener?.(null);
  }, [documentController]);

  const [boxes, setBoxes] = useState<FrameBox[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  // Apart from the boxes, so that typing one changes nothing the boxes offer.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [said, setSaid] = useState("");
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [busy, setBusy] = useState(false);
  // Boxes on the document hide while it is pictured.
  const [documentHidden, setDocumentHidden] = useState(false);
  const [target, setTarget] = useState<ImageCaptureTarget>(() => framedCaptureTarget(documentController));
  const sendBar = useRef<FrameSendBarHandle>(null);

  // Where a screenshot goes follows what is selected in the document.
  useEffect(() => {
    const refresh = () => {
      const next = framedCaptureTarget(documentController);
      setTarget(old => old.mode === next.mode && old.label === next.label ? old : next);
    };
    refresh();
    let pending = 0;
    const schedule = () => { if (!pending) pending = window.requestAnimationFrame(() => { pending = 0; refresh(); }); };
    document.addEventListener("selectionchange", schedule);
    document.addEventListener("pointerup", schedule);
    return () => { document.removeEventListener("selectionchange", schedule); document.removeEventListener("pointerup", schedule); window.cancelAnimationFrame(pending); };
  }, [documentController]);

  /** The boxes are these from now, `id` the one at hand (by default the last drawn). */
  const settle = useCallback((list: FrameBox[], id?: string) => {
    setBoxes(list);
    setCurrent((list.find(item => item.id === id) ?? list.at(-1))?.id ?? null);
    setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => list.some(item => item.id === key))));
  }, []);
  /** Takes boxes away: once sent, or by the teacher. The box at hand stays so unless it goes. */
  const remove = useCallback((ids: readonly string[]) => {
    const list = boxes.filter(item => !ids.includes(item.id));
    setBoxes(list);
    setNotes(old => Object.fromEntries(Object.entries(old).filter(([key]) => !ids.includes(key))));
    if (current && ids.includes(current)) setCurrent(null);
    if (!list.length) setSaid("");
  }, [boxes, current]);
  // The box drawn last, whose note the teacher can type straight away.
  const freshRef = useRef<string | null>(null);
  // A place to check that the document has no place for: what the check says goes with the next box drawn.
  const pendingRef = useRef<{ key: string; note: string } | null>(null);
  /** The check waiting for a box goes with this one drawn. */
  const withPending = useCallback(<T extends { id: string; followUp?: string }>(box: T): T => {
    const pending = pendingRef.current;
    if (!pending) return box;
    pendingRef.current = null;
    setNotes(old => ({ ...old, [box.id]: pending.note }));
    return { ...box, followUp: pending.key };
  }, []);

  const currentBox = boxes.find(item => item.id === current) ?? null;
  // Boxes on the document come after those on the original.
  const area = useMemo(() => {
    const printed = boxes.filter(item => !item.doc), framed = boxes.filter(item => item.doc);
    if (!boxes.length) return null;
    return {
      ids: [...printed, ...framed].map(item => item.id),
      parts: printed.map(({ page, box, choice }) => ({ page, box, ...(choice ? { choice } : {}) })),
      ...(framed.length ? { documents: framed.map(item => ({ blocks: item.doc!.blocks, after: item.doc!.after })) } : {}),
      sourceId
    };
  }, [boxes, sourceId]);
  // The places the boxes are; the document changing can join or part them.
  const groups = useMemo(() => !area ? [] : documentController?.sourceFrameGroups?.(area) ?? [area.ids.map((_, index) => index)],
    [area, documentController, tick]);
  /** Each box's place, counted as the original is read, where there is more than one. */
  const numbers = new Map<string, number>();
  if (area && groups.length > 1) groups.forEach((group, index) => group.forEach(at => numbers.set(area.ids[at], index + 1)));
  const [offer, setOffer] = useState<SourceFrameOffer | null>(null);
  useEffect(() => { setOffer(area && !busy ? documentController?.sourceFrameOffer?.(area) ?? null : null); }, [area, busy, documentController, tick]);
  // What sending changes is marked in the document.
  const changedKey = offer && !offer.reason && !gesture ? offer.ids.join(" ") : "";
  useEffect(() => { documentController?.showSourceTargets?.(changedKey ? changedKey.split(" ") : []); }, [changedKey, documentController]);
  useEffect(() => () => documentController?.showSourceTargets?.([]), [documentController]);

  /** Runs one thing done with what is framed, one at a time. */
  const run = useCallback(async <T,>(work: () => Promise<T>, otherwise: T): Promise<T> => {
    if (busy) return otherwise;
    setBusy(true);
    try { return await work(); }
    catch (error) { onNotice(error instanceof Error ? error.message : "操作失败，请重试", true); return otherwise; }
    finally { setBusy(false); }
  }, [busy, onNotice]);

  // A screenshot is of the box at hand, as it shows on screen; it is done with after.
  const screenshot = useCallback((copy: boolean) => run(async () => {
    if (!current || !sourceController.captureRect) return;
    const element = layers.map(layer => layer.element.querySelector<HTMLElement>(`[data-draft="${current}"]`)).find(Boolean);
    const rect = element?.getBoundingClientRect();
    const captured = rect ? await sourceController.captureRect({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }) : null;
    if (!captured) { onNotice("请在原稿页面内框选要截取的区域", true); return; }
    const mode = copy ? "copy" : framedCaptureTarget(documentController).mode;
    if ((mode === "replace" || mode === "insert") && documentController?.applyCapturedImage?.(captured, mode)) { remove([current]); return; }
    await writePngToClipboard(captured.data);
    onNotice("已复制截图，可粘贴到文档中");
    remove([current]);
  }, undefined), [current, documentController, layers, onNotice, remove, run, sourceController]);

  /** Each place's picture, its boxes one under another, and what is framed with the teacher's notes; null where one cannot be. */
  const shoot = useCallback(async () => {
    if (!area || !offer || offer.reason || !documentController) return null;
    const own = area.parts.length, noted = (index: number) => notes[area.ids[index]]?.trim() ?? "";
    const given = {
      ...area, parts: area.parts.map((part, index) => ({ ...part, note: noted(index) })),
      ...(area.documents ? { documents: area.documents.map((box, index) => ({ ...box, note: noted(own + index) })) } : {}),
      ...(said.trim() ? { said: said.trim() } : {})
    };
    const shots: SourceFrameShot[] = [];
    const scroller = documentController.scrollElement?.();
    for (const group of documentController.sourceFrameGroups?.(given) ?? offer.groups) {
      // A place is pictured from the original where it is framed there, else from the document.
      const printed = group.filter(index => index < own);
      const image = printed.length ? await sourceController.captureSourceParts?.(printed.map(index => ({ page: given.parts[index].page, box: given.parts[index].box })), READING_DPI)
        : scroller ? await captureDocumentBoxes(scroller, group.flatMap(index => boxes.find(item => item.id === area.ids[index])?.doc ?? []), setDocumentHidden) : null;
      if (!image) { onNotice(printed.length ? "请在原稿页面内框选要修改的地方" : "请在文档页面内框选要修改的地方", true); return null; }
      shots.push({ image, boxes: group });
    }
    return { shots, given, ids: area.ids };
  }, [area, boxes, documentController, notes, offer, onNotice, said, sourceController]);
  /** ChalkLee AI puts all the places right at once. */
  const send = useCallback(() => void run(async () => {
    const taken = await shoot();
    if (!taken || !documentController) return;
    const keys = [...new Set(boxes.flatMap(item => item.followUp && taken.ids.includes(item.id) ? [item.followUp] : []))];
    if (documentController.recognizeSourceFrame?.(taken.shots, taken.given, keys.length ? follow?.(keys) : undefined)) remove(taken.ids);
    else onNotice("框出的地方现在不能修改，请重新框选后再试", true);
  }, undefined), [boxes, documentController, follow, onNotice, remove, run, shoot]);
  /** An AI app outside ChalkLee is told how to put the places right, the pictures put in the document for it. */
  const handOn = useCallback(() => run(async () => {
    const taken = await shoot();
    if (!taken || !documentController || !handOff) return "none" as const;
    const result = await handOffFrames(documentController, taken.shots, taken.given, handOff);
    if (result === "none") onNotice("框出的地方现在不能交出，请重新框选后再试", true);
    if (result === "copied") { remove(taken.ids); onNotice("已复制，粘贴到 WorkBuddy 等外部 AI 应用中发送，改好后在文档里核对"); }
    return result;
  }, "none" as const), [documentController, handOff, onNotice, remove, run, shoot]);

  /**
   * A box drawn on the document is another place to put right, or with boxes on the original over the same of the
   * document, the rest of one. Drawn right after a box on a page that keeps no places, it is what that box stands for.
   */
  const drawOnDocument = useCallback((doc: DocumentBox) => {
    let list = boxes;
    const atHand = list.find(item => item.id === current);
    if (atHand && !atHand.doc && doc.blocks.length && !documentController?.sourceFramePlaced?.({ page: atHand.page, box: atHand.box }, sourceId)) {
      const choice = documentController?.documentFrameChoice?.(doc.blocks);
      if (choice) list = list.map(item => item.id === atHand.id ? { ...item, choice } : item);
    }
    const box = withPending<FrameBox>({ id: newPartId(), page: 0, box: [0, 0, 0, 0], doc });
    freshRef.current = box.id;
    settle([...list, box], box.id);
  }, [boxes, current, documentController, settle, sourceId, withPending]);
  // A place to check is framed on the document, what the check says in its note with the caret after it, for the teacher
  // to say what is wrong. Where the document has no such place, as a question not converted, the check goes with the next
  // box the teacher draws, on the original.
  const followUpSeen = useRef(0);
  useEffect(() => {
    if (!followUp || followUp.seq === followUpSeen.current || !documentController) return;
    followUpSeen.current = followUp.seq;
    pendingRef.current = null;
    const known = boxes.find(item => item.followUp === followUp.key);
    if (known) { setCurrent(known.id); caretInNoteOf(known.id); return; }
    const scroller = documentController.scrollElement?.();
    const rect = documentController.conversionPlaceRect?.(followUp.item);
    const doc = rect && scroller ? documentBoxAt(documentController, scroller, rect) : null;
    if (!doc) {
      // Not in the document, as a question not converted, it is framed where it is printed on the original: by its
      // printed number where the page has text, else between the questions before and after it; else the check waits
      // for the box the teacher draws.
      const { key, note, item, seq } = followUp, { question } = item;
      const wait = () => {
        pendingRef.current = { key, note };
        onNotice("文档里没有这一处：在原稿上框出它，核对原因会写进说明");
      };
      if (!question || item.sourceId && item.sourceId !== sourceId) { wait(); return; }
      const between = documentController.missingQuestionArea?.(question, sourceId ?? "original") ?? null;
      const pages = [...new Set([between?.page, item.page].filter((page): page is number => !!page))];
      void (async () => {
        let found: { page: number; box: SourceBox } | null = null;
        for (const page of pages) {
          const box = await sourceController.printedQuestionRegion?.(page, question, documentController.printedBoxes?.(page, sourceId ?? "original")).catch(() => null);
          if (box) { found = { page, box }; break; }
        }
        found ??= between;
        if (followUpSeen.current !== seq) return;
        if (!found) { wait(); return; }
        const { page, box } = found;
        const id = newPartId();
        freshRef.current = id;
        setBoxes(list => [...list, { id, page, box, followUp: key }]);
        setCurrent(id);
        setNotes(old => ({ ...old, [id]: note }));
        sourceController.showSourceRegion?.({ page, box });
        // Drawn round what the page prints there once the page is drawn, as it measures the same twice running, unless
        // the teacher has moved it by then.
        const fit = (tries: number, last?: string) => window.setTimeout(() => {
          const surface = sourceController.scrollElement?.()?.querySelector<HTMLElement>(`.page[data-page-number="${page}"]`);
          const fitted = surface ? inkBounds(surface, box) : box, measured = fitted === box ? undefined : fitted.map(value => value.toFixed(1)).join();
          if (!measured || measured !== last) { if (tries) fit(tries - 1, measured); return; }
          setBoxes(list => list.map(item => item.id === id && item.box === box ? { ...item, box: fitted } : item));
        }, 150);
        fit(30);
      })();
      return;
    }
    const id = newPartId();
    freshRef.current = id;
    settle([...boxes, { id, page: 0, box: [0, 0, 0, 0], doc, followUp: followUp.key }], id);
    setNotes(old => ({ ...old, [id]: followUp.note }));
    // Only on a new request: the boxes changing is no new place to frame.
  }, [followUp, documentController]);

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
        // Step by step: close the places list, out of a note, the box being drawn, the box at hand, then framing.
        if (sendBar.current?.closeList()) return;
        if (typing && active?.closest(".frame-send-bar, .source-capture-bar, .pdf-frame-tools")) active.blur();
        else if (gesture) setGesture(null);
        else if (current) setCurrent(null);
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
      if (typing || !boxes.length || command || event.altKey) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        sendBar.current?.send();
      } else if ((event.key === "Delete" || event.key === "Backspace") && current) {
        event.preventDefault();
        remove([current]);
      }
    };
    window.addEventListener("keydown", handle, true);
    return () => window.removeEventListener("keydown", handle, true);
  }, [boxes.length, busy, current, documentController, gesture, onClose, remove]);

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
    const part = drafted ? boxes.find(item => item.id === drafted) : undefined;
    if (part) {
      setCurrent(part.id);
      setGesture({ kind: edge ? "resize" : "move", edge, part: part.id, page, surface, from, to: from, box: part.box, moved: false });
      return;
    }
    setGesture({ kind: "draw", page, surface, from, to: from });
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
    const page = done.surface.closest<HTMLElement>(".page") ?? done.surface;
    if (done.kind === "draw") {
      const box = boxBetween(done.from, done.to);
      // A click lets go of the box at hand; the boxes stay.
      if (box[2] / 1000 * rect.width < LEAST_PX || box[3] / 1000 * rect.height < LEAST_PX) { setCurrent(null); return; }
      // Each box drawn is kept with those drawn before, as another place to put right or the rest of one.
      const part = withPending<FrameBox>({ id: newPartId(), page: done.page, box: inkBounds(page, box) });
      freshRef.current = part.id;
      settle([...boxes, part], part.id);
      return;
    }
    if (!done.moved) return;
    const box = gestureBox(done);
    setBoxes(list => list.map(item => item.id === done.part ? { ...item, box } : item));
  };

  const style = (box: SourceBox) => ({ left: `${box[0] / 10}%`, top: `${box[1] / 10}%`, width: `${box[2] / 10}%`, height: `${box[3] / 10}%` });
  const drawing = gesture?.kind === "draw";
  const noteRef = useCallback((input: HTMLInputElement | null) => {
    // The note of a box just drawn takes what is typed straight away.
    if (input && input.dataset.box === freshRef.current) { freshRef.current = null; noteCaret(input); }
  }, []);
  /** The bar of the box at hand: its note, a screenshot where it is on the original, and taking it away. */
  const toolsOf = (part: FrameBox) => <>
    <input ref={noteRef} className="pdf-frame-note" data-box={part.id} placeholder="这一处的说明" aria-label="这一处的说明" disabled={busy}
      value={notes[part.id] ?? ""} onChange={event => { const value = event.target.value; setNotes(old => ({ ...old, [part.id]: value })); }}
      onKeyDown={event => {
        // Enter finishes the note; Cmd/Ctrl+Enter sends straight away.
        if (event.key !== "Enter" || event.nativeEvent.isComposing || event.shiftKey) return;
        event.preventDefault();
        if (event.metaKey || event.ctrlKey) {
          sendBar.current?.send();
          return;
        }
        event.currentTarget.blur();
      }} />
    {part.doc ? null : <>
      <button type="button" disabled={busy} onClick={() => void screenshot(false)}>{CAPTURE_LABELS[target.mode]}</button>
      {target.mode !== "copy" ? <button type="button" disabled={busy} onClick={() => void screenshot(true)}>复制</button> : null}
    </>}
    <button type="button" aria-label="删除这个框" title="删除这个框（Delete）" disabled={busy} onClick={() => remove([part.id])}><X size={14} aria-hidden="true" /></button>
  </>;
  const focusBox = useCallback((box: FrameBox) => {
    setCurrent(box.id);
    if (box.doc) {
      const pane = documentController?.scrollElement?.();
      if (pane) pane.scrollTo({ top: Math.max(0, box.doc.top - Math.max(24, (pane.clientHeight - box.doc.height) / 3)), behavior: "smooth" });
      return;
    }
    if (sourceController.showSourceRegion) sourceController.showSourceRegion({ page: box.page, box: box.box });
    else sourceController.goToPage(box.page);
  }, [documentController, sourceController]);
  const placeItems = useMemo<FramePlaceItem[]>(() => {
    if (!area || !boxes.length) return [];
    const effective = groups.length ? groups : [area.ids.map((_, index) => index)];
    const items: FramePlaceItem[] = [];
    effective.forEach((group, index) => {
      const placeIds = group.map(at => area.ids[at]).filter(Boolean);
      const placeBoxes = placeIds.map(id => boxes.find(item => item.id === id)).filter((item): item is FrameBox => Boolean(item));
      if (!placeBoxes.length) return;
      const primary = placeBoxes.find(item => item.id === current) ?? placeBoxes[0];
      const note = [...new Set(placeIds.map(id => notes[id]?.trim()).filter(Boolean))].join("；");
      items.push({
        key: placeIds.join(","),
        number: index + 1,
        note,
        active: placeBoxes.some(item => item.id === current),
        onFocus: () => focusBox(primary),
        onRemove: () => remove(placeIds)
      });
    });
    return items;
  }, [area, boxes, current, focusBox, groups, notes, remove]);
  const documentBoxes = boxes.flatMap(item => item.doc ? [{ id: item.id, ...item.doc }] : []);
  return <>
    {!boxes.length ? <FrameHint dockRefs={dockRefs}>在原稿或文档上框出要修正的地方，可框多处，Esc 退出</FrameHint>
      : <FrameSendBar ref={sendBar} offer={offer} places={placeItems} said={said} onSaid={setSaid} busy={busy} hidden={documentHidden} dockRefs={dockRefs} onClear={() => settle([])}
        onSend={send} onHandOff={handOn} handOff={handOff ?? null} />}
    {layers.map(({ page, element }) => createPortal(
      <div className={`pdf-frame-surface${drawing ? " is-drawing" : ""}`} tabIndex={-1} role="region" aria-label="原稿框选"
        onPointerDown={pointerDown(page)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => setGesture(null)}>
        {boxes.flatMap(part => {
          if (part.page !== page || part.doc) return [];
          const moving = gesture && gesture.kind !== "draw" && gesture.part === part.id && gesture.moved;
          const box = moving ? gestureBox(gesture) : part.box, active = part.id === current;
          return [<div key={part.id} data-draft={part.id} className={`pdf-frame is-draft${active ? " is-current" : ""}`} style={style(box)}
            title={active ? undefined : notes[part.id]?.trim() || undefined}>
            <FrameTag number={numbers.get(part.id)} note={active ? undefined : notes[part.id]} />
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
      numbers={numbers} notes={notes} busy={busy} hidden={documentHidden} revision={tick} tools={currentBox?.doc && !gesture ? toolsOf(currentBox) : null}
      onDraw={drawOnDocument} onPick={setCurrent}
      onAdjust={(id, doc) => setBoxes(list => list.map(item => item.id === id ? { ...item, doc } : item))} /> : null}
  </>;
}
