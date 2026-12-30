import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  CHALKLEE_RUNNING_SLOTS, chalkLeeChosenFamilies, chalkLeeHeaderFooter, chalkLeePageDecorationArea, chalkLeePageDecorationPicture, chalkLeePageDecorationVaries, chalkLeePageShiftPt, chalkLeeRunningLineFor, chalkLeeRunningLineVisible, chalkLeeRunningLook, chalkLeeRunningParts, chalkLeeRunningRuleWidthPt, chalkLeeRunningTextForEditing, chalkLeeRunningTextFromEditing,
  type ChalkLeeHeaderFooter, type ChalkLeePageAppearance, type ChalkLeePageNumberStyle, type ChalkLeeRunningLine, type ChalkLeeRunningLook, type ChalkLeeRunningSlot, type ChalkLeeRunningText, type ChalkLeeRunningValues, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { chalkLeePaperDecorationShows, chalkLeeWatermarkBox, chalkLeeWatermarkOf, isChalkLeeSeal, isChalkLeeWatermark } from "../../../shared/document/paperMarks";
import { chalkLeePageDecorationTransaction, chalkLeeWatermarkTransaction } from "./paperElements";
import { chalkLeePagePictureBox, chalkLeePagePictureOf } from "../../../shared/document/pagePictures";
import { chalkLeeDecorationOnEvenPage } from "../../../shared/document/pageDrawings";
import { paperViewport, subscribePaperPages } from "./paperViewport";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeColumnLayout } from "./pagination";
import { chalkLeeColumnRuleCss } from "./boxColumns";
import type { ChalkLeeColumnRuleStretch } from "./paginationMeasure";
import { chalkLeeChineseFaces, chalkLeeLatinFaces, quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import type { ChalkLeePaperElement } from "./paperElements";

const fullPaper = () => undefined;

/** The same sheets carry the background, decorations and running lines. Expanding for
 * output notifies subscribers even when the page count itself has not changed. */
export function usePaperPageRange(editor: Editor | null) {
  const subscribe = useCallback((listener: () => void) => editor ? subscribePaperPages(editor, listener) : fullPaper, [editor]);
  return useSyncExternalStore(subscribe, () => editor ? paperViewport(editor)?.pages : undefined, fullPaper);
}

/** A sheet's page of the body, counted from 1; the cover and contents before it have none. */
const bodyPage = (sheet: number, front: number) => sheet + 1 - front;

/**
 * How far a sheet stands to the right of where the paper starts, in px. The body text keeps one column down the paper;
 * with mirrored margins a book's left-hand pages move round it, so their margins are the other way round.
 */
export function chalkLeeSheetShiftPx(page: ChalkLeePageAppearance, sheet: number, front: number) {
  return sheet < front ? 0 : chalkLeePageShiftPt(page, bodyPage(sheet, front)) * 4 / 3;
}

// Ordinary papers and print mount all sheets. A windowed paper mounts only nearby batches.
// When the page count changes React only reconciles the affected batches.
const SHEETS_PER_BATCH = 32;
const PaperSheets = memo(function PaperSheets({ start, count, background, height, page, front }: {
  start: number; count: number; background: React.CSSProperties; height: number; page: ChalkLeePageAppearance; front: number;
}) {
  return <>{Array.from({ length: count }, (_, i) =>
    <div key={start + i} className="chalklee-paper-sheet" style={{ ...background, top: (start + i) * (height + DOCUMENT_PAGE_GAP_PX), left: chalkLeeSheetShiftPx(page, start + i, front) || undefined }} />
  )}</>;
});

export const ChalkLeePaperSheets = memo(function ChalkLeePaperSheets({ editor, pageCount, background, height, page, front }: {
  editor: Editor | null; pageCount: number; background: React.CSSProperties; height: number; page: ChalkLeePageAppearance; front: number;
}) {
  const range = usePaperPageRange(editor);
  const first = Math.floor((range?.first ?? 0) / SHEETS_PER_BATCH) * SHEETS_PER_BATCH;
  const last = Math.min(pageCount - 1, range?.last ?? Infinity);
  const batches = [];
  for (let start = first; start <= last; start += SHEETS_PER_BATCH) {
    batches.push(<PaperSheets key={start} start={start} count={Math.min(SHEETS_PER_BATCH, pageCount - start)}
      background={background} height={height} page={page} front={front} />);
  }
  return <>{batches}</>;
});

/** The line between the columns, drawn here where the columns' own runs through a title across them (see columnRules). */
export function ChalkLeeColumnRules({ page, stretches }: { page: ChalkLeePageAppearance; stretches: readonly ChalkLeeColumnRuleStretch[] }) {
  const { count, widthPt, gapPt } = chalkLeeColumnLayout(page), line = chalkLeeColumnRuleCss(page.columnRule);
  return <>{stretches.flatMap(({ top, height }) => Array.from({ length: count - 1 }, (_, index) =>
    <div key={`${top}-${index}`} className="chalklee-column-rule" style={{ borderLeft: line, height, top: `calc(${page.marginsPt.top}pt + ${top}px)`,
      left: `${page.marginsPt.left + (index + 1) * widthPt + (index + .5) * gapPt - (page.columnRule?.widthPt ?? .5) / 2}pt` }} />))}</>;
}

type Place = "header" | "footer";
/** The header repeats on every sheet; only the one clicked is edited. */
type Editing = { place: Place; slot: ChalkLeeRunningSlot; page: number };

/** Space between a header or footer and the body text, as print uses it. */
export { chalkLeeRunningGapPt } from "@chalklee/format";
import { chalkLeeRunningGapPt } from "@chalklee/format";

/** Header and footer use their own fonts when set, else the body's. */
export function chalkLeeRunningFontFamilies(headerFooter: ChalkLeeHeaderFooter, body: ChalkLeeTextAppearance, line?: ChalkLeeRunningLine) {
  const chosen = line?.style?.fontFamilies ?? headerFooter.fontFamilies;
  // Faces chosen for them apply to their own script, as in Word: page numbers and letters keep the body's Latin face
  // under a Chinese one, Chinese the body's Chinese face under a Latin one.
  return chosen?.length
    ? chalkLeeChosenFamilies(chosen, chalkLeeLatinFaces(body.fontFamilies), chalkLeeChineseFaces(body.fontFamilies)) : [...body.fontFamilies];
}

/** Space between the text and each rule. */
export { CHALKLEE_RUNNING_RULE_PADDING_PT } from "@chalklee/format";
import { CHALKLEE_RUNNING_RULE_PADDING_PT } from "@chalklee/format";

/** The rule on the side facing the body, and with `bothSides` on the far side too. */
function runningRuleStyle(look: ChalkLeeRunningLook, place: Place): React.CSSProperties {
  if (!look.rule) return {};
  const border = `${chalkLeeRunningRuleWidthPt(look.rule)}pt ${look.rule.style} ${look.rule.color}`;
  const padding = `${CHALKLEE_RUNNING_RULE_PADDING_PT}pt`;
  const [near, far] = place === "header" ? ["Bottom", "Top"] : ["Top", "Bottom"];
  return { [`border${near}`]: border, [`padding${near}`]: padding, ...(look.rule.bothSides ? { [`border${far}`]: border, [`padding${far}`]: padding } : {}) };
}

/** The chapter and section each page of the body is in, for headers and drawings that name them. */
export type ChalkLeeRunningHeadings = readonly { chapter: string; section: string }[];

/** Whether a header, footer or page drawing names the chapter or section, so the pages' headings are followed. */
export function chalkLeeLayoutNamesHeadings(layout: Pick<ChalkLeeEditorLayout, "headerFooter" | "pageDecorations"> | null | undefined): boolean {
  const names = (text: string | undefined) => Boolean(text && /\{(chapter|section)\}/.test(text));
  const headerFooter = layout?.headerFooter;
  return Boolean(headerFooter && [headerFooter.header, headerFooter.footer, headerFooter.evenHeader, headerFooter.evenFooter]
    .some(line => CHALKLEE_RUNNING_SLOTS.some(slot => names(line?.[slot]))))
    || Boolean(layout?.pageDecorations?.some(decoration => names(decoration.svg)));
}

/** What a sheet's fields read: the body counts its pages from 1, after the cover and contents. */
export function chalkLeeSheetRunningValues(sheet: number, front: number, pageCount: number, title: string, headings?: ChalkLeeRunningHeadings): ChalkLeeRunningValues {
  const page = sheet + 1 - front;
  return { page, pages: Math.max(1, pageCount - front), title, ...headings?.[page - 1] };
}

/** A slot's text with its fields filled in; the page number in its badge when the line has one. */
function runningSlotContent(text: string, values: ChalkLeeRunningValues, badge: ChalkLeePageNumberStyle | undefined, colour: string) {
  return chalkLeeRunningParts(text).map((part, index) => typeof part === "string" ? part
    : part.field === "page" && badge
    ? <span key={index} className="chalklee-page-number" data-look={badge.look} style={{
      "--chalklee-page-number-color": badge.color ?? colour, color: badge.textColor, fontWeight: badge.textWeight
    } as React.CSSProperties}>{values.page}</span>
    : String(values[part.field] ?? ""));
}

/** A line's three texts without its look. */
const runningTextOf = (line: ChalkLeeRunningText | undefined): ChalkLeeRunningText =>
  Object.fromEntries(CHALKLEE_RUNNING_SLOTS.flatMap(slot => line?.[slot] ? [[slot, line[slot]]] : []));

/**
 * One undoable step that changes a single slot; an emptied line disappears. On an even page of a book whose even
 * pages are set apart, the even pages' text changes, starting from what they show.
 */
export function chalkLeeRunningSlotTransaction(state: EditorState, place: Place, slot: ChalkLeeRunningSlot, text: string, even = false) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const current = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const value = chalkLeeRunningTextFromEditing(text.replace(/[\r\n\t\u2028\u2029]+/g, " ")).trim().slice(0, 200);
  if (even && (state.doc.attrs.runtimePage as ChalkLeePageAppearance | null)?.differentOddEven) {
    const shown = runningTextOf(chalkLeeRunningLineFor(current, place, 2, true));
    if ((shown[slot] ?? "") === value) return null;
    const next: ChalkLeeRunningText = { ...shown, [slot]: value };
    if (!value) delete next[slot];
    return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: { ...current, [place === "header" ? "evenHeader" : "evenFooter"]: next } });
  }
  if ((current[place]?.[slot] ?? "") === value) return null;
  const line: ChalkLeeRunningLine = { ...current[place], [slot]: value };
  if (!value) delete line[slot];
  const next: ChalkLeeHeaderFooter = { ...current };
  if (chalkLeeRunningLineVisible(line)) next[place] = line;
  else delete next[place];
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: next });
}

export const ChalkLeeRunningLines = memo(function ChalkLeeRunningLines({ editor, editable, layout, body, title, headings, pageCount, front, pageWidthPx, pageHeightPx, page: paper, selected, onSelect, guides, picture, onPicture, onMoving }: {
  editor: Editor | null;
  editable: boolean;
  layout: ChalkLeeEditorLayout;
  body: ChalkLeeTextAppearance;
  title: string;
  /** The chapter and section of each page of the body, when a header or drawing names them. */
  headings?: ChalkLeeRunningHeadings;
  pageCount: number;
  /** Sheets before the body: the cover and contents. */
  front: number;
  pageWidthPx: number;
  pageHeightPx: number;
  page: ChalkLeePageAppearance;
  /** The header, footer or seal selected on the paper, outlined on every page. */
  selected?: ChalkLeePaperElement | null;
  onSelect?(element: ChalkLeePaperElement): void;
  /** The 装饰 picture chosen on its page, by its place among the page's drawings; a frame on the paper chooses it too. */
  picture?: number | null;
  onPicture?(index: number): void;
  /** While a drawing is dragged, the paper leaves it out: its picture follows the pointer here. */
  onMoving?(index: number | null): void;
  /** While laying out: the margins' lines across each page, and the columns' edges. Never printed. */
  guides?: boolean;
}) {
  const margins = paper.marginsPt;
  const [editing, setEditing] = useState<Editing | null>(null);
  const range = usePaperPageRange(editor);
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  // The cover and contents come before the body: they have no header or footer, and the body counts its pages from 1.
  const pageTop = (page: number) => page * (pageHeightPx + DOCUMENT_PAGE_GAP_PX);
  // The header and footer, and the watermark, keep to the body text; the rest of a sheet's drawing moves with the sheet.
  const sheetLeft = (page: number) => chalkLeeSheetShiftPx(paper, page, front);
  const sheet = (place: Place, page: number) => {
    if (page < front) return null;
    const values = chalkLeeSheetRunningValues(page, front, pageCount, title, headings);
    const line = chalkLeeRunningLineFor(headerFooter, place, values.page, paper.differentOddEven);
    const even = Boolean(paper.differentOddEven) && values.page % 2 === 0;
    const visible = chalkLeeRunningLineVisible(line);
    const marginPt = place === "header" ? margins.top : margins.bottom;
    const top = pageTop(page) + (place === "header" ? 0 : pageHeightPx - marginPt * 4 / 3);
    // The band is the whole margin from edge to edge of the sheet, as the guides show it, so words in the outer margin
    // are in it too; the row of words keeps to the body's width.
    const bodyWidth = pageWidthPx - (margins.left + margins.right) * 4 / 3, before = margins.left * 4 / 3 - sheetLeft(page);
    const box = { top, left: sheetLeft(page), width: pageWidthPx, height: marginPt * 4 / 3, paddingLeft: before, paddingRight: pageWidthPx - before - bodyWidth };
    const name = place === "header" ? "页眉" : "页脚";
    // Without a header or footer the margin stays blank: one is added from the properties or the Insert menu.
    if (!visible || (headerFooter.differentFirstPage && page === 0)) return null;
    const look = chalkLeeRunningLook(headerFooter, line);
    const editingHere = editing?.place === place && editing.page === page ? editing : null;
    const slots = CHALKLEE_RUNNING_SLOTS.filter(slot => line?.[slot]?.trim() || editingHere?.slot === slot);
    return (
      <div key={`${place}-${page}`} className="chalklee-running-line" data-place={place}
        data-selectable={onSelect ? "true" : undefined} data-selected={selected === place ? "true" : undefined}
        onClick={event => { if (event.target === event.currentTarget || (event.target as HTMLElement).matches(".chalklee-running-row, .chalklee-running-slot:empty")) onSelect?.(place); }}
        style={{
          ...box,
          [place === "header" ? "paddingBottom" : "paddingTop"]: `${chalkLeeRunningGapPt(marginPt, line)}pt`,
          fontFamily: chalkLeeRunningFontFamilies(headerFooter, body, line).map(quoteCssFontFamily).join(", "), fontSize: `${look.fontSizePt}pt`, color: look.color,
          fontWeight: look.fontWeight === "bold" ? 700 : 400, letterSpacing: look.letterSpacingEm ? `${look.letterSpacingEm}em` : undefined
        }}>
        <div className="chalklee-running-row" style={runningRuleStyle(look, place)}>
          {CHALKLEE_RUNNING_SLOTS.map(slot => {
            const text = line?.[slot] ?? "";
            const active = editingHere?.slot === slot;
            if (!slots.includes(slot)) return slot === "outer" ? null : <span key={slot} className="chalklee-running-slot" data-slot={slot} />;
            const shown = active && editor
              ? <RunningSlotEditor key={slot} slot={slot} text={text} onDone={value => {
                  setEditing(null);
                  const transaction = chalkLeeRunningSlotTransaction(editor.state, place, slot, value, even);
                  if (transaction) editor.view.dispatch(closeHistory(transaction));
                  editor.view.dispatch(closeHistory(editor.state.tr));
                }} />
              : <span key={slot} className="chalklee-running-slot" data-slot={slot} data-editable={editable ? "true" : undefined}
                  title={editable ? `点击修改${even ? "偶数页" : paper.differentOddEven ? "奇数页" : ""}${name}` : undefined}
                  onMouseDown={event => { if (editable) event.preventDefault(); }}
                  onClick={() => { if (!editable) return; onSelect?.(place); setEditing({ place, slot, page }); }}>
                  {runningSlotContent(text, values, line?.style?.pageNumber, look.color)}
                </span>;
            if (slot !== "outer") return shown;
            // The outer margin: the right one, a book's even pages' left. Centred in it, 10 mm or a quarter of it
            // from the paper's edge at most; longer words reach in towards the body, from the edge's side.
            const outerPt = margins.right, inset = Math.min(28.35, outerPt / 4), left = even ? -outerPt + inset : bodyWidth * 3 / 4 + inset;
            return <span key={slot} className="chalklee-running-outer" data-edge={even ? "left" : "right"}
              style={{ left: `${left}pt`, width: `${Math.max(0, outerPt - inset * 2)}pt` }}>{shown}</span>;
          })}
        </div>
      </div>
    );
  };
  // Keep the first target of Insert and the active input mounted even when
  // they are outside the visible pages. Expanding for print restores every line.
  const first = range?.first ?? 0, last = Math.min(pageCount - 1, range?.last ?? pageCount - 1);
  const pages = new Set<number>();
  if (first > 0 && pageCount) pages.add(0);
  if (first > 1 && headerFooter.differentFirstPage && pageCount > 1) pages.add(1);
  if (editing && editing.page < first && editing.page < pageCount) pages.add(editing.page);
  for (let page = first; page <= last; page++) pages.add(page);
  if (editing && editing.page > last && editing.page < pageCount) pages.add(editing.page);
  // The guides: each margin a line from edge to edge of the sheet, crossing as a 井 round the body, so the header and
  // footer are the bands above and below it; the columns' edges run the body's height. The cover and contents keep
  // their own layout and have none.
  const columns = chalkLeeColumnLayout(paper);
  const top = margins.top * 4 / 3, bottom = pageHeightPx - margins.bottom * 4 / 3;
  const left = margins.left * 4 / 3, right = pageWidthPx - margins.right * 4 / 3;
  const gutters = Array.from({ length: columns.count - 1 }, (_, index) => left + ((index + 1) * columns.widthPt + index * columns.gapPt) * 4 / 3)
    .flatMap(edge => [edge, edge + columns.gapPt * 4 / 3]);
  // The seal is drawn with the paper; over it, on each page it is on, its margin selects it as a header's band does.
  const seal = onSelect ? layout.pageDecorations?.find(isChalkLeeSeal) : undefined;
  const sealTarget = (page: number) => {
    const sealArea = seal && page >= front ? chalkLeePageDecorationArea(paper, "left", bodyPage(page, front)) : null;
    return !seal || !sealArea?.width || !chalkLeePaperDecorationShows(seal, page + 1, front) ? null : (
      <div key={`seal-${page}`} className="chalklee-seal-target" data-selected={selected === "seal" ? "true" : undefined} title="密封线"
        onClick={() => onSelect?.("seal")}
        style={{ top: pageTop(page) + sealArea.y * 4 / 3, left: sheetLeft(page) + sealArea.x * 4 / 3, width: sealArea.width * 4 / 3, height: sealArea.height * 4 / 3 }} />
    );
  };
  // The watermark, while its page is open, and the 装饰 pictures, while theirs is: framed on each page they are on,
  // dragged to move one and by a corner of the chosen one to size it, as far as the paper's edge. While dragging, a
  // picture of the drawing alone follows the pointer and the drawing is changed once, when it is let go.
  const [moving, setMoving] = useState<{ index: number; dx: number; dy: number; scale: number } | null>(null);
  const bodyArea = chalkLeePageDecorationArea(paper, "content"), sheetArea = chalkLeePageDecorationArea(paper, "page");
  const decorations = layout.pageDecorations ?? [];
  type Movable = { index: number; current: boolean; box: { x: number; y: number; width: number; height: number; angle: number }; size: number; sizes: readonly [number, number]; onSheet?: boolean; across?: boolean; change(dx: number, dy: number, scale: number): Transaction | null };
  const movables = ((): Movable[] => {
    if (!editor) return [];
    if (selected === "watermark") {
      const watermark = chalkLeeWatermarkOf(decorations), index = decorations.findIndex(isChalkLeeWatermark);
      if (!watermark || index < 0) return [];
      const box = chalkLeeWatermarkBox(paper, watermark);
      return [{ index, current: true, box: { ...box, x: bodyArea.x + box.x, y: bodyArea.y + box.y }, size: watermark.size, sizes: watermark.kind === "image" ? [.05, 1] : [.2, 1.6],
        change: (dx, dy, scale) => chalkLeeWatermarkTransaction(editor.state, scale !== 1 ? { size: watermark.size * scale }
          : { x: (box.x + dx) / Math.max(1, bodyArea.width), y: (box.y + dy) / Math.max(1, bodyArea.height) }) }];
    }
    if (selected !== "decoration") return [];
    return decorations.flatMap((decoration, index) => {
      const shown = chalkLeePagePictureOf(decoration);
      if (!shown) return [];
      const box = chalkLeePagePictureBox(paper, shown);
      return [{ index, current: index === picture, box: { ...box, angle: 0 }, size: shown.size, sizes: [.03, 1] as const, onSheet: true, across: shown.even !== "same",
        change: (dx: number, dy: number, scale: number) => chalkLeePageDecorationTransaction(editor.state, index, scale !== 1 ? { size: shown.size * scale }
          : { x: (box.x + dx) / Math.max(1, sheetArea.width), y: (box.y + dy) / Math.max(1, sheetArea.height) }) }];
    });
  })();
  const movingDrawn = moving ? decorations[moving.index] : undefined;
  const movingArea = chalkLeePageDecorationArea(paper, movingDrawn?.place ?? "page");
  // A picture on the other side of a book's even pages is dragged from there too, the way it moves turned round.
  const evenPage = (page: number) => Boolean(paper.differentOddEven) && page >= front && bodyPage(page, front) % 2 === 0;
  const across = (movable: Movable | undefined | null, page: number) => Boolean(movable?.across) && evenPage(page);
  const middle = (movable: Movable, page: number) => across(movable, page) ? sheetArea.width - movable.box.x : movable.box.x;
  const [movingAlone, movingAcross] = useMemo(() => [movingDrawn, movingDrawn && chalkLeeDecorationOnEvenPage(movingDrawn)]
    .map(drawn => drawn ? chalkLeePageDecorationPicture([drawn], chalkLeePageDecorationArea(paper, drawn.place), title) : null),
    [movingDrawn, paper, title]); // eslint-disable-line react-hooks/exhaustive-deps
  // The paper draws them into it; while one is dragged, its picture here follows the pointer instead.
  useEffect(() => { onMoving?.(moving?.index ?? null); }, [moving?.index]); // eslint-disable-line react-hooks/exhaustive-deps
  const drag = (event: React.PointerEvent<HTMLElement>, movable: Movable, resize: boolean, turned: boolean) => {
    if (event.button !== 0 || !editor) return;
    event.preventDefault();
    event.stopPropagation();
    if (!movable.current) onPicture?.(movable.index);
    const frame = (event.currentTarget.closest(".chalklee-watermark-frame") ?? event.currentTarget) as HTMLElement;
    const sheet = frame.closest<HTMLElement>(".chalklee-paper");
    const zoom = sheet && sheet.offsetWidth ? sheet.getBoundingClientRect().width / sheet.offsetWidth : 1;
    const centre = frame.getBoundingClientRect();
    const cx = centre.left + centre.width / 2, cy = centre.top + centre.height / 2;
    const reach = Math.max(4, Math.hypot(event.clientX - cx, event.clientY - cy));
    const startX = event.clientX, startY = event.clientY;
    let change = { index: movable.index, dx: 0, dy: 0, scale: 1 };
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      if (resize) {
        const scale = Math.hypot(next.clientX - cx, next.clientY - cy) / reach;
        change = { ...change, scale: Math.min(movable.sizes[1], Math.max(movable.sizes[0], movable.size * scale)) / movable.size };
      } else {
        // In points; the centre stays on the paper, into the margins, the header and the footer, not past the edge.
        const dx = (turned ? startX - next.clientX : next.clientX - startX) / zoom * 3 / 4, dy = (next.clientY - startY) / zoom * 3 / 4;
        change = { ...change, dx: Math.min(sheetArea.width - movable.box.x, Math.max(-movable.box.x, dx)), dy: Math.min(sheetArea.height - movable.box.y, Math.max(-movable.box.y, dy)) };
      }
      setMoving(change);
    };
    const end = () => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", end);
      target.removeEventListener("pointercancel", end);
      setMoving(null);
      if (Math.abs(change.dx) < .5 && Math.abs(change.dy) < .5 && Math.abs(change.scale - 1) < .005) return;
      const transaction = movable.change(change.dx, change.dy, change.scale);
      if (transaction) editor.view.dispatch(closeHistory(transaction));
      editor.view.dispatch(closeHistory(editor.state.tr));
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", end);
    target.addEventListener("pointercancel", end);
  };
  const frames = (page: number) => movables.filter(movable => chalkLeePaperDecorationShows(decorations[movable.index], page + 1, front)).map(movable => {
    const shift = moving?.index === movable.index ? moving : null, turned = across(movable, page);
    return <div key={`frame-${movable.index}-${page}`} className="chalklee-watermark-frame" data-current={movable.current ? "true" : undefined}
      title={movable.current ? "拖动移动，拖动角上调整大小" : "拖动移动"} onPointerDown={event => drag(event, movable, false, turned)}
      style={{
        left: (movable.onSheet ? sheetLeft(page) : 0) + (middle(movable, page) + (turned ? -1 : 1) * (shift?.dx ?? 0)) * 4 / 3, top: pageTop(page) + (movable.box.y + (shift?.dy ?? 0)) * 4 / 3,
        width: movable.box.width * (shift?.scale ?? 1) * 4 / 3, height: movable.box.height * (shift?.scale ?? 1) * 4 / 3,
        transform: `translate(-50%, -50%) rotate(${movable.box.angle}deg)`
      }}>
      {movable.current ? (["nw", "ne", "sw", "se"] as const).map(corner => <span key={corner} className="chalklee-watermark-handle" data-corner={corner}
        onPointerDown={event => drag(event, movable, true, turned)} />) : null}
    </div>;
  });
  const following = (page: number) => {
    const movable = moving && movables.find(item => item.index === moving.index);
    if (!moving || !movable || !movingAlone || !movingDrawn || !chalkLeePaperDecorationShows(movingDrawn, page + 1, front)) return null;
    return <div key={`moving-${page}`} className="chalklee-page-decoration" data-moving="true" aria-hidden="true" style={{
      top: pageTop(page) + movingArea.y * 4 / 3, left: sheetLeft(page) + chalkLeePageDecorationArea(paper, movingDrawn.place, bodyPage(page, front)).x * 4 / 3, width: movingArea.width * 4 / 3, height: movingArea.height * 4 / 3,
      backgroundImage: `url("${across(movable, page) ? movingAcross : movingAlone}")`,
      transformOrigin: `${(middle(movable, page) - movingArea.x) * 4 / 3}px ${(movable.box.y - movingArea.y) * 4 / 3}px`,
      transform: `translate(${(across(movable, page) ? -1 : 1) * moving.dx * 4 / 3}px, ${moving.dy * 4 / 3}px) scale(${moving.scale})`
    }} />;
  };
  const bodyGuide = (page: number) => {
    if (page < front) return null;
    const shift = sheetLeft(page);
    return <div key={`guide-${page}`} className="chalklee-paper-guide" aria-hidden="true" style={{ top: pageTop(page), left: shift || undefined, width: pageWidthPx, height: pageHeightPx }}>
      <i data-axis="x" style={{ top }} /><i data-axis="x" style={{ top: bottom }} />
      <i data-axis="y" style={{ left: left - shift }} /><i data-axis="y" style={{ left: right - shift }} />
      {gutters.map(x => <i key={x} data-axis="y" style={{ left: x - shift, top, bottom: pageHeightPx - bottom }} />)}
    </div>;
  };
  return (
    <div className="chalklee-paper-running" aria-label="页眉页脚">
      {/* Page drawings are drawn with the paper, under the text; one being dragged follows the pointer here. */}
      {movingAlone ? [...pages].map(following) : null}
      {guides ? [...pages].map(bodyGuide) : null}
      {[...pages].flatMap(page => [sheet("header", page), sheet("footer", page), sealTarget(page), ...frames(page)])}
    </div>
  );
});

type DecorationPlace = "page" | "content" | "left" | "right";

/** Page drawings for the given areas, positioned on every sheet that shows them. */
export function ChalkLeePageDecorationLayer({ layout, page, title, headings, pageCount, front, pageHeightPx, places, range }: {
  range: ReturnType<typeof usePaperPageRange>;
  layout: ChalkLeeEditorLayout;
  page: ChalkLeePageAppearance;
  title: string;
  headings?: ChalkLeeRunningHeadings;
  pageCount: number;
  front: number;
  pageHeightPx: number;
  places: readonly DecorationPlace[];
}) {
  const items = useChalkLeePageDecorations(layout, page, title, headings, pageCount, front, places, range);
  return <>{items.map(item => <div key={item.key} className="chalklee-page-decoration" data-place={item.place} aria-hidden="true"
    style={{ top: item.page * (pageHeightPx + DOCUMENT_PAGE_GAP_PX) + item.y * 4 / 3, left: item.x * 4 / 3, width: item.width * 4 / 3, height: item.height * 4 / 3, backgroundImage: `url("${item.picture}")`,
      ...item.place === "page" ? { "--chalklee-decoration-margins": decorationMargins(item, chalkLeePageDecorationArea(page, "content", bodyPage(item.page, front))) } : {} } as CSSProperties} />)}</>;
}

/** The part of a whole-page drawing in the margins above and below the page's body, as a clip on the drawing. */
function decorationMargins(item: { x: number; y: number; width: number; height: number; shift: number }, body: { x: number; y: number; width: number; height: number }) {
  const px = (pt: number) => `${Math.round(pt * 4 / 3 * 100) / 100}px`;
  const top = px(body.y - item.y), bottom = px(body.y + body.height - item.y);
  return `polygon(0 0, 100% 0, 100% ${top}, 0 ${top}, 0 ${bottom}, 100% ${bottom}, 100% 100%, 0 100%)`;
}

/**
 * Each page's drawings, one picture per area; pages that show the same drawings share it, unless one writes the page
 * number or chapter.
 */
function useChalkLeePageDecorations(layout: ChalkLeeEditorLayout, page: ChalkLeePageAppearance, title: string, headings: ChalkLeeRunningHeadings | undefined, pageCount: number, front: number, places: readonly DecorationPlace[], range: ReturnType<typeof usePaperPageRange>) {
  const placeKey = places.join(",");
  return useMemo(() => {
    const decorations = layout.pageDecorations ?? [];
    if (!decorations.length) return [];
    const pictures = new Map<string, string | null>();
    const items: Array<{ key: string; page: number; place: string; picture: string; x: number; y: number; width: number; height: number; shift: number }> = [];
    const end = range ? Math.min(pageCount, range.last + 1) : pageCount;
    for (let index = Math.max(front, range?.first ?? 0); index < end; index++) {
      for (const place of placeKey.split(",") as DecorationPlace[]) {
        const chosen = decorations.filter(decoration => decoration.place === place && chalkLeePaperDecorationShows(decoration, index + 1, front));
        if (!chosen.length) continue;
        const area = chalkLeePageDecorationArea(page, place, bodyPage(index, front)), shift = chalkLeeSheetShiftPx(page, index, front);
        // A book's even page is the odd one the other way round: a side margin is the other side's width, and the
        // built-in decorations face the other way. Its drawing is drawn again for it.
        const even = Boolean(page.differentOddEven) && index >= front && bodyPage(index, front) % 2 === 0;
        const shown = even ? chosen.map(chalkLeeDecorationOnEvenPage) : chosen;
        const own = shown.some(chalkLeePageDecorationVaries);
        const key = `${place}:${chosen.map(decoration => decorations.indexOf(decoration)).join(",")}${own ? `@${index}` : shift || even ? "~" : ""}`;
        if (!pictures.has(key)) pictures.set(key, chalkLeePageDecorationPicture(shown, area, chalkLeeSheetRunningValues(index, front, pageCount, title, headings)));
        const picture = pictures.get(key);
        if (picture) items.push({ key: `${index}:${place}`, page: index, place, picture, ...area, x: area.x + shift * 3 / 4, shift: shift * 3 / 4 });
      }
    }
    return items;
  }, [layout.pageDecorations, page, title, headings, pageCount, front, placeKey, range]);
}

function RunningSlotEditor({ slot, text, onDone }: { slot: ChalkLeeRunningSlot; text: string; onDone(value: string): void }) {
  const ref = useRef<HTMLSpanElement>(null);
  const done = useRef(false);
  const composing = useRef(false);
  const initial = useRef(chalkLeeRunningTextForEditing(text));
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.focus();
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
  }, []);
  const finish = (value: string) => {
    if (done.current) return;
    done.current = true;
    onDone(value);
  };
  return <span ref={ref} className="chalklee-running-slot" data-slot={slot} data-editing="true"
    contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label="页眉页脚文字"
    aria-placeholder="输入文字，{页码}、{总页数}、{大标题} 自动替换" spellCheck={false}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && (key === "s" || key === "p")) return;
      event.stopPropagation();
      if (event.nativeEvent.isComposing || composing.current) return;
      if (event.key === "Enter") { event.preventDefault(); finish(event.currentTarget.textContent ?? ""); }
      if (event.key === "Escape") { event.preventDefault(); finish(initial.current); }
    }}
    onPaste={event => event.stopPropagation()}
    onBlur={event => finish(event.currentTarget.textContent ?? "")}
  >{initial.current}</span>;
}
