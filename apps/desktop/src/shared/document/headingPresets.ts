import { chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadings } from "@chalklee/format";

/**
 * A heading look shipped with the app: the document title (一级), sections (二级) and their parts (三级) designed
 * together. It is written into the document CSS as a marked block, so it travels with the document's layout and
 * ChalkLee AI sees it. Colours come from the layout's `--design-primary`, `--design-secondary` and `--design-soft`
 * where the document has them, so a heading look fits any layout's palette.
 */
export interface ChalkLeeHeadingPreset {
  id: string;
  name: string;
  /** Empty: headings as the application draws them. */
  css: string;
  /** Drawn with a filled background, which only prints when the paper prints backgrounds. */
  needsBackground?: boolean;
}

const PRIMARY = "var(--design-primary, #1d4f91)";
const SECONDARY = "var(--design-secondary, #1d4f91)";
const SOFT = "var(--design-soft, #eef4fb)";

/** The title of the document, centred and set apart. Numbering, when on, writes into ::before, so looks use borders, backgrounds and ::after. */
const title = (color = "inherit", size = 20) =>
  `h1 { font-size: ${size}pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${color}; margin: 0 0 10pt; }`;
const part = (color = "inherit") => `h3 { font-size: 11pt; line-height: 1.5; color: ${color}; margin: 10pt 0 4pt; }`;

export const CHALKLEE_HEADING_PRESETS: readonly ChalkLeeHeadingPreset[] = [
  { id: "standard", name: "标准", css: "" },
  {
    id: "centered", name: "居中",
    css: [title("inherit", 20), "h2 { font-size: 12pt; line-height: 1.5; margin: 14pt 0 6pt; }", part()].join("\n")
  },
  {
    id: "double", name: "双线",
    css: [title(), "h2 { font-size: 11.5pt; line-height: 1.5; padding: 3pt 0 2.5pt; border-top: 1.25pt solid #111111; border-bottom: .5pt solid #111111; margin: 16pt 0 8pt; }", part()].join("\n")
  },
  {
    id: "underline", name: "下划线",
    css: [title(PRIMARY), `h2 { font-size: 12.5pt; line-height: 1.45; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: 1pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, part(SECONDARY)].join("\n")
  },
  {
    id: "bar", name: "竖条",
    css: [title(PRIMARY), `h2 { font-size: 12.5pt; line-height: 1.4; color: ${PRIMARY}; padding: 1pt 0 1pt 8pt; border-left: 4.5pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, part(SECONDARY)].join("\n")
  },
  {
    id: "band", name: "色带", needsBackground: true,
    css: [title(PRIMARY), `h2 { font-size: 12pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 3pt 10pt; border-radius: 2pt; margin: 16pt 0 8pt; }`,
      `h3 { font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; padding-bottom: 1.5pt; border-bottom: .75pt dashed ${PRIMARY}; margin: 10pt 0 5pt; }`].join("\n")
  },
  {
    id: "soft", name: "浅底", needsBackground: true,
    css: [title(PRIMARY), `h2 { font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; background: ${SOFT}; padding: 3pt 10pt; border-left: 3pt solid ${PRIMARY}; border-radius: 0 3pt 3pt 0; margin: 16pt 0 8pt; }`, part(PRIMARY)].join("\n")
  },
  {
    // A table shrinks to a short heading and still wraps a long one at the column's width.
    id: "tag", name: "标签", needsBackground: true,
    css: [title(PRIMARY), `h2 { display: table; font-size: 11.5pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 12pt 2.5pt 10pt; border-radius: 3pt 12pt 12pt 3pt; margin: 16pt 0 8pt; }`, part(PRIMARY)].join("\n")
  },
  {
    id: "accent", name: "短线",
    css: [title(PRIMARY, 21), `h2 { font-size: 12.5pt; line-height: 1.5; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 18pt 0 9pt; }`,
      `h2::after { content: ""; display: block; width: 2.4em; height: 1.75pt; margin: 3pt auto 0; background: ${SECONDARY}; border-radius: 1pt; }`, part(SECONDARY)].join("\n")
  }
];

/** The heading look a document has from the presets; null when its headings are designed otherwise. */
export function chalkLeeCurrentHeadingPreset(css: string | undefined): ChalkLeeHeadingPreset | null {
  const id = chalkLeeDesignHeadingsId(css);
  if (id) return CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id) ?? null;
  return css?.trim() && /(^|[\s,}])h[1-3]\b/.test(css) ? null : CHALKLEE_HEADING_PRESETS[0];
}

/** The document CSS with a heading preset in place of the headings' look. */
export function chalkLeeDesignWithHeadingPreset(css: string | undefined, preset: ChalkLeeHeadingPreset): string {
  return chalkLeeDesignWithHeadings(css, preset.css ? { id: preset.id, css: preset.css } : null);
}
