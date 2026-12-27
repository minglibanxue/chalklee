import { CHALKLEE_MAX_COLUMNS } from "./columnLayout";

/** The column a break makes what follows start in (`pageBreak.column`), or null for one that starts a new page. */
export function chalkLeeStartColumn(value: unknown): number | null {
  const column = value == null || value === "" ? NaN : Number(value);
  return Number.isInteger(column) && column >= 2 && column <= CHALKLEE_MAX_COLUMNS ? column : null;
}

/** Whether a saved block is such a break, not one to a new page. */
export const startsChalkLeeColumn = (block: { type?: unknown; attrs?: unknown } | null | undefined) =>
  block?.type === "pageBreak" && chalkLeeStartColumn((block.attrs as { column?: unknown } | undefined)?.column) !== null;
