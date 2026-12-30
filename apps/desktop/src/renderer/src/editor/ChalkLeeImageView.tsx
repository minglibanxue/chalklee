import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { closeHistory } from "@tiptap/pm/history";
import { AlignCenter, AlignLeft, AlignRight, Crop, LoaderCircle, Sparkles, Trash2 } from "lucide-react";
import { createPortal } from "react-dom";
import { CHALKLEE_CROP_IMAGE_EVENT, CHALKLEE_IMAGE_BACKGROUND_EVENT, CHALKLEE_REPLACE_IMAGE_EVENT, observeChalkLeeImageSlot, type ChalkLeeImageBackgroundRequest } from "./imagePairs";
import { chalkLeePictureBackground } from "./imageFiles";
import { CHALKLEE_FULL_CROP, ChalkLeeImageCropFrame, chalkLeeTrimWhiteMargins, type ChalkLeeCropRect } from "./ChalkLeeImageCrop";
import { chalkLeeAlignAllImagesTransaction, chalkLeeAlignImageTransaction, chalkLeeImageAlignment, chalkLeeImageFollowsCss, chalkLeeImageLayoutTransaction, chalkLeeImageMode, chalkLeeImageOnOwnLine, chalkLeeImageRole, chalkLeeCanPairImages, chalkLeeImagePairs, chalkLeePairCandidates, chalkLeePairImagesTransaction, chalkLeeOwnPictureAlign, type ChalkLeeImageAlign, type ChalkLeeImageLayout } from "./imageLayout";
import { chalkLeeFreeFloat, imageBoxStyle, ownImageBox, shownImageAlign } from "./imagePlacement";
import { mountedPictureSlot, pageAtHeight, paperPictureDrop, rememberPictureDrop } from "./imageAnchors";
import { paperViewport } from "./paperViewport";
import { goToQuestionPicture, usePictureQuestion } from "./questionPictures";
import { chalkLeeQuestionNames } from "./questionNames";
import { useChalkLeeImageDrag } from "./imageDrag";
import { chalkLeeCanPutLoose } from "./intoQuestion";
import { openChalkLeePut } from "./putIntoQuestion";
import { dispatchChalkLeeFreeAuthoringStatus } from "./extensions/authoringShared";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { chalkLeeGraphicPicture, type ChalkLeeImageRedraw, type ChalkLeeSvgLabel } from "@chalklee/format";
import { AppSelect } from "../ui/AppSelect";
import { ChalkLeeCaption } from "./ChalkLeeCaption";
import { ChalkLeeImageText, type ImageTextTarget } from "./ChalkLeeImageText";
import { imageTextFind } from "./imageText";
import { CHALKLEE_IN_SELECTION, chalkLeeIsInSelection } from "./selectedObjects";
import { chalkLeeElementScale } from "./viewport";
import { chalkLeeClearOfLinesShift, chalkLeePictureBarPosition, chalkLeeRunningHole, chalkLeeTextLinesWithin } from "./floatingBarPlacement";
import { chalkLeeImageWidthPreset } from "./editing";
import { ChalkLeeImageRecognitionContext, chalkLeeRecognizableImage, useChalkLeeImageAssistant } from "./questionAssistant";
import { anchoredResize, chalkLeeImageSizeTransaction, constrainChalkLeeImageSize, resizeChalkLeeImage, typedPictureWidth, type ChalkLeeImageResizeGeometry, type ChalkLeeImageResizeHandle, type ChalkLeeImageSize } from "./imageResize";
import { figureStatus, type FigureStep } from "../../../shared/redraw/figureHistory";
import { ChalkLeeFigureRedrawsContext } from "./figureRedraws";
import { ChalkLeeImageDisplayContext, ChalkLeeImagePictureEditingContext } from "./imageDisplayUrls";

const noSubscription = () => () => {};
// The hidden editor lays out a width and ratio using one shared image.
// Even a separate empty SVG per size would keep a document per picture.
const sizingImage = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'/%3E";
const NO_STEPS: readonly FigureStep[] = [];

const handles = { nw: "左上角", ne: "右上角", sw: "左下角", se: "右下角" } as const;
const alignAllLabels = { left: "全部居左", center: "全部居中", right: "全部居右" } as const;
const alignTitles = { left: "图片左对齐", center: "图片居中", right: "图片右对齐" } as const;
const alignIcons = { left: AlignLeft, center: AlignCenter, right: AlignRight } as const;

const imageLayouts = [
  { value: "inline", label: "嵌入式", title: "像文字一样放在字间或单独成行" },
  { value: "wrap", label: "文字环绕", title: "拖动图片摆放位置，文字和选项从旁边绕过" }
] as const;

// A page can mount many picture portals in one React commit. Its listeners
// measure the whole visible flow, so notify them once after all portals attach.
const pendingLayouts = new WeakSet<HTMLElement>();
function pictureLayoutReady(content: HTMLElement) {
  if (pendingLayouts.has(content)) return;
  pendingLayouts.add(content);
  queueMicrotask(() => {
    pendingLayouts.delete(content);
    if (content.isConnected) content.dispatchEvent(new Event("chalklee:image-layout-ready"));
  });
}

export function ChalkLeeImageView({ editor, node, selected, decorations, getPos, updateAttributes, deleteNode }: NodeViewProps) {
  const inline = node.type.name === "imageInline";
  const layout: ChalkLeeImageLayout = inline ? "inline" : node.attrs.layout ?? "auto";
  const [slot, setSlot] = useState(() => node.attrs.pictureAnchor ? mountedPictureSlot(editor.view, String(node.attrs.id)) : null);
  const [deletePreview, setDeletePreview] = useState(false);
  const slotRef = useRef(slot);
  const [, refreshLayout] = useState(0);
  const drag = useChalkLeeImageDrag(editor, String(node.attrs.id));
  const toolsState = useRef<{ doc: typeof editor.state.doc; editable: boolean } | null>(null);
  toolsState.current = selected ? { doc: editor.state.doc, editable: editor.isEditable } : null;
  useEffect(() => observeChalkLeeImageSlot(editor.view.dom, String(node.attrs.id), target => {
    if (slotRef.current !== target) {
      slotRef.current = target;
      setSlot(target);
    }
    // Only the open toolbar needs fresh options when another picture or question changes.
    if (toolsState.current) {
      const doc = editor.state.doc, editable = editor.isEditable;
      if (toolsState.current.doc !== doc || toolsState.current.editable !== editable) {
        toolsState.current = { doc, editable };
        refreshLayout(value => value + 1);
      }
    }
  }), [editor, node.attrs.id, node.attrs.imagePairId]);
  const editable = selected && editor.isEditable;
  // Pairs across questions are not shown in columns, so columns offer none.
  const columns = editable ? Number(editor.view.dom.closest<HTMLElement>(".chalklee-paper")?.dataset.columnCount) || 1 : 0;
  const position = editable ? getPos() : undefined;
  const placed = typeof position === "number" && editor.state.doc.nodeAt(position)?.attrs.id === node.attrs.id;
  const role = placed ? chalkLeeImageRole(editor.state.doc, position) : inline ? "text" : "block";
  const candidates = columns === 1 && placed && (role === "figure" || role === "block") ? chalkLeePairCandidates(editor.state.doc, position) : undefined;
  const owner = candidates?.find(i => i.node.attrs.id === node.attrs.id);
  // In a row, the pictures before and after it can join it there; otherwise the picture can join its neighbours'.
  const row = owner && node.attrs.imagePairId ? chalkLeeImagePairs(editor.state.doc).find(pair => pair.images.some(image => image.node.attrs.id === node.attrs.id)) : undefined;
  const ends = row ? [row.images[0], row.images[row.images.length - 1]] : owner ? [owner, owner] : [];
  const neighbour = (index: number) => candidates?.find(i => i.index === index && (row
    ? chalkLeeCanPairImages(editor.state.doc, String(i.node.attrs.id), String(node.attrs.id), candidates)
    : chalkLeeCanPairImages(editor.state.doc, String(node.attrs.id), String(i.node.attrs.id), candidates)));
  const previous = ends.length ? neighbour(ends[0].index - 1) : undefined;
  const next = ends.length ? neighbour(ends[1].index + 1) : undefined;
  // Drawn beside the question before its own, a picture keeps its own placement; in a row of pictures it has none.
  const lifted = slot?.classList.contains("chalklee-image-lift") ?? false;
  const inRow = Boolean(slot) && !lifted;
  const [student, setStudent] = useState(false);
  useLayoutEffect(() => {
    if (!editable || !slot || !node.attrs.freeFloat) { setStudent(false); return; }
    const sync = () => setStudent(slot.dataset.studentPlacement === "true");
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(slot, { attributes: true, attributeFilter: ["data-student-placement"] });
    return () => observer.disconnect();
  }, [editable, slot, node.attrs.freeFloat]);
  const anchor = student ? node.attrs.studentAnchor ?? node.attrs.pictureAnchor : node.attrs.pictureAnchor;
  const questionId = usePictureQuestion(String(node.attrs.id), !inline && (chalkLeeFreeFloat(node.attrs) || !!node.attrs.imagePairId));
  const ownerName = editable && questionId ? chalkLeeQuestionNames(editor.state.doc).get(questionId) : undefined;
  const ownerLabel = ownerName === "题目" ? "查看原题" : ownerName === "题组" ? "查看题组" : ownerName ? `${ownerName}图` : undefined;
  const placement = placed && !node.attrs.imagePairId && !inRow ? chalkLeeImageAlignment(editor.state.doc, position) : null;
  // A picture left outside its question can go into it.
  const loose = placed && !questionId && !node.attrs.imagePairId && !chalkLeeFreeFloat(node.attrs) && chalkLeeCanPutLoose(editor.state);
  const currentLayout = chalkLeeImageMode(node);
  const canSeparate = !node.attrs.imagePairId && (currentLayout === "wrap" || inRow || role === "text" || role === "row");
  // Aligning a picture offers the same for the others, beside the button just clicked, until the picture is left.
  // A count, as setting the same value again may render without showing it, and the toolbar would miss the change.
  const [aligned, countAligned] = useState(0);
  useEffect(() => { if (!editable) countAligned(0); }, [editable]);
  const all = aligned && placement ? chalkLeeAlignAllImagesTransaction(editor.state, String(node.attrs.id)) : null, others = all?.changed ? all : null;
  const applyLayout = (value: "inline" | "wrap" | "line" | "block") => {
    // Reapplying the current mode could reset a floating anchor or split a picture row.
    if (value === currentLayout) { editor.view.focus(); return; }
    const side = role === "block" && node.attrs.textAlign === "left" ? "wrap-left" : "wrap-right";
    const id = String(node.attrs.id);
    const transaction = value === "line" ? chalkLeeImageOnOwnLine(editor.state, id)
      : chalkLeeImageLayoutTransaction(editor.state, id, value === "wrap" ? side : value);
    if (transaction) { editor.view.dispatch(transaction); editor.view.dispatch(closeHistory(editor.state.tr)); }
    editor.view.focus();
  };
  const align = (value: ChalkLeeImageAlign) => {
    const transaction = chalkLeeAlignImageTransaction(editor.state, String(node.attrs.id), value, student);
    if (transaction) { editor.view.dispatch(transaction); editor.view.dispatch(closeHistory(editor.state.tr)); }
    countAligned(count => count + 1);
    editor.view.focus();
  };
  const alignAll = () => {
    const all = chalkLeeAlignAllImagesTransaction(editor.state, String(node.attrs.id));
    if (all?.changed) {
      editor.view.dispatch(all.transaction); editor.view.dispatch(closeHistory(editor.state.tr));
      dispatchChalkLeeFreeAuthoringStatus(editor.view, "pictures-aligned", String(all.changed));
    }
    editor.view.focus();
  };
  const pairWith = (id: string) => {
    const transaction = row ? chalkLeePairImagesTransaction(editor.state, id, String(node.attrs.id)) : chalkLeePairImagesTransaction(editor.state, String(node.attrs.id), id);
    if (transaction) { editor.view.dispatch(transaction); editor.view.dispatch(closeHistory(editor.state.tr)); }
    editor.view.focus();
  };
  const [loaded, setLoaded] = useState(false);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const displayUrls = useContext(ChalkLeeImageDisplayContext);
  const picturesEditable = useContext(ChalkLeeImagePictureEditingContext);
  const source: string | null = node.attrs.src;
  const assetId: string | null = node.attrs.assetId;
  const redraw: ChalkLeeImageRedraw | null = node.attrs.redraw;
  const labels: ChalkLeeSvgLabel[] | null = !redraw && assetId ? node.attrs.svgText : null;
  const [textTarget, setTextTarget] = useState<ImageTextTarget | null>(null);
  useLayoutEffect(() => { if (!editable || !labels) setTextTarget(null); }, [editable, assetId, !!labels]);
  const textFind = labels ? imageTextFind(decorations) : undefined;
  const showText = labels && (editable && textTarget || textFind);
  const textSource = useMemo(() => showText && assetId ? displayUrls?.originalSvg(assetId) : null, [assetId, displayUrls, !!showText]);
  const redrawn = useMemo(() => redraw ? chalkLeeGraphicPicture(redraw.svg)
    : labels && assetId ? displayUrls?.textPicture(assetId, labels) : null, [redraw?.svg, displayUrls, assetId, labels]);
  // Left to the document's CSS, the picture stands wherever that puts it: the toolbar marks what is seen.
  const followsCss = placement !== null && chalkLeeImageFollowsCss(editor.state.doc, position!);
  const [shown, setShown] = useState<ChalkLeeImageAlign | null>(null);
  useLayoutEffect(() => {
    const figure = followsCss ? imageRef.current?.closest<HTMLElement>("[data-chalklee-image]") : null;
    setShown(figure ? shownImageAlign(figure, chalkLeeElementScale(figure)) : null);
  }, [followsCss, placement, layout, editor.state.doc.attrs.runtimeDesign]);
  const resource = !redrawn && !source && assetId;
  const sizingRatio = resource && node.attrs.widthPt > 0 ? displayUrls?.paginationRatio(editor, resource, getPos) : undefined;
  const releaseMeasurement = useRef<(() => void) | undefined>();
  const attachImage = useCallback((image: HTMLImageElement | null) => {
    releaseMeasurement.current?.();
    releaseMeasurement.current = undefined;
    imageRef.current = image;
    if (!image) return;
    if (sizingRatio) { image.src = sizingImage; return; }
    const measured = !redrawn && !source && assetId ? displayUrls?.measureAsset(editor, assetId, getPos) : undefined;
    releaseMeasurement.current = measured?.release;
    const url = measured?.url ?? redrawn ?? (source ? displayUrls?.get(source) ?? source : assetId ? displayUrls?.getAsset(assetId) : undefined);
    if (url) image.src = url;
    else image.removeAttribute("src");
  }, [editor, getPos, redrawn, source, assetId, displayUrls, sizingRatio]);
  const toolsRef = useRef<HTMLDivElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const width = chalkLeeImageWidthPreset(node.attrs.widthPt);
  const customWidth = width === "custom" ? `${(Number(node.attrs.widthPt) * 25.4 / 72).toFixed(1)} mm` : undefined;
  const alignment = anchor?.side ?? (inline ? "left" : layout === "wrap-left" ? "left" : layout === "wrap-right" ? "right" : node.attrs.textAlign === "right" ? "right" : node.attrs.textAlign === "left" ? "left" : "center");
  const redraws = useContext(ChalkLeeFigureRedrawsContext), imageId = String(node.attrs.id);
  const working = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.state(imageId).running ?? null);
  const steps = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.state(imageId).steps ?? NO_STEPS);
  const waiting = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.state(imageId).waiting ?? false);
  const declined = useSyncExternalStore(redraws?.subscribe ?? noSubscription, () => redraws?.state(imageId).declined ?? null) === assetId;
  const drawnStatus = useMemo(() => figureStatus(steps.filter(step => step.assetId === assetId), redraw, working !== null), [steps, assetId, redraw, working]);
  useEffect(() => { if (editable && assetId) void redraws?.load(imageId); }, [editable, assetId, redraws, imageId]);
  const askImageAssistant = useChalkLeeImageAssistant(), recognition = useContext(ChalkLeeImageRecognitionContext), recognizing = recognition.running.has(imageId);
  const recognizable = Boolean(askImageAssistant && editable && !inline && chalkLeeRecognizableImage(editor.state.doc, String(node.attrs.id)));
  const [crop, setCrop] = useState<ChalkLeeCropRect | null>(null);
  useEffect(() => { if (!editable) setCrop(null); }, [editable]);
  const applyCrop = (rect: ChalkLeeCropRect) => {
    setCrop(null);
    const whole = rect.x <= 0.001 && rect.y <= 0.001 && rect.width >= 0.999 && rect.height >= 0.999;
    if (!whole) editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_CROP_IMAGE_EVENT, { detail: { nodeId: String(node.attrs.id), rect } }));
  };
  const cropRef = useRef(crop);
  cropRef.current = crop;
  useEffect(() => {
    if (!crop) return;
    // While cropping, Enter applies and Esc cancels instead of reaching the paper.
    const keys = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== "Escape") return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === "Enter" && cropRef.current) applyCrop(cropRef.current); else setCrop(null);
    };
    window.addEventListener("keydown", keys, true);
    return () => window.removeEventListener("keydown", keys, true);
  }, [crop !== null]);
  // Taking the white from behind a picture offers the same for the others, beside the button, as aligning does.
  const [background, setBackground] = useState<"white" | "clear" | null>(null);
  const [changedTo, setChangedTo] = useState<"white" | "clear" | null>(null);
  const plain = editable && picturesEditable && Boolean(assetId) && !redraw && !labels;
  useLayoutEffect(() => {
    if (!plain) { setBackground(null); setChangedTo(null); return; }
    // The new picture is still loading just after a change; what was there is told until it has.
    if (loaded && imageRef.current?.complete) setBackground(chalkLeePictureBackground(imageRef.current));
  }, [plain, loaded, assetId]);
  const otherPictures = () => {
    const ids: string[] = [];
    editor.state.doc.descendants(({ type, attrs }) => {
      if (type.name !== "image" && type.name !== "imageInline" || !attrs.assetId || attrs.redraw || attrs.svgText || attrs.id === node.attrs.id) return;
      // One being drawn or read, or whose drawing waits to be checked, goes by the picture it started from.
      const id = String(attrs.id), drawing = redraws?.state(id);
      if (!drawing?.running && !drawing?.waiting && redraws?.status(id) !== "review" && !recognition.running.has(id)) ids.push(id);
    });
    return ids;
  };
  const offersAll = changedTo !== null && background === changedTo && otherPictures().length > 0;
  const changeBackground = (to: "white" | "clear", all = false) => {
    const detail: ChalkLeeImageBackgroundRequest = { nodeIds: all ? otherPictures() : [imageId], to, all };
    editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_IMAGE_BACKGROUND_EVENT, { detail }));
    setChangedTo(all ? null : to);
    editor.view.focus();
  };
  const changeImageLayout = (attributes: Record<string, unknown>) => {
    updateAttributes(attributes);
    editor.view.focus();
  };
  const dimensions = node.attrs;
  // A previously displayed asset can move to a new DOM image on drop.
  // Keep the toolbar at its final width while that image finishes loading.
  const showAssetTools = loaded || changedTo !== null || Boolean(editable && resource && displayUrls?.ratio(resource));
  // Explicit dimensions retain their ratio when the paper/cell becomes narrower.
  const aspectRatio = dimensions.widthPt > 0 && dimensions.heightPt > 0 ? `${dimensions.widthPt} / ${dimensions.heightPt}`
    : dimensions.widthPt > 0 && resource ? sizingRatio ?? displayUrls?.ratio(resource) : undefined;

  const measure = (): ChalkLeeImageResizeGeometry | null => {
    const image = imageRef.current;
    const figure = image?.closest<HTMLElement>("[data-chalklee-image]");
    const container = inline ? figure?.closest<HTMLElement>("p, h1, h2, h3, h4, h5, h6") : figure?.parentElement;
    if (!image || !container) return null;
    const rect = image.getBoundingClientRect();
    const paper = image.closest<HTMLElement>(".chalklee-paper");
    const scale = chalkLeeElementScale(image);
    const containerStyle = getComputedStyle(container);
    const padding = (Number.parseFloat(containerStyle.paddingLeft) || 0) + (Number.parseFloat(containerStyle.paddingRight) || 0);
    const maxWidthPt = (container.clientWidth - padding) * .75 * (layout.startsWith("wrap-") && !lifted ? .55 : 1);
    const pageHeight = Number.parseFloat(paper ? getComputedStyle(paper).getPropertyValue("--chalklee-page-content-height") : "");
    const captionHeight = (figure?.querySelector(".chalklee-image-caption")?.getBoundingClientRect().height ?? 0) / scale;
    if (rect.width <= 0 || rect.height <= 0 || maxWidthPt <= 0) return null;
    const widthPt = rect.width / scale * .75;
    // Avoid accumulating subpixel layout rounding in the saved aspect ratio.
    const ratio = node.attrs.widthPt > 0 && node.attrs.heightPt > 0
      ? node.attrs.widthPt / node.attrs.heightPt : image.naturalWidth / image.naturalHeight;
    return {
      widthPt, heightPt: Number.isFinite(ratio) && ratio > 0 ? widthPt / ratio : rect.height / scale * .75,
      scale, alignment, maxWidthPt,
      maxHeightPt: Number.isFinite(pageHeight) ? Math.max(24, (pageHeight - captionHeight - 12) * .75) : Infinity
    };
  };

  const commit = (size: ChalkLeeImageSize, handle?: ChalkLeeImageResizeHandle) => {
    if (editor.isDestroyed || !editor.isEditable) return;
    const position = getPos();
    if (typeof position !== "number" || editor.state.doc.nodeAt(position)?.attrs.id !== node.attrs.id) return;
    const picture = imageRef.current;
    const paper = picture?.closest<HTMLElement>(".chalklee-paper");
    let placement;
    if (handle && anchor && lifted && picture && paper) {
      const box = picture.getBoundingClientRect();
      const scale = chalkLeeElementScale(paper);
      const width = size.widthPt * scale / .75, height = size.heightPt * scale / .75;
      const x = handle.endsWith("w") ? box.right - width : box.left;
      const y = handle.startsWith("n") ? box.bottom - height : box.top;
      placement = paperPictureDrop(editor.view, paper, { node, pos: position }, position, x, y,
        { width, height, grabX: 0, grabY: 0 }, false)?.drop.placement;
    }
    const transaction = chalkLeeImageSizeTransaction(editor.state, position, size, placement);
    if (!transaction) return;
    if (placement) rememberPictureDrop(editor.view, transaction, String(node.attrs.id), placement);
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
  };

  const startResize = (handle: ChalkLeeImageResizeHandle) => (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || !editor.isEditable || cleanupRef.current) return;
    const initial = measure();
    if (!initial) return;
    const paper = lifted && anchor ? imageRef.current?.closest<HTMLElement>(".chalklee-paper") : null;
    const geometry = (() => {
      if (!paper) return initial;
      const image = imageRef.current!.getBoundingClientRect();
      const bounds = editor.view.dom.getBoundingClientRect();
      const page = pageAtHeight(paper, initial.scale)(image.top + image.height / 2);
      const bottom = imageRef.current!.closest("[data-chalklee-image]")?.getBoundingClientRect().bottom ?? image.bottom;
      return anchoredResize(initial, handle, { left: image.left - bounds.left, top: image.top - page.start,
        right: bounds.right - image.right, bottom: page.end - bottom });
    })();
    event.preventDefault();
    event.stopPropagation();
    editor.view.focus();
    const target = event.currentTarget;
    const figure = imageRef.current!.closest<HTMLElement>("[data-chalklee-image]")!;
    const pointerId = event.pointerId;
    const startX = event.clientX, startY = event.clientY;
    const controller = new AbortController();
    let next: ChalkLeeImageSize = geometry;
    let moved = false;
    let frame = 0;
    target.setPointerCapture(pointerId);
    figure.classList.add("is-resizing");
    // Preview on the picture's own layer. Its authored box keeps the following pages in place until release.
    const surface = imageRef.current!.parentElement!;
    surface.style.transformOrigin = `${geometry.alignment} ${paper && handle.startsWith("n") ? "bottom" : "top"}`;
    const hint = target.ownerDocument.createElement("output");
    hint.className = "chalklee-image-size-hint";
    const label = target.ownerDocument.createTextNode("");
    const cancelHint = target.ownerDocument.createElement("span");
    cancelHint.textContent = "Esc 取消";
    hint.append(label, cancelHint);
    target.parentElement!.append(hint);
    const draw = () => {
      frame = 0;
      surface.style.setProperty("--chalklee-image-preview-scale", String(next.widthPt / geometry.widthPt));
      label.data = `${(next.widthPt * 25.4 / 72).toFixed(1)} × ${(next.heightPt * 25.4 / 72).toFixed(1)} mm`;
    };
    draw();
    const cleanup = () => {
      controller.abort();
      cancelAnimationFrame(frame);
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
      figure.classList.remove("is-resizing");
      surface.style.removeProperty("--chalklee-image-preview-scale");
      surface.style.removeProperty("transform-origin");
      hint.remove();
      cleanupRef.current = null;
    };
    cleanupRef.current = cleanup;
    const finish = (save: boolean) => {
      cleanup();
      if (save && moved && (Math.abs(next.widthPt - geometry.widthPt) > .05 || Math.abs(next.heightPt - geometry.heightPt) > .05)) commit(next, handle);
    };
    const update = (e: globalThis.PointerEvent) => {
      if (Math.hypot(e.clientX - startX, e.clientY - startY) < 3 && !moved) return;
      moved = true;
      next = resizeChalkLeeImage(geometry, handle, e.clientX - startX, e.clientY - startY);
    };
    window.addEventListener("pointermove", e => {
      if (e.pointerId !== pointerId) return;
      if (!target.hasPointerCapture(pointerId)) { finish(false); return; }
      e.preventDefault();
      update(e);
      if (!frame) frame = requestAnimationFrame(draw);
    }, { signal: controller.signal, capture: true, passive: false });
    window.addEventListener("pointerup", e => {
      if (e.pointerId !== pointerId) return;
      e.preventDefault();
      update(e);
      finish(target.hasPointerCapture(pointerId));
    }, { signal: controller.signal, capture: true });
    window.addEventListener("pointercancel", e => { if (e.pointerId === pointerId) finish(false); }, { signal: controller.signal });
    target.addEventListener("lostpointercapture", () => finish(false), { signal: controller.signal });
    window.addEventListener("blur", () => finish(false), { signal: controller.signal });
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      // Finish before save/undo/print shortcuts so those actions see a stable document.
      else if (e.metaKey || e.ctrlKey) finish(true);
    }, { signal: controller.signal, capture: true });
  };

  const resizeWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation(); editor.view.focus(); return;
    }
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const geometry = measure();
    if (!geometry) return;
    event.preventDefault(); event.stopPropagation();
    const direction = event.key === "ArrowRight" || event.key === "ArrowUp" ? 1 : -1;
    commit(constrainChalkLeeImageSize(geometry, geometry.widthPt + direction * (event.shiftKey ? 10 : 1)));
  };

  useEffect(() => () => cleanupRef.current?.(), []);
  useLayoutEffect(() => {
    if (editable) setLoaded(Boolean(imageRef.current?.complete && imageRef.current.naturalWidth));
  }, [editable, redrawn, source, assetId]);

  useLayoutEffect(() => {
    const drag = paperViewport(editor)?.draggedPicture;
    if (drag && drag.id === imageId && imageRef.current) drag.mount(imageRef.current);
    pictureLayoutReady(editor.view.dom);
  }, [editor, imageId, slot, layout]);

  // Keep the floating controls inside the visible editing area, including at high zoom.
  useLayoutEffect(() => {
    const toolbar = toolsRef.current;
    const figure = imageRef.current?.closest<HTMLElement>("[data-chalklee-image]");
    if (!editable || !toolbar || !figure) return;
    // On a library card the list is the area the card scrolls in.
    const scroller = figure.closest<HTMLElement>(".chalklee-editor-scroll, .question-library-list");
    const paper = figure.closest<HTMLElement>(".chalklee-paper");
    const controls = scroller?.closest(".unified-document-content")?.querySelector(".workspace-view-controls");
    // The question's own whole-question bars sit at its edges in the same layer as this toolbar and are drawn over it.
    // One the toolbar lands on steps aside while the picture is selected.
    const hole = paper && chalkLeeRunningHole(paper, toolbar);
    let covered: HTMLElement[] = [];
    const coverQuestionBars = () => {
      const area = toolbar.getBoundingClientRect();
      const next: HTMLElement[] = [];
      for (let question = figure.closest<HTMLElement>(".chalklee-question-object"); question;
        question = question.parentElement?.closest<HTMLElement>(".chalklee-question-object") ?? null) {
        for (const bar of question.querySelectorAll<HTMLElement>(":scope > .chalklee-question-object-head > :is(.chalklee-question-bar, .chalklee-question-add)")) {
          const rect = bar.getBoundingClientRect();
          if (rect.left < area.right && rect.right > area.left && rect.top < area.bottom && rect.bottom > area.top) next.push(bar);
        }
      }
      for (const bar of covered) if (!next.includes(bar)) delete bar.dataset.underImageTools;
      for (const bar of next) bar.dataset.underImageTools = "true";
      covered = next;
    };
    // Text lines the toolbar could land on, relative to the picture: scrolling moves both together.
    let nearby: { below: boolean; lines: Array<[number, number]> } | null = null;
    const clearOfLines = (figureTop: number, scale: number, scrolled: boolean, bounds: { top: number; bottom: number }) => {
      toolbar.style.setProperty("--chalklee-image-tools-nudge", "0px");
      const rect = toolbar.getBoundingClientRect();
      const below = toolbar.dataset.below === "true";
      if (!scrolled || nearby?.below !== below) {
        const area = { left: rect.left, right: rect.right, top: rect.top - IMAGE_TOOLS_LINE_REACH, bottom: rect.bottom + IMAGE_TOOLS_LINE_REACH };
        nearby = { below, lines: chalkLeeTextLinesWithin(editor.view.dom, area).map(([top, bottom]) => [top - figureTop, bottom - figureTop]) };
      }
      const lines = nearby.lines.map(([top, bottom]): [number, number] => [top + figureTop, bottom + figureTop]);
      // It only moves away from the picture, whose corner handles stand just outside it, and stays in view.
      const shift = below
        ? chalkLeeClearOfLinesShift(rect.top, rect.bottom, lines, 0, Math.max(0, Math.min(IMAGE_TOOLS_LINE_REACH, bounds.bottom - rect.bottom)))
        : chalkLeeClearOfLinesShift(rect.top, rect.bottom, lines, Math.min(0, Math.max(-IMAGE_TOOLS_LINE_REACH, bounds.top - rect.top)), 0);
      toolbar.style.setProperty("--chalklee-image-tools-nudge", `${shift / scale}px`);
    };
    const refresh = (scrolled = false) => {
      if (figure.classList.contains("is-resizing")) return;
      const figureRect = figure.getBoundingClientRect();
      const scale = chalkLeeElementScale(figure);
      figure.style.setProperty("--chalklee-image-ui-scale", String(scale));
      const bounds = scroller?.getBoundingClientRect();
      const left = Math.max(8, (bounds?.left ?? 0) + 8);
      const right = Math.min(window.innerWidth - 8, (bounds?.right ?? window.innerWidth) - 8);
      // The toolbar undoes the paper's scale, so its own pixels are the screen's.
      // A scroll translates the toolbar and its lines without changing
      // button widths. A resize or a new selection still fits them afresh.
      if (!scrolled) fitChalkLeeImageTools(toolbar, right - left);
      const { width: toolbarWidth, height: toolbarHeight } = toolbar.getBoundingClientRect();
      const ideal = figureRect.left + figureRect.width / 2 - toolbarWidth / 2;
      const clamped = Math.max(left, Math.min(right - toolbarWidth, ideal));
      toolbar.style.setProperty("--chalklee-image-tools-shift", `${(clamped - ideal) / scale}px`);
      const sheet = paper && pageAtHeight(paper, scale, "sheet")(figureRect.top + figureRect.height / 2);
      const status = controls?.getBoundingClientRect();
      const limit = status && status.height && status.left < clamped + toolbarWidth && status.right > clamped && status.top > (bounds?.top ?? 0)
        ? status.top - 4 : window.innerHeight;
      const view = {
        top: Math.max(bounds?.top ?? 0, sheet?.start ?? 0) + 2,
        bottom: Math.min(bounds?.bottom ?? window.innerHeight, sheet?.end ?? Infinity, limit) - 2
      };
      const { below, shift } = chalkLeePictureBarPosition(figureRect, toolbarHeight, view, !!figure.closest("[data-chalklee-option]"));
      toolbar.dataset.below = String(below);
      if (shift) toolbar.style.setProperty("--chalklee-image-tools-nudge", `${shift / scale}px`);
      else clearOfLines(figureRect.top, scale, scrolled, view);
      coverQuestionBars();
      hole?.sync(scale);
    };
    const relayout = () => refresh();
    const scrolled = () => refresh(true);
    // The initial ResizeObserver delivery runs before paint too. Measuring
    // synchronously in the selection commit would force this layout twice.
    const observer = new ResizeObserver(relayout);
    observer.observe(figure);
    observer.observe(toolbar);
    if (scroller) observer.observe(scroller);
    window.addEventListener("resize", relayout);
    paper?.addEventListener("chalklee:viewport-change", relayout);
    paper?.addEventListener("chalklee:pagination-change", relayout);
    scroller?.addEventListener("scroll", scrolled, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", relayout);
      paper?.removeEventListener("chalklee:viewport-change", relayout);
      paper?.removeEventListener("chalklee:pagination-change", relayout);
      scroller?.removeEventListener("scroll", scrolled);
      for (const bar of covered) delete bar.dataset.underImageTools;
      hole?.clear();
    };
    // A picture on a line of its own is aligned by its paragraph: `placement` is what moves it.
  }, [editable, crop !== null, placement, node.attrs.textAlign, node.attrs.insetPt, node.attrs.offsetYPt, slot, layout, anchor, ownerLabel]);

  const content = <>
      <span className="chalklee-image-surface" style={{ marginLeft: alignment === "left" ? undefined : "auto", marginRight: alignment === "right" ? undefined : "auto" }}>
        <img ref={attachImage} draggable={false} onDragStart={event => event.preventDefault()} onPointerDown={drag.onPointerDown} alt={node.attrs.alt ?? ""}
          onClick={event => {
            if (!editor.isEditable || drag.suppressClick.current) return;
            const position = getPos();
            if (typeof position !== "number") return;
            event.stopPropagation();
            editor.commands.setNodeSelection(position);
            editor.view.focus();
          }}
          onDoubleClick={labels && editor.isEditable ? event => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            setTextTarget({ x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height });
          } : redraws && redraw && assetId && picturesEditable ? event => { event.stopPropagation(); redraws.edit(imageId); } : undefined}
          onLoad={event => {
            if (sizingRatio) return;
            if (resource) displayUrls?.rememberRatio(resource, event.currentTarget);
            if (editable) setLoaded(true);
            // Its own size is known now. The pages may have been measured with it already.
            event.currentTarget.dispatchEvent(new Event("chalklee:image-load", { bubbles: true }));
          }} onError={() => { if (editable) setLoaded(false); }}
          style={{ maxWidth: "100%", width: dimensions.widthPt == null ? "auto" : `${dimensions.widthPt}pt`,
            height: aspectRatio || dimensions.heightPt == null ? "auto" : `${dimensions.heightPt}pt`, aspectRatio }} />
        {labels && textSource ? <ChalkLeeImageText editor={editor} id={imageId} svg={textSource} labels={labels}
          hits={textFind?.hits} current={textFind?.current} target={editable ? textTarget : null} close={() => setTextTarget(null)} /> : null}
        {recognizing ? <span className="chalklee-image-working" data-phase="running" contentEditable={false} role="status">
          <LoaderCircle size={13} className="figure-redraw-spinner" />
          <span className="figure-redraw-status-text">正在识别题目</span>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); recognition.stop(imageId); }}>停止</button>
        </span> : working ? <span className="chalklee-image-working" data-phase="running" contentEditable={false} role="status">
          <LoaderCircle size={13} className="figure-redraw-spinner" />
          <span className="figure-redraw-status-text">{working === "redraw" ? "正在重画" : "正在修改"}</span>
          <button type="button" onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); redraws?.stop(imageId); }}>停止</button>
        </span> : waiting ? <span className="chalklee-image-working" data-phase="waiting" contentEditable={false} role="status">等待重画</span>
          : drawnStatus === "review" && picturesEditable ? <span className="chalklee-image-working" data-phase="review" contentEditable={false}>
            <button type="button" title="对照原图，决定是否采用" onMouseDown={event => event.preventDefault()} onClick={event => { event.stopPropagation(); redraws?.open(imageId); }}>核对重画图</button>
          </span> : null}
        {editable && loaded && crop ? <ChalkLeeImageCropFrame image={imageRef.current} rect={crop} onChange={setCrop} /> : null}
        {editable && loaded && !crop ? <span className="chalklee-image-resize-controls" contentEditable={false}>
          {(Object.keys(handles) as ChalkLeeImageResizeHandle[]).map(handle => <button key={handle} type="button"
            className={`chalklee-image-resize-handle ${handle}`} aria-label={`${handles[handle]}缩放图片`}
            title="拖动等比缩放；方向键微调，Shift 加速；Esc 取消" onPointerDown={startResize(handle)} onKeyDown={resizeWithKeyboard}
            onClick={event => { event.preventDefault(); event.stopPropagation(); }} />)}
        </span> : null}
      </span>
      <ChalkLeeCaption as="span" caption={node.attrs.caption} editable={editable} onChange={caption => updateAttributes({ caption })} onDone={() => editor.view.focus()} />
      {editable && crop ? <span ref={toolsRef} className="chalklee-image-tools" role="toolbar" aria-label="裁剪图片" contentEditable={false}>
        <Crop size={15} strokeWidth={1.9} />
        <span className="chalklee-image-crop-hint">拖动边框选择保留的部分</span>
        <button type="button" title="自动去掉四周的空白" onClick={() => { const trimmed = imageRef.current ? chalkLeeTrimWhiteMargins(imageRef.current) : null; if (trimmed) setCrop(trimmed); }}>去白边</button>
        <button type="button" title="恢复整张图" onClick={() => setCrop(CHALKLEE_FULL_CROP)}>还原</button>
        <button type="button" title="取消（Esc）" onClick={() => setCrop(null)}>取消</button>
        <button type="button" className="primary" title="完成（Enter），可撤销" onClick={() => applyCrop(crop)}>完成</button>
      </span> : null}
      {editable && !crop ? <span ref={toolsRef} className="chalklee-image-tools" role="toolbar" aria-label={ownerName ? `${ownerName}图片设置` : "图片设置"} contentEditable={false}>
        {ownerLabel && questionId ? <button type="button" className="chalklee-image-owner"
          title={`定位到${ownerName}，换题请剪切后粘贴`} aria-label={`定位到${ownerName}`}
          onMouseDown={event => event.preventDefault()} onClick={event => {
            event.stopPropagation();
            goToQuestionPicture(editor, questionId);
          }}><span>{ownerLabel}</span></button> : null}
        {loose ? <button type="button" title="把图片放进某道题的题干、答案或解析" onMouseDown={event => event.preventDefault()}
          onClick={event => { event.stopPropagation(); if (toolsRef.current) openChalkLeePut(editor.view, toolsRef.current); }}>放进题目</button> : null}
        {labels ? <button type="button" aria-pressed={!!textTarget} className={textTarget ? "active" : undefined}
          title="点选图中的文字或公式修改，也可以直接双击" onMouseDown={event => event.preventDefault()}
          onClick={() => setTextTarget(textTarget ? null : "pick")}>改文字</button> : null}
        <span className="chalklee-image-tools-group" role="group" aria-label="图片排版">
          {imageLayouts.map(({ value, label, title }) => <button key={value} type="button"
            className={currentLayout === value ? "active" : undefined} aria-pressed={currentLayout === value}
            title={title} onClick={() => applyLayout(value)}>{label}</button>)}
          <i className="chalklee-image-tools-divider" aria-hidden="true" />
        </span>
        {canSeparate ? <button type="button" title={currentLayout === "wrap" ? "改为嵌入式，单独成行并居中" : "单独成行并居中"} onClick={() => applyLayout("line")}>独占一行</button> : null}
        <AppSelect label="图片尺寸" value={width} onChange={value => {
          if (value.startsWith("width:")) {
            const geometry = measure(), points = typedPictureWidth(value.slice(6));
            if (geometry && points) commit(constrainChalkLeeImageSize(geometry, points));
            editor.view.focus();
            return;
          }
          const widths = { auto: null, small: 180, medium: 300, large: 430 };
          if (value in widths) changeImageLayout({ widthPt: widths[value as keyof typeof widths], heightPt: null });
        }} options={[
          { value: "auto", label: "原始尺寸" }, { value: "small", label: "小图" }, { value: "medium", label: "中图" }, { value: "large", label: "大图" },
          ...(customWidth ? [{ value: "custom", label: customWidth }] : []),
          { value: "width:", label: "指定宽度", group: " ", action: true,
            input: { placeholder: "毫米，如 35.5", maxLength: 16, accept: text => typedPictureWidth(text) != null } }
        ]} />
        {placement ? <span className="chalklee-image-tools-group">
          {(layout.startsWith("wrap-") && !inline && !anchor ? ["left", "right"] as const : ["left", "center", "right"] as const).map(value => {
            const Icon = alignIcons[value];
            const title = layout.startsWith("wrap-") && !inline && value !== "center" ? value === "left" ? "图在左侧" : "图在右侧" : alignTitles[value];
            const active = anchor ? !anchor.insetPt && anchor.side === value : !node.attrs.insetPt && (shown ?? placement) === value;
            return <button key={value} type="button" className={active ? "icon active" : "icon"} title={title} aria-label={title} aria-pressed={active} onClick={() => align(value)}><Icon size={15} strokeWidth={1.9} /></button>;
          })}
          {others && placement ? <button type="button" className="chalklee-image-align-all" title={`把另外 ${others.changed} 张图片也${alignAllLabels[placement].slice(2)}，可撤销。文字环绕、并排和拖动过位置的图片不变`} onClick={alignAll}>{alignAllLabels[placement]}</button> : null}
        </span> : null}
        {node.attrs.imagePairId ? <>
          <button type="button" onClick={() => applyLayout("block")}>取消并排</button>
          {previous ? <button type="button" onClick={() => pairWith(String(previous.node.attrs.id))}>{previous.label ? `加上${previous.label}的图` : "加上前一题的图"}</button> : null}
          {next ? <button type="button" onClick={() => pairWith(String(next.node.attrs.id))}>{next.label ? `加上${next.label}的图` : "加上后一题的图"}</button> : null}
        </> : <>
          {previous ? <button type="button" onClick={() => pairWith(String(previous.node.attrs.id))}>{questionId && previous.label ? `与${previous.label}图并排` : "与上一题图并排"}</button> : null}
          {next ? <button type="button" onClick={() => pairWith(String(next.node.attrs.id))}>{questionId && next.label ? `与${next.label}图并排` : "与下一题图并排"}</button> : null}
        </>}
        {showAssetTools && picturesEditable && !redraw ? <button type="button" disabled={!loaded} title="裁剪图片，去掉多余的部分" onClick={() => setCrop(CHALKLEE_FULL_CROP)}><Crop size={15} strokeWidth={1.9} />裁剪</button> : null}
        {background ? <span className="chalklee-image-tools-group">
          <button type="button" disabled={!loaded || working !== null || waiting || recognizing} title={background === "white" ? "把图片的白色背景变成透明，底色和水印能透出来" : "给透明的图片垫上白底"}
            onClick={() => changeBackground(background === "white" ? "clear" : "white")}>{background === "white" ? "去白底" : "加白底"}</button>
          {offersAll ? <button type="button" className="chalklee-image-align-all" title={changedTo === "clear" ? "把其他图片的白底也去掉，可撤销" : "给其他透明的图片也垫上白底，可撤销"}
            onClick={() => changeBackground(changedTo!, true)}>{changedTo === "clear" ? "全部去白底" : "全部加白底"}</button> : null}
        </span> : null}
        {picturesEditable ? <button type="button" title="换一张图片，大小和排版不变；也可选中图片后直接粘贴" onClick={() => editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_REPLACE_IMAGE_EVENT, { detail: { nodeId: String(node.attrs.id) } }))}>替换</button> : null}
        {showAssetTools && assetId && picturesEditable ? redraws && redraw
          ? <button type="button" disabled={!loaded} title="对照原图，让 ChalkLee AI 改或手动修改；双击图片直接手动修改" onClick={() => redraws.open(imageId)}><Sparkles size={15} strokeWidth={1.9} />对照修改</button>
          : redraws && drawnStatus === "review" ? <button type="button" disabled={!loaded} title="对照原图，决定是否采用" onClick={() => redraws.open(imageId)}><Sparkles size={15} strokeWidth={1.9} />核对重画图</button>
          : redraws && drawnStatus === "original" ? <button type="button" disabled={!loaded} title="显示之前重画的图，不用重新画" onClick={() => void redraws.bringBack(imageId)}><Sparkles size={15} strokeWidth={1.9} />换回重画图</button>
          : redraws && !redraw ? <button type="button" disabled={!loaded || working !== null || waiting} title={declined ? "这张图不容易画准，仍然照原图重画" : "用 ChalkLee AI 照原图重画成清晰的线条图，画好后对照原图决定是否采用"} onClick={() => {
            // The button is disabled while it draws; the paper keeps the focus, so the picture's tools stay, with "仍然重画" if the model would not draw it.
            editor.view.focus();
            void redraws.redraw(imageId);
          }}><Sparkles size={15} strokeWidth={1.9} />{declined ? "仍然重画" : "AI 重画"}</button> : null : null}
        {showAssetTools && redraws?.batches && assetId && picturesEditable ? <button type="button" disabled={!loaded} title="选择文档里要重画的图，画好后逐张核对" onClick={() => redraws.openList()}>全部重画</button> : null}
        {recognizable ? <button type="button" disabled={recognizing || working !== null || waiting} title="用 ChalkLee AI 把图中的题目转成可编辑的文字" onClick={() => {
          // As with redrawing, the paper keeps the focus while the button is disabled.
          editor.view.focus();
          askImageAssistant?.(imageId);
        }}><Sparkles size={15} strokeWidth={1.9} />识别题目</button> : null}
        <i className="chalklee-image-tools-divider" aria-hidden="true" />
        <button type="button" className="icon danger" title="删除图片（可撤销）" aria-label="删除图片"
          onMouseEnter={() => setDeletePreview(true)} onMouseLeave={() => setDeletePreview(false)}
          onFocus={() => setDeletePreview(true)} onBlur={() => setDeletePreview(false)}
          onClick={() => { setDeletePreview(false); deleteNode(); }}><Trash2 size={15} strokeWidth={1.9} /></button>
      </span> : null}
  </>;
  const box = imageBoxStyle(node.attrs, layout, alignment);
  const own = inline ? null : chalkLeeOwnPictureAlign(node), style = own ? { ...box, ...ownImageBox(box) } : box;
  const className = `chalklee-image-node${editable ? " selected" : questionId ? " is-linked-picture" : ""}${deletePreview ? " is-delete-preview" : ""}`;
  if (slot) return <>
    {/* Keep the same editability when portaling a figure. Changing it can force Chromium to lay out the paper once per image. */}
    <NodeViewWrapper as="figure" data-image-source={node.attrs.id} contentEditable={false} style={{ display: "none" }} />
    {createPortal(<figure className={chalkLeeIsInSelection(decorations) ? `${className} ${CHALKLEE_IN_SELECTION}` : className} data-chalklee-image="" data-node-id={node.attrs.id} data-asset-id={node.attrs.assetId} data-image-redrawn={redrawn ? "" : undefined}
      data-image-layout={lifted ? layout : "block"} data-image-align={own ?? undefined} data-image-offset={lifted && node.attrs.offsetYPt ? "" : undefined}
      data-image-free={lifted ? "" : undefined} contentEditable={false} style={style}>{content}</figure>, slot)}
  </>;
  return <NodeViewWrapper as={inline ? "span" : "figure"} className={className}
    data-chalklee-image="" data-node-id={node.attrs.id} data-asset-id={node.attrs.assetId} data-image-redrawn={redrawn ? "" : undefined} data-image-layout={layout} data-image-align={own ?? undefined} data-image-offset={!inline && node.attrs.offsetYPt ? "" : undefined}
    data-image-free={!inline && chalkLeeFreeFloat(node.attrs) ? "" : undefined} contentEditable={false}
    style={style}>{content}</NodeViewWrapper>;
}

/** How far, in screen pixels, the toolbar may move away from the picture to keep clear of cutting through text lines. */
const IMAGE_TOOLS_LINE_REACH = 32;

/** Keeps the toolbar within `room`; when it needs more than one row, its controls are shared out evenly over the rows,
 *  so the last one is never left alone below the rest. */
function fitChalkLeeImageTools(toolbar: HTMLElement, room: number) {
  toolbar.style.maxWidth = `${room}px`;
  toolbar.style.width = "";
  const style = getComputedStyle(toolbar);
  const edges = toolbar.offsetWidth - toolbar.clientWidth + (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const widths = Array.from(toolbar.children, child => {
    const item = getComputedStyle(child);
    return child.getBoundingClientRect().width + (parseFloat(item.marginLeft) || 0) + (parseFloat(item.marginRight) || 0);
  });
  const row = chalkLeeBalancedRowWidth(widths, parseFloat(style.columnGap) || 0, room - edges);
  if (row !== null) toolbar.style.width = `${row + edges}px`;
}

/** The narrowest row that holds the items in as few rows as `room` does, or null when they all fit on one row. */
function chalkLeeBalancedRowWidth(widths: number[], gap: number, room: number): number | null {
  const rowsWithin = (limit: number) => {
    let rows = 1;
    let line = -gap;
    for (const width of widths) {
      if (line > 0 && line + gap + width > limit) { rows += 1; line = width; } else line += gap + width;
    }
    return rows;
  };
  const rows = rowsWithin(room);
  if (rows === 1 || !widths.length) return null;
  let low = Math.max(...widths);
  let high = room;
  while (high - low > .5) {
    const middle = (low + high) / 2;
    if (rowsWithin(middle) <= rows) high = middle; else low = middle;
  }
  // A pixel to spare, so rounding never pushes a control onto another row.
  return Math.ceil(high) + 1;
}
