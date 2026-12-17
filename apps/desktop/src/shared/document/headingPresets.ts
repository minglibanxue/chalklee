import { chalkLeeDeclarationFaces, chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadings, chalkLeeSpanFontFamily } from "@chalklee/format";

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
  /** Sets the automatic number apart, so choosing it turns numbering on when the document has none. */
  numbered?: boolean;
}

const PRIMARY = "var(--design-primary, #1d4f91)";
const SECONDARY = "var(--design-secondary, #1d4f91)";
const SOFT = "var(--design-soft, #eef4fb)";
const SANS = `font-family: "PingFang SC", "Microsoft YaHei", sans-serif; font-weight: 700;`;
/** A ring in the layout's colour, drawn as a background. */
const RING = `radial-gradient(circle, rgba(255, 255, 255, 0) 3.4pt, ${PRIMARY} 3.6pt, ${PRIMARY} 5pt, rgba(255, 255, 255, 0) 5.2pt)`;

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
  },
  {
    // Workbook headings: the title in a capsule between two rings, sections as a tag on a rule across the column,
    // their parts on a band that fades out. The tags hold just the words (.chalklee-heading-text), in a sans-serif bold.
    id: "capsule", name: "胶囊", needsBackground: true,
    css: [`h1 { position: relative; display: table; ${SANS} font-size: 17pt; line-height: 1.5; letter-spacing: .08em; color: #ffffff; background: ${PRIMARY}; padding: 3pt 24pt; border-radius: 999pt; margin: 2pt auto 14pt; }`,
      `h1::after { content: ""; position: absolute; top: 50%; left: -22pt; right: -22pt; height: 11pt; margin-top: -5.5pt; background: ${RING} left center / 11pt 11pt no-repeat, ${RING} right center / 11pt 11pt no-repeat; }`,
      // The section's fill is its tag's: a colour the teacher gives the heading goes there, not along the whole rule.
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${PRIMARY}; background-clip: text !important; padding: 2pt 0 5pt; border-bottom: 1.75pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 12pt; border-radius: 3pt; outline: .75pt dashed rgba(255, 255, 255, .85); outline-offset: -3pt; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; background: linear-gradient(90deg, ${SOFT} 0, ${SOFT} 35%, rgba(255, 255, 255, 0)); padding: 1.5pt 10pt 1.5pt 8pt; border-left: 3.5pt solid ${PRIMARY}; margin: 12pt 0 6pt; }`].join("\n")
  },
  {
    // An exam paper's headings: black, in the sans-serif bold, told apart by size alone, close to what follows them.
    id: "exam", name: "黑体",
    css: [`h1 { ${SANS} font-size: 18pt; line-height: 1.4; letter-spacing: .04em; text-align: center; color: inherit; margin: 0 0 10pt; }`,
      `h2 { ${SANS} font-size: 12.5pt; line-height: 1.5; color: inherit; margin: 14pt 0 5pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: inherit; margin: 9pt 0 4pt; }`,
      `h4 { font-family: "Kaiti SC", "KaiTi", "STKaiti", serif; font-size: 11pt; font-weight: 700; line-height: 1.5; color: inherit; margin: 7pt 0 3pt; }`].join("\n")
  },
  {
    // A lesson's headings: the title over a two-coloured rule, sections as a slanted block at the head of a line that
    // ends in the other colour, their parts marked by two strokes. An automatic number is a slanted tag of its own.
    id: "slash", name: "斜标", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.4; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 14pt; }`,
      `h1::after { content: ""; display: block; width: 132pt; height: 4pt; margin: 7pt auto 0; background: linear-gradient(90deg, ${PRIMARY} 0 68%, rgba(255, 255, 255, 0) 68% 71%, ${SECONDARY} 71%); clip-path: polygon(4pt 0, 100% 0, calc(100% - 4pt) 100%, 0 100%); }`,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; border-bottom: 1.25pt solid ${PRIMARY}; background-clip: text !important; position: relative; margin: 18pt 0 9pt; }`,
      `h2::after { content: ""; position: absolute; right: 0; bottom: 0; width: 34pt; height: 3pt; background: ${SECONDARY}; }`,
      `h2 > .chalklee-heading-text { display: inline-block; vertical-align: bottom; max-width: 100%; box-sizing: border-box; padding: 2.5pt 20pt 2.5pt 10pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 10pt) 100%, 0 100%); }`,
      `h2::before { display: inline-block; vertical-align: bottom; margin-right: -6pt !important; padding: 2.5pt 13pt 2.5pt 9pt; color: #ffffff; background: ${SECONDARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 10pt) 100%, 0 100%); }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; padding-left: 15pt; background: linear-gradient(112deg, rgba(255, 255, 255, 0) 0 2.2pt, ${SECONDARY} 2.4pt 5pt, rgba(255, 255, 255, 0) 5.2pt 7pt, ${SECONDARY} 7.2pt 9.8pt, rgba(255, 255, 255, 0) 10pt) left center / 14pt 9pt no-repeat; margin: 12pt 0 5pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${SECONDARY}; margin: 8pt 0 3pt; }`].join("\n")
  },
  // Looks for chapters and sections that set the number apart, like the coloured title blocks of printed workbooks.
  // The number is the automatic one in ::before; its content and spacing stay the numbering's.
  {
    id: "slant", name: "斜块", needsBackground: true, numbered: true,
    css: [title(PRIMARY),
      `h2 { font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; background: linear-gradient(90deg, ${SOFT} 0, ${SOFT} 60%, rgba(255, 255, 255, 0)); padding: 2.5pt 10pt 2.5pt 8pt; margin: 16pt 0 8pt; }`,
      `h2::before { display: inline-block; margin: -2.5pt 0 -2.5pt -8pt; padding: 2.5pt 10pt 2.5pt 8pt; color: #ffffff; background: ${PRIMARY}; font-style: italic; clip-path: polygon(0 0, 100% 0, calc(100% - 5pt) 100%, 0 100%); }`,
      part(PRIMARY)].join("\n")
  },
  {
    // A table shrinks to a short heading; the clipped end points into the section.
    id: "arrow", name: "箭头", needsBackground: true, numbered: true,
    css: [title(PRIMARY),
      `h2 { display: table; font-size: 11.5pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 18pt 2.5pt 9pt; margin: 16pt 0 8pt; clip-path: polygon(0 0, calc(100% - 9pt) 0, 100% 50%, calc(100% - 9pt) 100%, 0 100%); }`,
      `h2::before { padding-right: 7pt; border-right: .75pt solid rgba(255, 255, 255, .7); }`,
      `h3 { font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; margin: 10pt 0 4pt; }`].join("\n")
  },
  {
    id: "round", name: "圆号", needsBackground: true, numbered: true,
    css: [`h1 { display: table; font-size: 18pt; line-height: 1.45; letter-spacing: .06em; color: ${PRIMARY}; padding: 3pt 22pt; border: 1.5pt solid ${PRIMARY}; border-radius: 20pt; margin: 0 auto 12pt; }`,
      `h2 { font-size: 12.5pt; line-height: 1.5; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: .75pt solid ${SOFT}; margin: 16pt 0 8pt; }`,
      `h2::before { display: inline-block; min-width: 1.5em; padding: 0 .3em; color: #ffffff; background: ${PRIMARY}; border-radius: .75em; text-align: center; font-size: .9em; line-height: 1.5em; }`,
      part(SECONDARY)].join("\n")
  }
];

/** The heading look a document has from the presets; null when its headings are designed otherwise. */
export function chalkLeeCurrentHeadingPreset(css: string | undefined): ChalkLeeHeadingPreset | null {
  if (css?.includes(LEVEL_OPEN)) return null;
  const id = chalkLeeDesignHeadingsId(css);
  if (id) return CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id) ?? null;
  return css?.trim() && /(^|[\s,}])h[1-3]\b/.test(css) ? null : CHALKLEE_HEADING_PRESETS[0];
}

/** The document CSS with a heading preset in place of the headings' look, including looks given to one level. */
export function chalkLeeDesignWithHeadingPreset(css: string | undefined, preset: ChalkLeeHeadingPreset): string {
  return chalkLeeDesignWithHeadings(withoutLevelLooks(css), preset.css ? { id: preset.id, css: preset.css } : null);
}

/**
 * Formatting a teacher gave one whole heading by hand, to become the look of every heading of its level. Only what
 * the toolbar sets on a whole heading: text colour, font, size, bold, italic, underline and alignment.
 */
export interface ChalkLeeHeadingLevelLook {
  color?: string;
  fontFamily?: string;
  fontSizePt?: number;
  fontWeight?: "bold" | "normal";
  italic?: boolean;
  underline?: boolean;
  textAlign?: string;
}

const LEVEL_OPEN = "chalklee-heading-level:";
const LEVEL_CLOSE = "end chalklee-heading-level";
const levelBlock = (level: number) => new RegExp(`/\\* ${LEVEL_OPEN} ${level} \\*/\\n?([\\s\\S]*?)/\\* ${LEVEL_CLOSE} \\*/\\n?`, "g");
const SAFE_VALUE = /^[^{};<>\\]*$/;

function withoutLevelLooks(css: string | undefined): string {
  return (css ?? "").replace(new RegExp(`/\\* ${LEVEL_OPEN} \\d \\*/[\\s\\S]*?/\\* ${LEVEL_CLOSE} \\*/\\n?`, "g"), "");
}

function levelDeclarations(look: ChalkLeeHeadingLevelLook): [string, string][] {
  const declarations: [string, string | undefined][] = [
    ["color", look.color],
    // A face given to a heading by hand applies to its script alone, as it did on that heading.
    ["font-family", look.fontFamily ? chalkLeeSpanFontFamily(look.fontFamily) : undefined],
    ["font-size", look.fontSizePt ? `${look.fontSizePt}pt` : undefined],
    ["font-weight", look.fontWeight === "normal" ? "400" : look.fontWeight === "bold" ? "700" : undefined],
    ["font-style", look.italic ? "italic" : undefined],
    ["text-decoration", look.underline ? "underline" : undefined],
    ["text-align", look.textAlign]
  ];
  return declarations.filter((entry): entry is [string, string] => Boolean(entry[1]) && SAFE_VALUE.test(entry[1]!) && !entry[1]!.includes("/*"));
}

/** What the look given to every heading of one level sets, by CSS property, as the document CSS keeps it; Word takes it too. */
export function chalkLeeHeadingLevelDeclarations(css: string | undefined, level: number): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const match of (css ?? "").matchAll(levelBlock(level))) {
    const body = /\{([\s\S]*)\}/.exec(match[1])?.[1] ?? "";
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon > 0) declarations.set(part.slice(0, colon).trim(), part.slice(colon + 1).trim());
    }
  }
  return declarations;
}

/** A face set for one script keeps the face the level had for the other, as that heading showed it. */
function withOtherScript(value: string, previous: string): string {
  const next = chalkLeeDeclarationFaces("font-family", value), before = chalkLeeDeclarationFaces("font-family", previous);
  if (next.latin && !next.chinese && before.chinese) return chalkLeeSpanFontFamily(`${next.latin}, ${before.chinese}`);
  if (next.chinese && !next.latin && before.latin) return chalkLeeSpanFontFamily(`${before.latin}, ${next.chinese}`);
  return value;
}

/**
 * The document CSS with the look given to every heading of one level, as a marked block after the rest so it wins
 * over the heading look. A level styled this way before keeps what the new look does not change.
 */
export function chalkLeeDesignWithHeadingLevelLook(css: string | undefined, level: number, look: ChalkLeeHeadingLevelLook): string {
  const current = css ?? "";
  const previous = chalkLeeHeadingLevelDeclarations(current, level);
  for (const [property, value] of levelDeclarations(look)) previous.set(property, property === "font-family" && previous.has(property) ? withOtherScript(value, previous.get(property)!) : value);
  const rest = current.replace(levelBlock(level), "").trimEnd();
  if (!previous.size) return rest ? `${rest}\n` : "";
  const rule = `h${level} { ${[...previous].map(([property, value]) => `${property}: ${value}`).join("; ")}; }`;
  return `${rest ? `${rest}\n` : ""}/* ${LEVEL_OPEN} ${level} */\n${rule}\n/* ${LEVEL_CLOSE} */\n`;
}
