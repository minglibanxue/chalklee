import { chalkLeeAppearanceChanges, chalkLeeResolvedAppearance, sameChalkLeeValue, type ChalkLeeStoredAppearance } from "./appearance";
import type { ChalkLeeAppearance } from "./types";

/**
 * How files written by earlier versions are read. Each step here turns what an older file says into the current
 * form and is never written back: the types, the schema and `docs/chalklee-format.md` describe only the current
 * form. The application adds its own step for question kinds (see `setChalkLeeDocumentUpgrade`).
 */

/** The document schema versions this version opens. Files of the older one are read into the current form. */
export const CHALKLEE_READABLE_SCHEMA_VERSIONS: readonly string[] = ["chalklee/0.3", "chalklee/0.2"];

/**
 * What new documents were given under `chalklee/0.2`, which stored every item. Items of such a file equal to
 * these count as never changed. Fixed: do not edit when the standard appearance changes.
 */
const SCHEMA_0_2_APPEARANCE: Readonly<ChalkLeeAppearance> = {
  page: {
    size: "A4",
    orientation: "portrait",
    marginsPt: { top: 45.5, right: 54, bottom: 72, left: 54 },
    background: { type: "solid", color: "#FFFFFF" },
    printBackground: false
  },
  body: {
    fontFamilies: ["Times New Roman", "Songti SC", "SimSun", "Noto Serif SC", "serif"],
    fontSizePt: 10.5,
    lineHeight: 1.485714,
    color: "#000000"
  },
  defaults: {
    questionStyleRef: "question.exam",
    optionStyleRef: "option.exam",
    answerStyleRef: "answer.standard",
    analysisStyleRef: "analysis.standard"
  },
  questionStyles: { "question.exam": { gapPt: 0, breakInside: "auto" } },
  optionStyles: { "option.exam": { marker: "label", layout: "auto", columnGapPt: 16, rowGapPt: 0, labelGapPt: 4 } },
  answerStyles: { "answer.standard": { label: "答案", text: { color: "#1F5F98" } } },
  analysisStyles: { "analysis.standard": { label: "解析", text: { color: "#3C4653" } } }
};

/** Until November 2026 converted documents stored this list as their own fonts. It meant the standard fonts. Fixed: do not edit. */
const OLD_CONVERSION_FONTS = ["Times New Roman", "Songti SC", "SimSun", "serif"];

/** A stored appearance as the current form stores it: only the items the document changed. */
export function chalkLeeUpgradedAppearance(schemaVersion: string, stored: ChalkLeeStoredAppearance | undefined): ChalkLeeStoredAppearance {
  // `chalklee/0.2` stored every item; those equal to what new documents had then follow the standard appearance.
  const own = schemaVersion === "chalklee/0.2" ? chalkLeeAppearanceChanges(chalkLeeResolvedAppearance(stored), SCHEMA_0_2_APPEARANCE) : stored ?? {};
  // Files from a development version may still carry a sealing line, which is no longer part of the format.
  const { sealingLine: _sealingLine, ...current } = own as ChalkLeeStoredAppearance & { sealingLine?: unknown };
  // Body fonts that only restated the old conversion default follow the standard.
  if (!current.body || !sameChalkLeeValue(current.body.fontFamilies, OLD_CONVERSION_FONTS)) return current;
  const { fontFamilies: _fontFamilies, ...body } = current.body;
  return { ...current, body };
}

/** Answer lines are rows that can carry words; files before 2026-10-24 only counted them and read as that many empty rows. */
export function chalkLeeAnswerLineRows<T>(value: T): T {
  if (Array.isArray(value)) return value.map(chalkLeeAnswerLineRows) as T;
  if (!value || typeof value !== "object") return value;
  const node = value as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
  if (node.type !== "answerLines") return (Array.isArray(node.content) ? { ...node, content: chalkLeeAnswerLineRows(node.content) } : node) as T;
  const { count, ...attrs } = node.attrs ?? {};
  const rows = node.content?.length ? node.content : Array.from({ length: Math.max(1, Math.min(40, Math.round(Number(count)) || 3)) }, () => ({ type: "answerLine" }));
  return { ...node, attrs, content: rows } as T;
}
