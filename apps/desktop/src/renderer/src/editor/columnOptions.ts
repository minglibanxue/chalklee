import { CHALKLEE_MAX_BOX_COLUMNS } from "../../../shared/document/columnRuns";

export const CHALKLEE_COLUMN_LABELS = ["一栏", "两栏", "三栏", "四栏", "五栏", "六栏", "七栏", "八栏", "九栏", "十栏", "十一栏", "十二栏"];
export const CHALKLEE_LOCAL_COLUMN_LABELS = CHALKLEE_COLUMN_LABELS.slice(0, CHALKLEE_MAX_BOX_COLUMNS);

export type ChalkLeePickedColumns = { total: number; together: number; boxed: number };

/** A separate frame stays intact. Only neighbours outside it can share a new run. */
export function chalkLeePickedColumnHint({ total, together, boxed }: ChalkLeePickedColumns) {
  if (together >= total) return undefined;
  if (boxed === total) return "请点进框内，选择“这一块”分栏";
  if (boxed) return together ? `仅给框外相邻的 ${together} 道题分栏` : "请在框外勾选至少两道相邻的题";
  return together ? `仅给相邻的 ${together} 道题分栏` : "请至少勾选两道相邻的题";
}
