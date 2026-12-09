import type { EditorState } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDesign, type ChalkLeeTextAppearance } from "@chalklee/format";

export type ChalkLeeBodyPatch = Partial<Pick<ChalkLeeTextAppearance, "fontFamilies" | "fontSizePt" | "lineHeight" | "paragraphSpaceAfterPt">>;

/** Body sizes, with the names Chinese word processors give them. */
export const CHALKLEE_BODY_FONT_SIZES: ReadonlyArray<{ pt: number; name?: string }> = [
  { pt: 9, name: "小五" }, { pt: 10 }, { pt: 10.5, name: "五号" }, { pt: 11 }, { pt: 12, name: "小四" },
  { pt: 14, name: "四号" }, { pt: 16, name: "三号" }, { pt: 18, name: "小二" }, { pt: 24, name: "小一" }
];
/** The standard line height sits among these, where a teacher looking for it expects it. */
export const CHALKLEE_BODY_LINE_HEIGHTS = [1, 1.15, 1.3, CHALKLEE_STANDARD_APPEARANCE.body.lineHeight, 1.5, 1.75, 2] as const;
export const CHALKLEE_BODY_SPACES_AFTER = [0, 3, 6, 9, 12] as const;

const trim = (value: number) => String(Number(value.toFixed(2)));
export const chalkLeeBodyFontSizeLabel = (pt: number) => CHALKLEE_BODY_FONT_SIZES.find(size => size.pt === pt)?.name ?? `${trim(pt)} 磅`;
export const chalkLeeBodyLineHeightLabel = (value: number) => value === CHALKLEE_STANDARD_APPEARANCE.body.lineHeight ? "标准" : `${value.toFixed(value === Math.round(value) ? 1 : 2).replace(/(\.\d)0$/, "$1")} 倍`;
export const chalkLeeBodySpaceLabel = (pt: number) => pt ? `${trim(pt)} 磅` : "无";

const ROOT_RULE = /:root\s*\{([^}]*)\}/g;
const ROOT_PROPERTIES = { fontFamilies: "font-family", fontSizePt: "font-size", lineHeight: "line-height" } as const;
const declaration = (property: string) => new RegExp(`(^|;)\\s*${property}\\s*:[^;]*`, "gi");

/** What the document CSS's :root sets of a property, which outranks the body text's own: the last one, as written. */
function rootValue(css: string, property: string): string | null {
  let value: string | null = null;
  for (const [, body] of css.matchAll(ROOT_RULE)) for (const match of body.matchAll(declaration(property))) value = match[0].replace(/^;?\s*[\w-]+\s*:/, "").replace(/!important/i, "").trim();
  return value;
}

/**
 * The body text as the paper shows it. A template may set the line height, or ChalkLee AI the size, in the document
 * CSS: that is what the teacher sees, so that is what 正文 shows. `null` where the CSS says it some other way than
 * these settings can, such as a line height in points.
 */
export function chalkLeeShownBody(body: ChalkLeeTextAppearance, css: string | undefined): { fontSizePt: number | null; lineHeight: number | null; paragraphSpaceAfterPt: number; cssFontFamily: string | null } {
  const size = css ? rootValue(css, "font-size") : null, line = css ? rootValue(css, "line-height") : null;
  const points = size == null ? body.fontSizePt : /^[\d.]+pt$/i.test(size) ? parseFloat(size) : /^[\d.]+px$/i.test(size) ? Math.round(parseFloat(size) * .75 * 100) / 100 : null;
  const lineHeight = line == null ? body.lineHeight : /^[\d.]+$/.test(line) ? Number(line) : null;
  return { fontSizePt: points, lineHeight, paragraphSpaceAfterPt: body.paragraphSpaceAfterPt ?? 0, cssFontFamily: css ? rootValue(css, "font-family") : null };
}

/**
 * Body text edits are a document step, so they share undo, autosave and the template's changes with the rest. What the
 * document CSS's :root says of the same thing goes in the same step, or the paper would not change.
 */
export function chalkLeeBodySettingsTransaction(state: EditorState, patch: ChalkLeeBodyPatch) {
  const current = state.doc.attrs.runtimeBody as ChalkLeeTextAppearance | null;
  if (!current) return null;
  const design = state.doc.attrs.runtimeDesign as ChalkLeeDesign | null;
  let css = design?.css ?? "";
  for (const [key, property] of Object.entries(ROOT_PROPERTIES)) {
    if (patch[key as keyof typeof ROOT_PROPERTIES] == null || rootValue(css, property) == null) continue;
    css = css.replace(ROOT_RULE, (_rule, body: string) => `:root {${body.replace(declaration(property), "$1").replace(/^\s*;/, "").replace(/;\s*;/g, ";")}}`);
  }
  const { paragraphSpaceAfterPt: space, ...rest } = { ...current, ...patch };
  const body: ChalkLeeTextAppearance = { ...rest, ...(space ? { paragraphSpaceAfterPt: space } : {}) };
  if (!(Array.isArray(body.fontFamilies) && body.fontFamilies.length >= 1 && body.fontFamilies.length <= 8 && body.fontFamilies.every(name => typeof name === "string" && name.trim() && name.length <= 80))
    || !(Number.isFinite(body.fontSizePt) && body.fontSizePt >= 5 && body.fontSizePt <= 72)
    || !(Number.isFinite(body.lineHeight) && body.lineHeight >= .8 && body.lineHeight <= 4)
    || !(space == null || (Number.isFinite(space) && space >= 0 && space <= 72))
    || (JSON.stringify(current) === JSON.stringify(body) && css === (design?.css ?? ""))) return null;
  const transaction = state.tr.setDocAttribute("runtimeBody", body);
  return design && css !== design.css ? transaction.setDocAttribute("runtimeDesign", { ...design, css }) : transaction;
}
