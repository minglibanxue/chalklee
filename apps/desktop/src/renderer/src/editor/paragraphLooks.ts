import { sameChalkLeeValue, type ChalkLeeParagraphLook, type ChalkLeeStyleTable } from "@chalklee/format";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import { chalkLeeLookPalette } from "../../../shared/document/palettes";
import { chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies } from "./latinFont";
import type { ChalkLeeEditorLayout } from "./layoutAppearance";
import { chalkLeeStyleResetTransaction, chalkLeeStyleTransaction, type ChalkLeeStylePatch } from "./paragraphStyleEdits";

/** A whole look for a special paragraph (副标题, 说明, 引文), drawn in the template's colours. */
export interface ChalkLeeParagraphPreset {
  id: string;
  name: string;
  look: ChalkLeeParagraphLook;
}

const pad = (block: number, inline: number) => ({ top: block, right: inline, bottom: block, left: inline });

/**
 * The looks a special paragraph can take. A line down the side is for words that start at it, which a centred 副标题
 * does not; 引文 is in 楷体 as it is.
 */
export function chalkLeeParagraphPresets(key: string, css: string | undefined, bodyFonts: readonly string[]): ChalkLeeParagraphPreset[] {
  const { primary } = chalkLeeLookPalette(css), { strong, line, faint } = primary;
  const rule = (widthPt: number, style: "solid" | "dashed" = "solid", color = line) => ({ style, widthPt, color });
  const looks: ChalkLeeParagraphPreset[] = [
    { id: "standard", name: "标准", look: {} },
    { id: "colour", name: "彩色", look: { color: strong } },
    { id: "kaiti", name: "楷体", look: { fontFamilies: chalkLeeDocumentFontFamilies(bodyFonts, { chinese: "kaiti" }) } },
    { id: "soft", name: "浅底", look: { background: faint, borderRadiusPt: 3, paddingPt: pad(4, 10) } },
    { id: "side", name: "左线", look: { border: rule(2.25, "solid", strong), borderSides: ["left"], paddingPt: { top: 0, right: 0, bottom: 0, left: 9 } } },
    { id: "rules", name: "上下线", look: { border: rule(.75), borderSides: ["top", "bottom"], paddingPt: pad(4, 0) } },
    { id: "frame", name: "边框", look: { border: rule(.75), borderRadiusPt: 3, paddingPt: pad(5, 10) } },
    { id: "dashed", name: "虚线框", look: { border: rule(.75, "dashed"), borderRadiusPt: 3, paddingPt: pad(5, 10) } }
  ];
  const left = key === "role.subtitle" ? ["side", "frame", "dashed"] : key === "role.quote" ? ["kaiti"] : [];
  return looks.filter(look => !left.includes(look.id));
}

const ownLook = (styles: ChalkLeeStyleTable | undefined, key: string): ChalkLeeParagraphLook => styles?.paragraphs?.[key]?.look ?? {};

/** A look apart from the colours it is drawn in, which go with the template's, and the Latin face beside its Chinese one. */
const drawn = ({ color, background, border, fontFamilies, ...rest }: ChalkLeeParagraphLook) => ({
  ...rest, coloured: Boolean(color), filled: Boolean(background), ...border ? { line: [border.style, border.widthPt] } : {}, ...fontFamilies ? { chinese: chalkLeeDocumentChineseFont(fontFamilies) } : {}
});

/** The look a special paragraph is in; null once it was changed by hand. */
export const chalkLeeCurrentParagraphPreset = (styles: ChalkLeeStyleTable | undefined, key: string, presets: readonly ChalkLeeParagraphPreset[]) =>
  presets.find(preset => sameChalkLeeValue(drawn(preset.look), drawn(ownLook(styles, key)))) ?? null;

/** The kind in a look and nothing else it was set to, as one undoable step; what it is called stays. */
export function chalkLeeParagraphPresetTransaction(state: EditorState, key: string, look: ChalkLeeParagraphLook): Transaction | null {
  if (!Object.keys(look).length) return chalkLeeStyleResetTransaction(state, key);
  const before = ownLook((state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null)?.styles, key);
  return chalkLeeStyleTransaction(state, key, { ...Object.fromEntries(Object.keys(before).map(field => [field, null])), ...look } as ChalkLeeStylePatch);
}
