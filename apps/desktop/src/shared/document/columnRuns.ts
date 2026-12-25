import type { ChalkLeeBoxStyle, ChalkLeeColumns, ChalkLeeDocument } from "@chalklee/format";
import { chalkLeeBoxStyleForKind, chalkLeeBoxStyleShows } from "./blockKinds";

/** What a run of blocks set in columns is called: a block with 正文 of its own, drawn without a frame. */
export const CHALKLEE_COLUMNS_KIND = "分栏";
/** The look of a run set in columns where the template has none: no line, no fill, no title. */
export const CHALKLEE_COLUMNS_STYLE: { name: string; style: ChalkLeeBoxStyle } = {
  name: "box.mine-columns",
  style: { name: CHALKLEE_COLUMNS_KIND, appliesTo: [CHALKLEE_COLUMNS_KIND], spaceBeforePt: 6, spaceAfterPt: 6 }
};
/** Blocks a run in columns can hold; headings and other boxes stay across the page between runs. */
export const CHALKLEE_COLUMNS_HELD: ReadonlySet<string> = new Set(["paragraph", "image", "graphic", "blockMath", "table", "answerLines", "question", "questionGroup"]);
export const CHALKLEE_MAX_BOX_COLUMNS = 4;

/** Columns as a block keeps them, or null for one column; what cannot be is refused. */
export function chalkLeeColumnsValue(value: { count: number; gapPt?: number; rule?: ChalkLeeColumns["rule"] | null } | null): ChalkLeeColumns | null {
  if (!value || value.count <= 1) return null;
  if (!Number.isInteger(value.count) || value.count > CHALKLEE_MAX_BOX_COLUMNS) throw new Error(`分栏写 2 到 ${CHALKLEE_MAX_BOX_COLUMNS} 栏，一栏写 null。`);
  if (value.gapPt !== undefined && !(value.gapPt >= 0 && value.gapPt <= 144)) throw new Error("栏间距 gapPt 写 0 到 144 之间。");
  return { count: value.count, ...(value.gapPt !== undefined ? { gapPt: value.gapPt } : {}), ...(value.rule ? { rule: value.rule } : {}) };
}

type JsonNode = { type: string; attrs?: Record<string, any>; content?: JsonNode[] };

/** Whether a box is a run set in columns and nothing more: of 分栏, drawn without a line or a fill. */
export function chalkLeeIsColumnsRun(document: Pick<ChalkLeeDocument, "appearance">, box: JsonNode): boolean {
  const styles = document.appearance.boxStyles ?? {}, ref = box.attrs?.styleRef ?? document.appearance.defaults?.boxStyleRef;
  return box.attrs?.kind === CHALKLEE_COLUMNS_KIND && !box.attrs.knowledge && !chalkLeeBoxStyleShows(styles[ref] ?? {});
}

/**
 * The top-level blocks from index `first` to `last` set in columns, in a saved document: each run between headings,
 * page breaks and boxes goes into a block of 分栏, in the template's look for it or one without a frame; blocks already
 * set in columns among them become part of it, and empty lines at its ends stay outside. Returns how many runs there are.
 */
export function chalkLeeSetColumnsRuns(document: ChalkLeeDocument, first: number, last: number, columns: ChalkLeeColumns, createId: () => string): number {
  const nodes = document.content.content as unknown as JsonNode[];
  for (let index = last; index >= first; index--) {
    const node = nodes[index];
    if (!chalkLeeIsColumnsRun(document, node)) continue;
    nodes.splice(index, 1, ...node.content ?? []);
    last += (node.content?.length ?? 0) - 1;
  }
  const blank = (node: JsonNode) => node.type === "paragraph" && !node.content?.length;
  const runs: Array<{ from: number; to: number }> = [];
  for (let index = first; index <= last; index++) {
    if (!CHALKLEE_COLUMNS_HELD.has(nodes[index].type)) continue;
    const open = runs.at(-1);
    if (open && open.to === index - 1) open.to = index;
    else runs.push({ from: index, to: index });
  }
  for (const run of runs) {
    while (run.from <= run.to && blank(nodes[run.from])) run.from++;
    while (run.to >= run.from && blank(nodes[run.to])) run.to--;
  }
  const kept = runs.filter(run => run.from <= run.to);
  if (!kept.length) return 0;
  const appearance = document.appearance;
  let styleRef = chalkLeeBoxStyleForKind(appearance.boxStyles ?? {}, appearance.defaults?.boxStyleRef, CHALKLEE_COLUMNS_KIND);
  if (!styleRef) {
    appearance.boxStyles = { ...appearance.boxStyles, [CHALKLEE_COLUMNS_STYLE.name]: structuredClone(CHALKLEE_COLUMNS_STYLE.style) };
    styleRef = CHALKLEE_COLUMNS_STYLE.name;
  }
  for (const run of [...kept].reverse()) {
    const box: JsonNode = { type: "box", attrs: { id: createId(), styleRef, kind: CHALKLEE_COLUMNS_KIND, label: "", columns: structuredClone(columns) }, content: nodes.slice(run.from, run.to + 1) };
    nodes.splice(run.from, run.to - run.from + 1, box);
  }
  return kept.length;
}
