import type { JSONContent } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { chalkLeeGroupContinuesNumbers, type ChalkLeeDocument, type ChalkLeeImageRedraw } from "@chalklee/format";
import { GripHorizontal, ImagePlus } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { WhiteboardBackground, WhiteboardQuestionLayout } from "../../../shared/whiteboard/types";
import { chalkLeeQuestionNumberPaperAttributes } from "../editor/autoNumbers";
import { prepareEditorContent } from "../editor/editorContent";
import { chalkLeeExtensions } from "../editor/editorSchema";
import { ChalkLeeImageDisplayContext, ChalkLeeImagePictureEditingContext, createChalkLeeImageDisplayUrls } from "../editor/imageDisplayUrls";
import { chalkLeeEditorLayout } from "../editor/layoutAppearance";
import { chalkLeeShownDocument, useChalkLeeChineseFont, useChalkLeeLatinFont } from "../editor/latinFont";
import { fitChalkLeeSubquestionColumnsIn } from "../editor/subquestionColumns";
import { chalkLeePaperFontStyle } from "../../../shared/document/bodyFonts";
import { chalkPicture } from "./chalkPicture";
import { WHITEBOARD_SURFACES } from "./palette";

export interface WhiteboardAssetBinary {
  id: string;
  mediaType: string;
  data: Uint8Array;
  sha256?: string;
}

export interface WhiteboardQuestionViewProps {
  document: ChalkLeeDocument;
  questionId: string;
  questionNumber?: string;
  assets: ReadonlyMap<string, WhiteboardAssetBinary>;
  background: WhiteboardBackground;
  layout: WhiteboardQuestionLayout;
  zoom: number;
  unlocked: boolean;
  showAnswer: boolean;
  showAnalysis: boolean;
  /** Disable pointer interactions on question when teacher is actively writing/erasing/selecting canvas ink. */
  canvasInteractive: boolean;
  paperElementRef?: (element: HTMLElement | null) => void;
  onChangeLayout(next: WhiteboardQuestionLayout): void;
  /** `redrawn` is the picture itself when it is not the one in the document's assets. */
  onExtractImage(info: WhiteboardExtractedImage): void;
  /** The question's pictures may have changed their place or look. */
  onPicturesChange?(): void;
}

export interface WhiteboardExtractedImage {
  /** The picture's node in the document. */
  imageId?: string;
  assetId: string;
  sha256?: string;
  width: number;
  height: number;
  redrawn?: HTMLImageElement;
}

/** The pictures of a question as shown on the board. */
export const WHITEBOARD_QUESTION_PICTURES = "[data-chalklee-image] img, [data-chalklee-graphic] img";

function findQuestionContentNode(document: ChalkLeeDocument, questionId: string): JSONContent | null {
  const prepared = prepareEditorContent(document);
  const search = (nodes: JSONContent[] | undefined): JSONContent | null => {
    if (!nodes) return null;
    for (const node of nodes) {
      if ((node.type === "question" || node.type === "questionGroup") && node.attrs?.id === questionId) return node;
      if (node.type === "box" && Array.isArray(node.content)) {
        const inside = search(node.content);
        if (inside) return inside;
      }
    }
    return null;
  };
  return search(prepared.content);
}

/** The redrawn figures of a question, each with its node's id. */
export function questionRedraws(document: ChalkLeeDocument, questionId: string): [id: string, redraw: ChalkLeeImageRedraw][] {
  const found: [string, ChalkLeeImageRedraw][] = [];
  const visit = (node: JSONContent) => {
    if (node.attrs?.redraw && typeof node.attrs.id === "string") found.push([node.attrs.id, node.attrs.redraw as ChalkLeeImageRedraw]);
    node.content?.forEach(visit);
  };
  const question = findQuestionContentNode(document, questionId);
  if (question) visit(question);
  return found;
}

export function inspectQuestionSolutions(document: ChalkLeeDocument, questionId: string): { hasAnswer: boolean; hasAnalysis: boolean } {
  const node = findQuestionContentNode(document, questionId);
  if (!node) return { hasAnswer: false, hasAnalysis: false };
  let hasAnswer = false;
  let hasAnalysis = false;
  const hasVisibleContent = (region: JSONContent): boolean => {
    if (typeof region.text === "string" && region.text.trim()) return true;
    if (region.type === "image" || region.type === "imageInline" || region.type === "graphic" || region.type === "mathInline" || region.type === "mathBlock" || region.type === "table") return true;
    return Array.isArray(region.content) && region.content.some(hasVisibleContent);
  };
  const visit = (item: JSONContent) => {
    if (item.type === "questionAnswer" && hasVisibleContent(item)) hasAnswer = true;
    if (item.type === "questionAnalysis" && hasVisibleContent(item)) hasAnalysis = true;
    if (Array.isArray(item.content)) item.content.forEach(visit);
  };
  visit(node);
  return { hasAnswer, hasAnalysis };
}

/** The question alone under the number its paper gives it: counted by itself, any question or group would be the first. */
export function singleQuestionContent(document: ChalkLeeDocument, questionId: string, questionNumber?: string): JSONContent {
  const prepared = prepareEditorContent(document);
  const question = findQuestionContentNode(document, questionId);
  if (!question) return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "未能读取这道题目" }] }] };
  const cloned = JSON.parse(JSON.stringify(question)) as JSONContent;
  if (chalkLeeGroupContinuesNumbers(cloned as never)) {
    const first = Number(/^\d+/.exec(questionNumber ?? "")?.[0] ?? 1);
    const list = cloned.content?.find(part => part.type === "subQuestionList");
    list?.content?.filter(child => child.type === "question").forEach((sub, index) => {
      sub.attrs = { ...sub.attrs, number: { mode: "fixed", label: String(first + index) } };
    });
  } else {
    cloned.attrs = {
      ...cloned.attrs,
      number: questionNumber ? { mode: "fixed", label: questionNumber } : { mode: "none" }
    };
  }
  return { ...prepared, content: [cloned] };
}

export function WhiteboardQuestionView({
  document: chalkDocument,
  questionId,
  questionNumber,
  assets,
  background,
  layout,
  zoom,
  unlocked,
  showAnswer,
  showAnalysis,
  canvasInteractive,
  paperElementRef,
  onChangeLayout,
  onExtractImage,
  onPicturesChange
}: WhiteboardQuestionViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [hoveredImage, setHoveredImage] = useState<{ imageId?: string; assetId: string; top: number; left: number; width: number; height: number; redrawn?: HTMLImageElement } | null>(null);

  const readAsset = useCallback((id: string) => assets.get(id), [assets]);
  const [displayUrls] = useState(() => createChalkLeeImageDisplayUrls(readAsset));
  const content = useMemo(() => singleQuestionContent(chalkDocument, questionId, questionNumber), [chalkDocument, questionId, questionNumber]);

  const editor = useEditor({
    injectCSS: false,
    immediatelyRender: false,
    editable: false,
    extensions: chalkLeeExtensions,
    content,
    onDestroy: () => displayUrls.clear(),
    editorProps: {
      attributes: { class: "chalklee-editor-content", "aria-label": "白板题目内容" }
    }
  });

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.chain().setMeta("addToHistory", false).setContent(content, { emitUpdate: false }).run();
  }, [editor, content]);

  const surface = WHITEBOARD_SURFACES[background], { isDark } = surface;
  const picturesChange = useRef(onPicturesChange);
  picturesChange.current = onPicturesChange;

  // On the dark board, figures drawn in lines are shown as chalk. The picture itself stays what it is, as `放到画布` reads it.
  const chalkUrls = useRef(new Map<HTMLCanvasElement, string>());
  useEffect(() => () => { for (const url of chalkUrls.current.values()) URL.revokeObjectURL(url); chalkUrls.current.clear(); }, []);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let current = true;
    const show = async (image: HTMLImageElement) => {
      const chalk = isDark ? chalkPicture(image) : null;
      if (!chalk) {
        image.style.removeProperty("content");
        delete image.dataset.chalk;
        return;
      }
      let url = chalkUrls.current.get(chalk);
      if (!url) {
        const blob = await new Promise<Blob | null>(resolve => chalk.toBlob(resolve, "image/png"));
        if (!current || !blob || chalkPicture(image) !== chalk) return;
        chalkUrls.current.set(chalk, url = URL.createObjectURL(blob));
      }
      image.style.setProperty("content", `image-set(url("${url}") ${chalk.width / image.naturalWidth}x)`);
      image.dataset.chalk = "";
    };
    const changed = () => { if (current) picturesChange.current?.(); };
    const showAll = (images: Iterable<HTMLImageElement>) => { void Promise.all(Array.from(images, show)).then(changed); };
    const loaded = (event: Event) => { if (event.target instanceof HTMLImageElement && event.target.matches(WHITEBOARD_QUESTION_PICTURES)) showAll([event.target]); };
    showAll(host.querySelectorAll<HTMLImageElement>(WHITEBOARD_QUESTION_PICTURES));
    host.addEventListener("load", loaded, true);
    const observer = new ResizeObserver(() => {
      fitChalkLeeSubquestionColumnsIn(host);
      changed();
    });
    observer.observe(host);
    return () => {
      current = false;
      host.removeEventListener("load", loaded, true);
      observer.disconnect();
    };
  }, [isDark, editor, content]);
  const resolved = useMemo(() => chalkLeeEditorLayout(chalkDocument), [chalkDocument]);
  const numbering = useMemo(() => chalkLeeQuestionNumberPaperAttributes(resolved.questionNumbering), [resolved.questionNumbering]);
  // The question reads in its paper's fonts, the defaults of this computer's included, as on the paper and in the bank.
  const latinFont = useChalkLeeLatinFont(), chineseFont = useChalkLeeChineseFont();
  const paperType = useMemo(() => chalkLeePaperFontStyle(chalkLeeShownDocument(chalkDocument, latinFont, chineseFont).appearance.body.fontFamilies), [chalkDocument, latinFont, chineseFont]);

  const startDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!unlocked || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX, startY = event.clientY;
    const origX = layout.x, origY = layout.y;
    const onMove = (moveEvent: PointerEvent) => {
      onChangeLayout({
        ...layout,
        x: origX + (moveEvent.clientX - startX) / zoom,
        y: origY + (moveEvent.clientY - startY) / zoom
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startResizeWidth = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const origWidth = layout.width;
    const onMove = (moveEvent: PointerEvent) => {
      const delta = (moveEvent.clientX - startX) / (zoom * layout.fontScale);
      const nextWidth = Math.max(360, Math.min(1400, Math.round(origWidth + delta)));
      onChangeLayout({ ...layout, width: nextWidth });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (canvasInteractive) {
      if (hoveredImage) setHoveredImage(null);
      return;
    }
    // On its way to the button the pointer leaves the picture.
    if ((event.target as HTMLElement | null)?.closest(".wb-image-extract-btn")) return;
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-chalklee-image]");
    const host = hostRef.current;
    if (!target || !host) {
      if (hoveredImage) setHoveredImage(null);
      return;
    }
    const assetId = target.dataset.assetId;
    if (!assetId || !assets.has(assetId)) {
      if (hoveredImage) setHoveredImage(null);
      return;
    }
    const hostRect = host.getBoundingClientRect();
    const imgEl = target.querySelector("img");
    const targetRect = (imgEl ?? target).getBoundingClientRect();
    const scale = Math.max(0.1, zoom * layout.fontScale);
    setHoveredImage({
      imageId: target.dataset.nodeId,
      assetId,
      left: (targetRect.right - hostRect.left) / scale - 84,
      top: (targetRect.top - hostRect.top) / scale + 6,
      width: imgEl?.naturalWidth || Math.round(targetRect.width / scale) || 280,
      height: imgEl?.naturalHeight || Math.round(targetRect.height / scale) || 200,
      ...(imgEl && target.dataset.imageRedrawn !== undefined ? { redrawn: imgEl } : {})
    });
  };

  return (
    <div
      ref={node => {
        hostRef.current = node;
        paperElementRef?.(node);
      }}
      className={`wb-question-box${unlocked ? " is-unlocked" : ""}${isDark ? " is-dark-surface" : ""}`}
      style={{
        left: `${layout.x}px`,
        top: `${layout.y}px`,
        width: `${layout.width}px`,
        transform: `scale(${layout.fontScale})`,
        transformOrigin: "top left",
        pointerEvents: canvasInteractive ? "none" : "auto"
      }}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setHoveredImage(null)}
    >
      {unlocked ? (
        <div className="wb-question-drag-bar" title="拖动调整题目位置" onPointerDown={startDragMove}>
          <GripHorizontal size={14} aria-hidden="true" />
          <span>拖动移动题目</span>
        </div>
      ) : null}

      <article
        {...numbering.attributes}
        style={{
          ...numbering.style,
          ...paperType,
          "--wb-paper-bg": surface.questionPaperBg,
          "--wb-paper-border": surface.questionPaperBorder,
          "--wb-paper-text": surface.questionTextColor
        } as CSSProperties}
        className={`chalklee-paper wb-question-paper hide-answer-space hide-notes${showAnswer ? "" : " hide-answers"}${showAnalysis ? "" : " hide-analysis"}`}
      >
        <ChalkLeeImagePictureEditingContext.Provider value={false}>
          <ChalkLeeImageDisplayContext.Provider value={displayUrls}>
            <EditorContent className="chalklee-editor-surface" editor={editor} />
          </ChalkLeeImageDisplayContext.Provider>
        </ChalkLeeImagePictureEditingContext.Provider>
      </article>

      {hoveredImage && !canvasInteractive ? (
        <button
          type="button"
          className="wb-image-extract-btn"
          style={{ left: `${Math.max(4, hoveredImage.left)}px`, top: `${Math.max(4, hoveredImage.top)}px` }}
          title="将这张图片放到画布空白处放大标注"
          onClick={event => {
            event.stopPropagation();
            const asset = assets.get(hoveredImage.assetId);
            if (!asset) return;
            const maxW = 360;
            const ratio = hoveredImage.width > maxW ? maxW / hoveredImage.width : 1;
            onExtractImage({
              imageId: hoveredImage.imageId,
              assetId: hoveredImage.assetId,
              sha256: asset.sha256,
              width: Math.max(80, Math.round(hoveredImage.width * ratio)),
              height: Math.max(60, Math.round(hoveredImage.height * ratio)),
              redrawn: hoveredImage.redrawn
            });
          }}
        >
          <ImagePlus size={12} aria-hidden="true" />
          <span>放到画布</span>
        </button>
      ) : null}

      {!canvasInteractive ? (
        <button
          type="button"
          className="wb-question-resize-handle"
          title="拖动调整题面宽度"
          aria-label="拖动调整题面宽度"
          onPointerDown={startResizeWidth}
        />
      ) : null}
    </div>
  );
}
