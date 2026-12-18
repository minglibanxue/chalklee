import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { EditorState } from "@tiptap/pm/state";
import {
  CHALKLEE_RUNNING_SLOTS, chalkLeeChosenFamilies, chalkLeeHeaderFooter, chalkLeePageDecorationArea, chalkLeePageDecorationPicture, chalkLeeRunningLineVisible, chalkLeeRunningLook, chalkLeeRunningRuleWidthPt, chalkLeeRunningText, chalkLeeRunningTextForEditing, chalkLeeRunningTextFromEditing,
  type ChalkLeeHeaderFooter, type ChalkLeePageAppearance, type ChalkLeeRunningLine, type ChalkLeeRunningLook, type ChalkLeeRunningSlot, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { chalkLeePaperDecorationShows, isChalkLeeSeal } from "../../../shared/document/paperMarks";
import { paperViewport } from "./paperViewport";
import { DOCUMENT_PAGE_GAP_PX } from "../viewers/pageAppearance";
import { chalkLeeColumnLayout } from "./pagination";
import { chalkLeeChineseFaces, chalkLeeLatinFaces, quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import type { ChalkLeePaperElement } from "./paperElements";

const noSubscription = () => () => {};
const fullPaper = () => undefined;

type Place = "header" | "footer";
/** The header repeats on every sheet; only the one clicked is edited. */
type Editing = { place: Place; slot: ChalkLeeRunningSlot; page: number };

/** Space between a header or footer and the body text, as print uses it. */
export function chalkLeeRunningGapPt(marginPt: number) {
  return Math.max(4, Math.min(12, marginPt * .28));
}

/** Header and footer use their own fonts when set, else the body's. */
export function chalkLeeRunningFontFamilies(headerFooter: ChalkLeeHeaderFooter, body: ChalkLeeTextAppearance) {
  // Faces chosen for them apply to their own script, as in Word: page numbers and letters keep the body's Latin face
  // under a Chinese one, Chinese the body's Chinese face under a Latin one.
  return headerFooter.fontFamilies?.length
    ? chalkLeeChosenFamilies(headerFooter.fontFamilies, chalkLeeLatinFaces(body.fontFamilies), chalkLeeChineseFaces(body.fontFamilies)) : [...body.fontFamilies];
}

/** Space between the text and each rule. */
export const CHALKLEE_RUNNING_RULE_PADDING_PT = 3;

/** The rule on the side facing the body, and with `bothSides` on the far side too. */
function runningRuleStyle(look: ChalkLeeRunningLook, place: Place): React.CSSProperties {
  if (!look.rule) return {};
  const border = `${chalkLeeRunningRuleWidthPt(look.rule)}pt ${look.rule.style} ${look.rule.color}`;
  const padding = `${CHALKLEE_RUNNING_RULE_PADDING_PT}pt`;
  const [near, far] = place === "header" ? ["Bottom", "Top"] : ["Top", "Bottom"];
  return { [`border${near}`]: border, [`padding${near}`]: padding, ...(look.rule.bothSides ? { [`border${far}`]: border, [`padding${far}`]: padding } : {}) };
}

/** One undoable step that changes a single slot; an emptied line disappears. */
export function chalkLeeRunningSlotTransaction(state: EditorState, place: Place, slot: ChalkLeeRunningSlot, text: string) {
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  if (!layout) return null;
  const current = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const value = chalkLeeRunningTextFromEditing(text.replace(/[\r\n\t\u2028\u2029]+/g, " ")).trim().slice(0, 200);
  if ((current[place]?.[slot] ?? "") === value) return null;
  const line: ChalkLeeRunningLine = { ...current[place], [slot]: value };
  if (!value) delete line[slot];
  const next: ChalkLeeHeaderFooter = { ...current };
  if (chalkLeeRunningLineVisible(line)) next[place] = line;
  else delete next[place];
  return state.tr.setDocAttribute("runtimeLayout", { ...layout, headerFooter: next });
}

export const ChalkLeeRunningLines = memo(function ChalkLeeRunningLines({ editor, editable, layout, body, title, pageCount, front, pageWidthPx, pageHeightPx, page: paper, selected, onSelect, guides }: {
  editor: Editor | null;
  editable: boolean;
  layout: ChalkLeeEditorLayout;
  body: ChalkLeeTextAppearance;
  title: string;
  pageCount: number;
  /** Sheets before the body: the cover and contents. */
  front: number;
  pageWidthPx: number;
  pageHeightPx: number;
  page: ChalkLeePageAppearance;
  /** The header, footer or seal selected on the paper, outlined on every page. */
  selected?: ChalkLeePaperElement | null;
  onSelect?(element: ChalkLeePaperElement): void;
  /** While laying out: the margins' lines across each page, and the columns' edges. Never printed. */
  guides?: boolean;
}) {
  const margins = paper.marginsPt;
  const [editing, setEditing] = useState<Editing | null>(null);
  const viewport = editor && paperViewport(editor);
  const range = useSyncExternalStore(viewport?.subscribePages ?? noSubscription, () => viewport?.pages, fullPaper);
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const fontFamilies = chalkLeeRunningFontFamilies(headerFooter, body).map(quoteCssFontFamily).join(", ");
  // The cover and contents come before the body: they have no header or footer, and the body counts its pages from 1.
  const pageTop = (page: number) => page * (pageHeightPx + DOCUMENT_PAGE_GAP_PX);
  const sheet = (place: Place, page: number) => {
    if (page < front) return null;
    const line = headerFooter[place];
    const visible = chalkLeeRunningLineVisible(line);
    const marginPt = place === "header" ? margins.top : margins.bottom;
    const top = pageTop(page) + (place === "header" ? 0 : pageHeightPx - marginPt * 4 / 3);
    const box = { top, left: margins.left * 4 / 3, width: pageWidthPx - (margins.left + margins.right) * 4 / 3, height: marginPt * 4 / 3 };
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
          [place === "header" ? "paddingBottom" : "paddingTop"]: `${chalkLeeRunningGapPt(marginPt)}pt`,
          fontFamily: fontFamilies, fontSize: `${look.fontSizePt}pt`, color: look.color,
          fontWeight: look.fontWeight === "bold" ? 700 : 400, letterSpacing: look.letterSpacingEm ? `${look.letterSpacingEm}em` : undefined
        }}>
        <div className="chalklee-running-row" style={runningRuleStyle(look, place)}>
          {CHALKLEE_RUNNING_SLOTS.map(slot => {
            const text = line?.[slot] ?? "";
            const active = editingHere?.slot === slot;
            if (!slots.includes(slot)) return <span key={slot} className="chalklee-running-slot" data-slot={slot} />;
            return active && editor
              ? <RunningSlotEditor key={slot} slot={slot} text={text} onDone={value => {
                  setEditing(null);
                  const transaction = chalkLeeRunningSlotTransaction(editor.state, place, slot, value);
                  if (transaction) editor.view.dispatch(closeHistory(transaction));
                  editor.view.dispatch(closeHistory(editor.state.tr));
                }} />
              : <span key={slot} className="chalklee-running-slot" data-slot={slot} data-editable={editable ? "true" : undefined}
                  title={editable ? `点击修改${name}` : undefined}
                  onMouseDown={event => { if (editable) event.preventDefault(); }}
                  onClick={() => { if (!editable) return; onSelect?.(place); setEditing({ place, slot, page }); }}>
                  {chalkLeeRunningText(text, { page: page + 1 - front, pages: Math.max(1, pageCount - front), title })}
                </span>;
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
  const sealArea = seal ? chalkLeePageDecorationArea(paper, "left") : null;
  const sealTarget = (page: number) => !seal || !sealArea?.width || page < front || !chalkLeePaperDecorationShows(seal, page + 1, front) ? null : (
    <div key={`seal-${page}`} className="chalklee-seal-target" data-selected={selected === "seal" ? "true" : undefined} title="密封线"
      onClick={() => onSelect?.("seal")}
      style={{ top: pageTop(page) + sealArea.y * 4 / 3, left: sealArea.x * 4 / 3, width: sealArea.width * 4 / 3, height: sealArea.height * 4 / 3 }} />
  );
  const bodyGuide = (page: number) => page < front ? null : (
    <div key={`guide-${page}`} className="chalklee-paper-guide" aria-hidden="true" style={{ top: pageTop(page), width: pageWidthPx, height: pageHeightPx }}>
      <i data-axis="x" style={{ top }} /><i data-axis="x" style={{ top: bottom }} />
      <i data-axis="y" style={{ left }} /><i data-axis="y" style={{ left: right }} />
      {gutters.map(x => <i key={x} data-axis="y" style={{ left: x, top, bottom: pageHeightPx - bottom }} />)}
    </div>
  );
  return (
    <div className="chalklee-paper-running" aria-label="页眉页脚">
      {/* A watermark sits over the text and blends under it; side drawings are drawn with the paper, below the controls. */}
      <ChalkLeePageDecorationLayer layout={layout} page={paper} title={title} pageCount={pageCount} front={front} pageHeightPx={pageHeightPx} places={["content"]} />
      {guides ? [...pages].map(bodyGuide) : null}
      {[...pages].flatMap(page => [sheet("header", page), sheet("footer", page), sealTarget(page)])}
    </div>
  );
});

type DecorationPlace = "content" | "left" | "right";

/** Page drawings for the given areas, positioned on every sheet that shows them. */
export function ChalkLeePageDecorationLayer({ layout, page, title, pageCount, front, pageHeightPx, places }: {
  layout: ChalkLeeEditorLayout;
  page: ChalkLeePageAppearance;
  title: string;
  pageCount: number;
  front: number;
  pageHeightPx: number;
  places: readonly DecorationPlace[];
}) {
  const items = useChalkLeePageDecorations(layout, page, title, pageCount, front, places);
  return <>{items.map(item => <div key={item.key} className="chalklee-page-decoration" data-place={item.place} aria-hidden="true"
    style={{ top: item.page * (pageHeightPx + DOCUMENT_PAGE_GAP_PX) + item.y * 4 / 3, left: item.x * 4 / 3, width: item.width * 4 / 3, height: item.height * 4 / 3, backgroundImage: `url("${item.picture}")` }} />)}</>;
}

/** Each page's drawings, one picture per area; pages that show the same drawings share it. */
function useChalkLeePageDecorations(layout: ChalkLeeEditorLayout, page: ChalkLeePageAppearance, title: string, pageCount: number, front: number, places: readonly DecorationPlace[]) {
  const placeKey = places.join(",");
  return useMemo(() => {
    const decorations = layout.pageDecorations ?? [];
    if (!decorations.length) return [];
    const pictures = new Map<string, string | null>();
    const items: Array<{ key: string; page: number; place: string; picture: string; x: number; y: number; width: number; height: number }> = [];
    for (let index = front; index < pageCount; index++) {
      for (const place of placeKey.split(",") as DecorationPlace[]) {
        const shown = decorations.filter(decoration => decoration.place === place && chalkLeePaperDecorationShows(decoration, index + 1, front));
        if (!shown.length) continue;
        const area = chalkLeePageDecorationArea(page, place);
        const key = `${place}:${shown.map(decoration => decorations.indexOf(decoration)).join(",")}`;
        if (!pictures.has(key)) pictures.set(key, chalkLeePageDecorationPicture(shown, area, title));
        const picture = pictures.get(key);
        if (picture) items.push({ key: `${index}:${place}`, page: index, place, picture, ...area });
      }
    }
    return items;
  }, [layout.pageDecorations, page, title, pageCount, front, placeKey]);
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
    aria-placeholder="输入文字，{页码}、{总页数} 自动替换" spellCheck={false}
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
