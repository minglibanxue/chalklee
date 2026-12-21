import type { ChalkLeeColumnRule, ChalkLeeColumns } from "@chalklee/format";
import { CHALKLEE_MAX_BOX_COLUMNS } from "../../../shared/document/columnRuns";

/** Space between a box's columns when it says none. */
export const CHALKLEE_BOX_COLUMN_GAP_PT = 18;

/** The line between columns as CSS draws it; none for no line. */
export function chalkLeeColumnRuleCss(rule: ChalkLeeColumnRule | null | undefined): string {
  return rule ? `${rule.widthPt ?? .5}pt ${rule.style} ${rule.color ?? "currentColor"}` : "none";
}

/** A box's columns as it is set in them; null for one that is not. */
export function chalkLeeBoxColumns(value: unknown): ChalkLeeColumns | null {
  const columns = value as ChalkLeeColumns | null | undefined;
  if (!columns || !Number.isInteger(columns.count) || columns.count < 2) return null;
  return { ...columns, count: Math.min(CHALKLEE_MAX_BOX_COLUMNS, columns.count) };
}

/** The properties a box in columns gives its content. */
export function chalkLeeBoxColumnsStyle(columns: ChalkLeeColumns | null): Record<string, string | number> {
  if (!columns) return {};
  return {
    "--chalklee-box-column-count": columns.count,
    "--chalklee-box-column-gap": `${columns.gapPt ?? CHALKLEE_BOX_COLUMN_GAP_PT}pt`,
    "--chalklee-box-column-rule": chalkLeeColumnRuleCss(columns.rule)
  };
}
