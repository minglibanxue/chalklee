import { chalkLeePaperMarks, chalkLeePaperMarksRedrawn } from "../../../shared/document/paperMarks";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import type { EditorState } from "@tiptap/pm/state";
import { chalkLeePortraitPageSize, type ChalkLeePageAppearance } from "@chalklee/format";
import { chalkLeeColumnLayout, chalkLeePageSizePt, CHALKLEE_MAX_COLUMNS } from "./pagination";

export type ChalkLeePagePatch = Omit<Partial<ChalkLeePageAppearance>, "marginsPt"> & {
  marginsPt?: Partial<ChalkLeePageAppearance["marginsPt"]>;
};

export const chalkLeeMarginPresets = [
  { id: "narrow", label: "窄", pt: 36 },
  { id: "standard", label: "标准", pt: 72 },
  { id: "wide", label: "宽", pt: 90 }
] as const;

export function chalkLeeMarginPreset(page: ChalkLeePageAppearance) {
  return chalkLeeMarginPresets.find(preset => Object.values(page.marginsPt).every(value => Math.abs(value - preset.pt) < .05))?.id ?? "custom";
}

const mmToPt = (mm: number) => Math.round(mm * 72 / 25.4 * 100) / 100;

/**
 * The papers to choose from. Those the format has no name for (B4, 8 开) are kept by their size alone, which any
 * version opens, and are called by name again wherever a document has that size.
 */
export const CHALKLEE_PAPERS: ReadonlyArray<{ id: string; label: string; size: ChalkLeePageAppearance["size"]; mm?: readonly [width: number, height: number] }> = [
  { id: "A4", label: "A4", size: "A4" }, { id: "A3", label: "A3", size: "A3" },
  { id: "B4", label: "B4", size: "custom", mm: [257, 364] }, { id: "B5", label: "B5", size: "custom", mm: [182, 257] },
  { id: "8k", label: "8 开", size: "custom", mm: [260, 368] }, { id: "16k", label: "16 开", size: "custom", mm: [184, 260] },
  { id: "16k-large", label: "大 16 开", size: "custom", mm: [210, 285] },
  { id: "Letter", label: "Letter", size: "Letter" }, { id: "slide", label: "课件 16:9", size: "slide" }
];
export const CHALKLEE_CUSTOM_PAPER = "custom";
/** A side of a paper typed in, in millimetres: from a small card up to an unfolded sheet. */
export const CHALKLEE_PAPER_SIDE_MM = [80, 1200] as const;

const paperSize = (paper: typeof CHALKLEE_PAPERS[number]) => paper.mm ? { width: mmToPt(paper.mm[0]), height: mmToPt(paper.mm[1]) } : chalkLeePortraitPageSize({ size: paper.size });

/** The paper a page is, by its name or its size, within the millimetre a file made elsewhere rounds to. */
export function chalkLeePaperOf(page: ChalkLeePageAppearance) {
  if (page.size !== "custom") return CHALKLEE_PAPERS.find(paper => paper.id === page.size) ?? null;
  const { width, height } = chalkLeePortraitPageSize(page);
  return CHALKLEE_PAPERS.find(paper => { const size = paperSize(paper); return Math.abs(width - size.width) < 3 && Math.abs(height - size.height) < 3; }) ?? null;
}

/** A change of paper keeping as many of the page's columns as the new one has room for. */
function withColumnsThatFit(page: ChalkLeePageAppearance, patch: ChalkLeePagePatch): ChalkLeePagePatch {
  const { maxCount } = chalkLeeColumnLayout({ ...page, ...patch, marginsPt: { ...page.marginsPt, ...patch.marginsPt } });
  return (page.columnCount ?? 1) > maxCount ? { ...patch, columnCount: Math.max(1, maxCount) } : patch;
}

/** Another paper for a page. Slides lie wide with narrow margins; leaving them, paper stands upright again. */
export function chalkLeePaperPatch(page: ChalkLeePageAppearance, id: string): ChalkLeePagePatch | null {
  const paper = CHALKLEE_PAPERS.find(item => item.id === id);
  if (!paper) return null;
  if (paper.size === "slide") return withColumnsThatFit(page, { size: "slide", orientation: "landscape", marginsPt: { top: 36, right: 36, bottom: 36, left: 36 } });
  const { width, height } = paperSize(paper);
  return withColumnsThatFit(page, { size: paper.size, ...paper.mm ? { widthPt: width, heightPt: height } : {}, ...page.size === "slide" ? { orientation: "portrait" } : {} });
}

/** One side of the page as it lies, typed in millimetres; null for one no paper has. */
export function chalkLeePaperSidePatch(page: ChalkLeePageAppearance, side: "width" | "height", mm: number): ChalkLeePagePatch | null {
  if (!Number.isFinite(mm) || mm < CHALKLEE_PAPER_SIDE_MM[0] || mm > CHALKLEE_PAPER_SIDE_MM[1]) return null;
  const before = chalkLeePageSizePt(page), width = side === "width" ? mmToPt(mm) : before.width, height = side === "height" ? mmToPt(mm) : before.height;
  // A page wider than it is tall is one lying down: kept upright, with which way it lies beside it.
  return withColumnsThatFit(page, { size: "custom", orientation: width > height ? "landscape" : "portrait", widthPt: Math.min(width, height), heightPt: Math.max(width, height) });
}

/** Page edits use document steps so they share undo, autosave and content revision tracking. */
export function chalkLeePageSettingsTransaction(state: EditorState, patch: ChalkLeePagePatch) {
  const current = state.doc.attrs.runtimePage as ChalkLeePageAppearance | null;
  if (!current) return null;
  const { widthPt: _width, heightPt: _height, ...kept } = current;
  // A size of its own goes with it when the page takes a paper that has a name.
  const page = { ...patch.size && patch.size !== "custom" ? kept : current, ...patch, marginsPt: { ...current.marginsPt, ...patch.marginsPt } };
  const { width, height } = chalkLeePageSizePt(page);
  const margins = page.marginsPt;
  if (![width, height].every(value => Number.isFinite(value) && value > 0)
    || !Object.values(margins).every(value => Number.isFinite(value) && value >= 0)
    || margins.left + margins.right > width - 36
    || margins.top + margins.bottom > height - 36
    || (page.columnCount != null && (!Number.isInteger(page.columnCount) || page.columnCount < 1 || page.columnCount > CHALKLEE_MAX_COLUMNS))
    || (page.columnGapPt != null && (!Number.isFinite(page.columnGapPt) || page.columnGapPt < 0))
    || (page.columnCount ?? 1) > chalkLeeColumnLayout(page).maxCount
    || JSON.stringify(current) === JSON.stringify(page)) return null;
  const transaction = state.tr.setDocAttribute("runtimePage", page);
  // 密封线, 水印 and the 装饰 pictures are drawn to the page's size and margins.
  const layout = state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const marks = chalkLeePaperMarks(layout?.pageDecorations);
  if (marks.seal && !margins.left && current.marginsPt.left) return null;
  return layout?.pageDecorations?.length ? transaction.setDocAttribute("runtimeLayout", { ...layout, pageDecorations: chalkLeePaperMarksRedrawn(layout.pageDecorations, page) }) : transaction;
}
