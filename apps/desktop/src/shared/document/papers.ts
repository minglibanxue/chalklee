import { chalkLeePortraitPageSize, type ChalkLeePageAppearance } from "@chalklee/format";

export const chalkLeeMmToPt = (mm: number) => Math.round(mm * 72 / 25.4 * 100) / 100;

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

/** A paper's size standing upright, in points. */
export const chalkLeePaperSize = (paper: typeof CHALKLEE_PAPERS[number]) =>
  paper.mm ? { width: chalkLeeMmToPt(paper.mm[0]), height: chalkLeeMmToPt(paper.mm[1]) } : chalkLeePortraitPageSize({ size: paper.size });

/** The paper a name says, however it is spaced: 8 开, 8开, 大16开, B4. */
export function chalkLeePaperNamed(name: string) {
  const plain = (value: string) => value.replace(/\s+/g, "").toLocaleLowerCase(), wanted = plain(name);
  return CHALKLEE_PAPERS.find(paper => plain(paper.id) === wanted || plain(paper.label) === wanted) ?? null;
}
