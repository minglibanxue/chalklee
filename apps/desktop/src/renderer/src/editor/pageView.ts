import type { ChalkLeeDocument, ChalkLeePageAppearance } from "@chalklee/format";
import type { Editor, EditorEvents } from "@tiptap/core";
import type { ZoomPoint } from "../viewers/types";
import { DOCUMENT_PAGE_GAP_PX, DOCUMENT_PAGE_STYLE } from "../viewers/pageAppearance";
import { chalkLeeElementScale } from "./viewport";
import { paperViewport } from "./paperViewport";
import { viewportCenter } from "../viewers/zoomAnchor";
import { chalkLeePageBackgroundSize } from "./editing";
import { chalkLeeColumnLayout, chalkLeePageSizePt } from "./pagination";
import { spacingCss } from "./editorContent";
import { chalkLeePaperFontStyle } from "../../../shared/document/bodyFonts";
import { chalkLeeColumnRuleCss } from "./boxColumns";

export function pageStyle(document: ChalkLeeDocument, pageCount: number): React.CSSProperties {
  const size = pageSizePx(document);
  const page = document.appearance.page;
  const body = document.appearance.body;
  const columns = chalkLeeColumnLayout(page);
  return {
    ...DOCUMENT_PAGE_STYLE,
    width: `${size.width}px`,
    minHeight: `${pageCount * size.height + (pageCount - 1) * DOCUMENT_PAGE_GAP_PX}px`,
    padding: spacingCss(page.marginsPt),
    color: body.color,
    // Letters keep the Latin face and Chinese text the Chinese one in faces named for the other script.
    ...chalkLeePaperFontStyle(body.fontFamilies),
    fontSize: `${body.fontSizePt}pt`,
    lineHeight: body.lineHeight,
    "--chalklee-paragraph-space-after": `${body.paragraphSpaceAfterPt ?? 0}pt`,
    "--chalklee-page-height": `${size.height}px`,
    "--chalklee-page-content-height": `${pageContentHeightPx(document)}px`,
    "--chalklee-column-count": columns.count,
    "--chalklee-column-width": `${columns.widthPt * 4 / 3}px`,
    "--chalklee-column-gap": `${columns.gapPt * 4 / 3}px`,
    "--chalklee-column-rule": chalkLeeColumnRuleCss(page.columnRule),
    "--chalklee-column-row-gap": `${(page.marginsPt.top + page.marginsPt.bottom) * 4 / 3 + DOCUMENT_PAGE_GAP_PX}px`,
    "--chalklee-page-top-margin": `${page.marginsPt.top * 4 / 3}px`,
    "--chalklee-page-background": page.background.type === "solid" ? page.background.color : page.background.fallbackColor,
  } as React.CSSProperties & Record<string, string | number>;
}

export function pageBackgroundStyle(document: ChalkLeeDocument, url?: string): React.CSSProperties {
  const page = document.appearance.page;
  const style: React.CSSProperties = {};
  if (page.background.type === "solid") style.backgroundColor = page.background.color;
  else {
    style.backgroundColor = page.background.fallbackColor;
    if (url) {
      style.backgroundImage = `linear-gradient(rgba(255,255,255,${1 - page.background.opacity}), rgba(255,255,255,${1 - page.background.opacity})), url(${JSON.stringify(url)})`;
      style.backgroundSize = chalkLeePageBackgroundSize(page.background.fit);
      style.backgroundRepeat = page.background.fit === "tile" ? "repeat" : "no-repeat";
    }
  }
  return style;
}

export function pageSizePx(document: ChalkLeeDocument) {
  const oriented = chalkLeePageSizePt(document.appearance.page);
  return { width: oriented.width * 4 / 3, height: oriented.height * 4 / 3 };
}

/** Screen positions of all sheets, including pages whose backgrounds are not mounted.
 * Use the paper origin and the same unrounded pitch as the absolutely positioned sheets. */
export function paperSheetGeometry(paper: HTMLElement, page: ChalkLeePageAppearance, count: number) {
  const origin = paper.getBoundingClientRect();
  const scale = chalkLeeElementScale(paper);
  const heightPx = chalkLeePageSizePt(page).height * 4 / 3;
  const pitch = (heightPx + DOCUMENT_PAGE_GAP_PX) * scale;
  const top = (index: number) => origin.top + index * pitch;
  // A point in a gap belongs to the page above it.
  const indexAt = (y: number) => Math.max(-1, Math.min(count - 1, Math.floor((y + .5 - origin.top) / pitch)));
  const pageAt = (y: number) => indexAt(y) + 1 || null;
  return { top, indexAt, pageAt, height: heightPx * scale, scale, left: origin.left, right: origin.right };
}

export function pageContentHeightPx(document: ChalkLeeDocument) {
  const height = pageSizePx(document).height;
  const margins = document.appearance.page.marginsPt;
  return Math.max(120, height - (margins.top + margins.bottom) * 4 / 3);
}

/** A change of columns moves the text between pages. Keep the visible line at the same
 * height, also when undoing, unless the teacher has already moved somewhere else. */
export function keepChalkLeeColumnPosition(editor: Editor, scroller: HTMLElement, paper: HTMLElement) {
  let pending: { pos: number; offset: number } | null = null;
  const cancel = () => { pending = null; };
  const capture = ({ transaction, nextState }: EditorEvents["beforeTransaction"]) => {
    const before = transaction.before, after = nextState.doc;
    if (before.content !== after.content || !nextState.selection.eq(editor.state.selection)) { cancel(); return; }
    const old = before.attrs.runtimePage as ChalkLeePageAppearance | null;
    const page = after.attrs.runtimePage as ChalkLeePageAppearance | null;
    if (!old || !page || old === page || (old.columnCount ?? 1) === (page.columnCount ?? 1) && old.columnGapPt === page.columnGapPt) return;
    if (pending || !scroller.clientHeight) return;
    const view = scroller.getBoundingClientRect();
    const viewport = paperViewport(editor);
    const remember = (pos: number) => {
      if (viewport && (pos < viewport.start || pos > viewport.end)) return false;
      const line = editor.view.coordsAtPos(pos);
      if (line.bottom <= view.top || line.top >= view.bottom) return false;
      pending = { pos, offset: line.top - view.top };
      return true;
    };
    if (remember(editor.state.selection.head) || !scroller.scrollTop) return;
    // A scroll away from the caret leaves the text in view as the reading position.
    const middle = editor.view.posAtCoords({ left: view.left + view.width / 2, top: view.top + view.height / 2 });
    if (middle) remember(middle.pos);
  };
  const restore = () => {
    if (!pending) return;
    const { pos, offset } = pending;
    cancel();
    if (!scroller.clientHeight || pos > editor.state.doc.content.size) return;
    // The same paragraph can move well outside the old page range.
    // Mount it before asking ProseMirror for the new line coordinates.
    const viewport = paperViewport(editor);
    if (viewport && (pos < viewport.start || pos > viewport.end) && !viewport.reveal?.(pos)) return;
    const line = editor.view.coordsAtPos(pos), view = scroller.getBoundingClientRect();
    if (!scroller.scrollTop && line.top >= view.top && line.bottom <= view.bottom) return;
    scroller.scrollTop += line.top - view.top - offset;
  };
  editor.on("beforeTransaction", capture);
  paper.addEventListener("chalklee:pagination-change", restore);
  scroller.addEventListener("wheel", cancel, { passive: true });
  scroller.addEventListener("pointerdown", cancel);
  return () => {
    editor.off("beforeTransaction", capture);
    paper.removeEventListener("chalklee:pagination-change", restore);
    scroller.removeEventListener("wheel", cancel);
    scroller.removeEventListener("pointerdown", cancel);
  };
}

export type ChalkLeeZoomAnchor = {
  point: ZoomPoint;
  /** The paper is read from its top, which stays in place. */
  pinTop?: boolean;
  nodeId: string | null;
  node?: WeakRef<HTMLElement>;
  nodeFractionY: number;
  paperFractionX: number;
  paperFractionY: number;
};

export function captureChalkLeeZoomAnchor(scroller: HTMLElement, paper: HTMLElement, requestedPoint?: ZoomPoint): ChalkLeeZoomAnchor {
  const paperRect = paper.getBoundingClientRect();
  const point = requestedPoint ?? viewportCenter(scroller);
  const hit = document.elementFromPoint(point.clientX, point.clientY);
  const anchoredNode = hit instanceof Element ? hit.closest<HTMLElement>("[data-node-id]") : null;
  const usableNode = anchoredNode && paper.contains(anchoredNode) ? anchoredNode : null;
  const nodeRect = usableNode?.getBoundingClientRect();
  return {
    point,
    nodeId: usableNode?.dataset.nodeId ?? null,
    node: usableNode ? new WeakRef(usableNode) : undefined,
    nodeFractionY: nodeRect?.height ? clampUnit((point.clientY - nodeRect.top) / nodeRect.height) : 0,
    paperFractionX: paperRect.width ? clampUnit((point.clientX - paperRect.left) / paperRect.width) : .5,
    paperFractionY: paperRect.height ? clampUnit((point.clientY - paperRect.top) / paperRect.height) : 0
  };
}

export function restoreChalkLeeZoomAnchor(scroller: HTMLElement, paper: HTMLElement, anchor: ChalkLeeZoomAnchor) {
  // Most gestures stay on one DOM node. Pagination may replace it between frames.
  let anchoredNode = anchor.node?.deref();
  if (anchor.nodeId && (!anchoredNode || anchoredNode.dataset.nodeId !== anchor.nodeId || !paper.contains(anchoredNode))) {
    anchoredNode = paper.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(anchor.nodeId)}"]`) ?? undefined;
    anchor.node = anchoredNode ? new WeakRef(anchoredNode) : undefined;
  }
  const nodeRect = anchoredNode?.getBoundingClientRect();
  const paperRect = paper.getBoundingClientRect();
  const shownY = nodeRect
    ? nodeRect.top + nodeRect.height * anchor.nodeFractionY
    : paperRect.top + paperRect.height * anchor.paperFractionY;

  const scrollerStyle = getComputedStyle(scroller);
  const usableWidth = scroller.clientWidth
    - (Number.parseFloat(scrollerStyle.paddingLeft) || 0)
    - (Number.parseFloat(scrollerStyle.paddingRight) || 0);
  const shownX = paperRect.left + paperRect.width * anchor.paperFractionX;
  scroller.scrollTo({
    top: anchor.pinTop ? 0 : scroller.scrollTop + shownY - anchor.point.clientY,
    left: paperRect.width <= usableWidth + .5 ? 0 : scroller.scrollLeft + shownX - anchor.point.clientX,
    behavior: "instant"
  });
}

function clampUnit(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function clampZoom(value: number) {
  return Math.max(25, Math.min(200, value));
}
