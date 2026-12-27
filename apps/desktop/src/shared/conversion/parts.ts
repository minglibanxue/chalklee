import type { ChalkLeeConvertedPart, ChalkLeeProvenance } from "@chalklee/format";

/** Pages `from` to `to` of an original, both included. */
export interface PageRange { from: number; to: number }

/** A PDF longer than this is offered a few pages first. A whole paper is usually shorter. */
export const LONG_ORIGINAL_PAGES = 20;
/** Up to this many pages convert well enough with any model, the slow ones too. */
export const SHORT_ORIGINAL_PAGES = 3;
/** The pages suggested to see how a long original converts. */
export const FIRST_PART_PAGES = 10;
/** The pages of the next part when the teacher goes on a few pages at a time. */
export const PART_PAGES = 20;
/**
 * The most pages one part can have: they are read, organized and checked together. All of an original, or all that is
 * left of it, is converted this many pages at a time: read side by side and organized whole, they are done sooner and
 * put together better than a few at a time.
 */
export const MAX_PART_PAGES = 200;
/** Even a range of pages is read from the original. Joined sources share this budget. */
export const MAX_CONVERSION_BYTES = 100 * 1024 * 1024;

/** The most page images one conversion reads: a sheet of two pages gives two, and a part comes with the pages beside it. */
export const MAX_IMPORT_UNITS = MAX_PART_PAGES * 2 + 4;

const pageNumber = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 1;

/** Why these pages can't be converted as one part, in the teacher's words; undefined when they can. */
export function pageRangeProblem(range: PageRange, pageCount?: number): string | undefined {
  if (!pageNumber(range?.from) || !pageNumber(range.to)) return "请输入起止页码。";
  if (range.from > range.to) return "开始页不能在结束页后面。";
  if (pageCount !== undefined && range.to > pageCount) return `这份 PDF 共 ${pageCount} 页。`;
  if (range.to - range.from + 1 > MAX_PART_PAGES) return `一次最多转换 ${MAX_PART_PAGES} 页。`;
  return undefined;
}

/** Page ranges in order, those that touch or overlap joined. */
export function joinPageRanges(ranges: readonly PageRange[]): PageRange[] {
  const joined: PageRange[] = [];
  for (const { from, to } of [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const last = joined.at(-1);
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to);
    else joined.push({ from, to });
  }
  return joined;
}

export const pageRangesInclude = (ranges: readonly PageRange[], page: number) => ranges.some(range => page >= range.from && page <= range.to);
export const countPages = (ranges: readonly PageRange[]) => joinPageRanges(ranges).reduce((sum, range) => sum + range.to - range.from + 1, 0);
/** "1–10、60–67": page ranges as the teacher reads them. */
export const pageRangesText = (ranges: readonly PageRange[]) => joinPageRanges(ranges).map(({ from, to }) => from === to ? String(from) : `${from}–${to}`).join("、");

/** The pages not in `converted`, in order. */
export function remainingPages(pageCount: number, converted: readonly PageRange[]): PageRange[] {
  const left: PageRange[] = [];
  let next = 1;
  for (const { from, to } of joinPageRanges(converted)) {
    if (from > next) left.push({ from: next, to: Math.min(from - 1, pageCount) });
    next = Math.max(next, to + 1);
  }
  if (next <= pageCount) left.push({ from: next, to: pageCount });
  return left.filter(range => range.from <= range.to);
}

/**
 * The next pages to convert: the first ones left, up to `size`. A few pages that would be left over on their own are
 * taken along, so the last part isn't one or two pages that miss the context around them.
 */
export function nextPart(pageCount: number, converted: readonly PageRange[], size: number): PageRange | undefined {
  const [first] = remainingPages(pageCount, converted);
  if (!first) return undefined;
  const left = first.to - first.from + 1, most = Math.min(size, MAX_PART_PAGES);
  return { from: first.from, to: left <= Math.min(most + Math.floor(most / 4), MAX_PART_PAGES) ? first.to : first.from + most - 1 };
}

/** The converted pages a part is read together with, so a question running on from or into them is put together whole. */
export function neighbouringPages(range: PageRange, converted: readonly PageRange[]): number[] {
  return [range.from - 1, range.to + 1].filter(page => pageRangesInclude(converted, page));
}

export interface PartlyConverted { sourceId: string; pageCount: number; parts: ChalkLeeConvertedPart[] }

/**
 * How far a document converted in parts has got. Undoing a part takes its content out but not its entry here, and the
 * document may have been put back to an earlier version by other means, so a part counts only while content from its
 * pages is left. `sourceHash` picks the original when the document quotes others as well.
 */
export function partlyConverted(provenance: ChalkLeeProvenance | undefined, sourceHash?: string): PartlyConverted | undefined {
  const source = provenance?.sources.find(item => item.type === "pdf" && pageNumber(item.pageCount) && Array.isArray(item.convertedParts)
    && (!sourceHash || item.sha256?.toLowerCase() === sourceHash.toLowerCase()));
  if (!source) return undefined;
  const pages = new Set((provenance!.anchors ?? []).flatMap(anchor => anchor.sourceId === source.id && anchor.locator.kind === "pdf" && anchor.locator.page ? [anchor.locator.page] : []));
  const parts = source.convertedParts!.filter(part => {
    if (pageRangeProblem({ from: part.from, to: part.to }, source.pageCount) && part.to - part.from + 1 <= MAX_PART_PAGES) return false;
    if (part.empty) return true;
    for (let page = part.from; page <= part.to; page++) if (pages.has(page)) return true;
    return false;
  });
  return { sourceId: source.id, pageCount: source.pageCount!, parts };
}
