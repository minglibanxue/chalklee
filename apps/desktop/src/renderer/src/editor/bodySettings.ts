import type { EditorState } from "@tiptap/pm/state";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDesign, type ChalkLeeTextAppearance } from "@chalklee/format";
import { chalkLeeRootFontFaces, chalkLeeRootValue, chalkLeeWithoutRootProperty } from "@chalklee/format";

export type ChalkLeeBodyPatch = Partial<Pick<ChalkLeeTextAppearance, "fontFamilies" | "fontSizePt" | "lineHeight" | "paragraphSpaceAfterPt" | "color">>;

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

/** The sizes Chinese word processors name, by name, for one typed in. */
const NAMED_SIZES: Readonly<Record<string, number>> = {
  初号: 42, 小初: 36, 一号: 26, 小一: 24, 二号: 22, 小二: 18, 三号: 16, 小三: 15, 四号: 14, 小四: 12, 五号: 10.5, 小五: 9, 六号: 7.5, 小六: 6.5, 七号: 5.5, 八号: 5
};
const typedNumber = (text: string) => /^(\d+(?:\.\d+)?)(.*)$/.exec(text.normalize("NFKC").replace(/\s+/g, "").replace(/。/g, "."));
const isPoints = (unit: string) => /^(磅|pt|点)$/i.test(unit);

/** A size typed in: 13, 13.5 磅 or 小三; null for anything else, or one past what a document takes. */
export function chalkLeeTypedFontSize(text: string): number | null {
  const named = NAMED_SIZES[text.replace(/\s+/g, "")];
  if (named) return named;
  const [, digits, unit] = typedNumber(text) ?? [];
  if (!digits || unit && !isPoints(unit)) return null;
  const size = Math.round(Number(digits) * 100) / 100;
  return size >= 5 && size <= 72 ? size : null;
}

/**
 * A line height typed in: 1.9 or 1.9 倍, or the distance between lines in points, 20 磅, which is as many times the
 * size of the words: a formula taller than that still has its room. Null for anything else.
 */
export function chalkLeeTypedLineHeight(text: string, fontSizePt: number): number | null {
  const [, digits, unit] = typedNumber(text.replace(/^\s*固定值?/, "")) ?? [];
  if (!digits || unit && unit !== "倍" && !isPoints(unit)) return null;
  // More times than a document takes can only be points.
  const points = unit ? unit !== "倍" : Number(digits) > 4;
  const height = Math.round(Number(digits) / (points ? fontSizePt : 1) * 100) / 100;
  return height >= .8 && height <= 4 ? height : null;
}

const ROOT_PROPERTIES = { fontFamilies: "font-family", fontSizePt: "font-size", lineHeight: "line-height", color: "color" } as const;

/**
 * The body text as the paper shows it. A template may set the line height, or ChalkLee AI the size, in the document
 * CSS: that is what the teacher sees, so that is what 正文 shows. `null` where the CSS says it some other way than
 * these settings can, such as a line height in points.
 */
export function chalkLeeShownBody(body: ChalkLeeTextAppearance, css: string | undefined): { fontSizePt: number | null; lineHeight: number | null; paragraphSpaceAfterPt: number; cssFontFaces: string[] | null; color: string } {
  const size = css ? chalkLeeRootValue(css, "font-size") : null, line = css ? chalkLeeRootValue(css, "line-height") : null;
  const points = size == null ? body.fontSizePt : /^[\d.]+pt$/i.test(size) ? parseFloat(size) : /^[\d.]+px$/i.test(size) ? Math.round(parseFloat(size) * .75 * 100) / 100 : null;
  const lineHeight = line == null ? body.lineHeight : /^[\d.]+$/.test(line) ? Number(line) : null;
  return { fontSizePt: points, lineHeight, paragraphSpaceAfterPt: body.paragraphSpaceAfterPt ?? 0, cssFontFaces: css ? chalkLeeRootFontFaces(css) : null,
    color: (css ? chalkLeeRootValue(css, "color") : null) ?? body.color };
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
    if (patch[key as keyof typeof ROOT_PROPERTIES] == null || chalkLeeRootValue(css, property) == null) continue;
    css = chalkLeeWithoutRootProperty(css, property);
  }
  const { paragraphSpaceAfterPt: space, ...rest } = { ...current, ...patch };
  const body: ChalkLeeTextAppearance = { ...rest, ...(space ? { paragraphSpaceAfterPt: space } : {}) };
  if (!(Array.isArray(body.fontFamilies) && body.fontFamilies.length >= 1 && body.fontFamilies.length <= 8 && body.fontFamilies.every(name => typeof name === "string" && name.trim() && name.length <= 80))
    || !(Number.isFinite(body.fontSizePt) && body.fontSizePt >= 5 && body.fontSizePt <= 72)
    || !(Number.isFinite(body.lineHeight) && body.lineHeight >= .8 && body.lineHeight <= 4)
    || patch.color !== undefined && !/^#[0-9a-f]{6}$/i.test(patch.color)
    || !(space == null || (Number.isFinite(space) && space >= 0 && space <= 72))
    || (JSON.stringify(current) === JSON.stringify(body) && css === (design?.css ?? ""))) return null;
  const transaction = state.tr.setDocAttribute("runtimeBody", body);
  return design && css !== design.css ? transaction.setDocAttribute("runtimeDesign", { ...design, css }) : transaction;
}
