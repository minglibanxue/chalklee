import { chalkLeeDeclarationFaces, chalkLeeDesignHeadingLevelRules, chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadingLevel, chalkLeeDesignWithHeadings, chalkLeeSpanFontFamily } from "@chalklee/format";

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
/** The layout's colour at a quarter, for a shadow that still shows on paper. */
const SHADE = `color-mix(in srgb, ${PRIMARY} 26%, #ffffff)`;
/** The paper behind the words, to break a line running under them. */
const PAPER = "var(--chalklee-page-background, #ffffff)";
/** A ring in the layout's colour, drawn as a background. */
const RING = `radial-gradient(circle, rgba(255, 255, 255, 0) 3.4pt, ${PRIMARY} 3.6pt, ${PRIMARY} 5pt, rgba(255, 255, 255, 0) 5.2pt)`;
/** A larger ring, its line as heavy, for a title of more weight. */
const RING_WIDE = `radial-gradient(circle, rgba(255, 255, 255, 0) 5.4pt, ${PRIMARY} 5.6pt, ${PRIMARY} 7pt, rgba(255, 255, 255, 0) 7.2pt)`;

/** The title of the document, centred and set apart. Numbering, when on, writes into ::before, so looks use borders, backgrounds and ::after. */
const title = (color = "inherit", size = 20) =>
  `h1 { font-size: ${size}pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${color}; margin: 0 0 10pt; }`;
const part = (color = "inherit") => `h3 { font-size: 11pt; line-height: 1.5; color: ${color}; margin: 10pt 0 4pt; }`;
/** The level below, apart from the words round it as the others are. */
const minor = (color = "inherit") => `h4 { font-size: 10.5pt; line-height: 1.5; color: ${color}; margin: 8pt 0 3pt; }`;
const KAI = `font-family: "Kaiti SC", "KaiTi", "STKaiti", serif; font-weight: 700;`;

export const CHALKLEE_HEADING_PRESETS: readonly ChalkLeeHeadingPreset[] = [
  { id: "standard", name: "标准", css: "" },
  {
    id: "centered", name: "居中",
    css: [title("inherit", 20), "h2 { font-size: 12pt; line-height: 1.5; margin: 14pt 0 6pt; }", part(), minor()].join("\n")
  },
  {
    // Small and close to the words, for papers meant to fit on fewer sheets.
    id: "slim", name: "紧凑",
    css: [`h1 { ${SANS} font-size: 15pt; line-height: 1.35; letter-spacing: .04em; text-align: center; color: ${PRIMARY}; margin: 0 0 6pt; }`,
      `h2 { ${SANS} font-size: 11pt; line-height: 1.4; color: ${PRIMARY}; padding-bottom: 1.5pt; border-bottom: 1.25pt solid ${PRIMARY}; margin: 9pt 0 4pt; }`,
      `h3 { ${SANS} font-size: 10pt; line-height: 1.4; color: ${PRIMARY}; margin: 6pt 0 2pt; }`,
      `h4 { font-size: 9.5pt; line-height: 1.4; font-weight: 700; color: inherit; margin: 4pt 0 1pt; }`].join("\n")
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
    // Chinese and history: 楷体 throughout, sections numbered in a small square like a seal.
    id: "kaiti", name: "楷书", numbered: true,
    css: [`h1 { ${KAI} font-size: 24pt; line-height: 1.45; letter-spacing: .16em; text-align: center; color: ${PRIMARY}; margin: 0 0 13pt; }`,
      `h2 { ${KAI} font-size: 15pt; line-height: 1.5; letter-spacing: .06em; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: 2.25pt double ${PRIMARY}; margin: 17pt 0 9pt; }`,
      `h2::before { display: inline-block; min-width: 1.35em; margin-right: .45em !important; color: ${SECONDARY}; border: 1pt solid ${SECONDARY}; border-radius: 1.5pt; box-sizing: border-box; text-align: center; font-size: .9em; line-height: 1.3em; letter-spacing: 0; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.35em; margin-right: .45em; color: ${SECONDARY}; border: 1pt solid ${SECONDARY}; border-radius: 1.5pt; box-sizing: border-box; text-align: center; font-size: .9em; line-height: 1.3em; letter-spacing: 0; }`,
      `h3 { ${KAI} font-size: 13pt; line-height: 1.5; color: ${SECONDARY}; margin: 11pt 0 4pt; }`,
      `h4 { ${KAI} font-size: 11.5pt; line-height: 1.5; color: inherit; margin: 8pt 0 3pt; }`].join("\n")
  },
  {
    id: "underline", name: "下划线",
    css: [title(PRIMARY), `h2 { font-size: 12.5pt; line-height: 1.45; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: 1pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "accent", name: "短线",
    css: [title(PRIMARY, 21), `h2 { font-size: 12.5pt; line-height: 1.5; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 18pt 0 9pt; }`,
      `h2::after { content: ""; display: block; width: 2.4em; height: 1.75pt; margin: 3pt auto 0; background: ${SECONDARY}; border-radius: 1pt; }`, part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "double", name: "双线",
    css: [title(), "h2 { font-size: 11.5pt; line-height: 1.5; padding: 3pt 0 2.5pt; border-top: 1.25pt solid #111111; border-bottom: .5pt solid #111111; margin: 16pt 0 8pt; }", part(), minor()].join("\n")
  },
  {
    // A heavy line under the words on a fine one across the column: all lines, so it prints clearly on any printer.
    id: "weights", name: "粗细线",
    css: [`h1 { font-size: 21pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; border-bottom: .75pt solid ${PRIMARY}; margin: 0 0 13pt; }`,
      `h1 > .chalklee-heading-text { display: inline-block; padding: 0 12pt 5pt; border-bottom: 2.75pt solid ${PRIMARY}; }`,
      `h2 { font-size: 13pt; line-height: 1.5; color: ${PRIMARY}; border-bottom: .75pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; padding: 0 6pt 2pt 0; border-bottom: 2.5pt solid ${PRIMARY}; }`,
      `h2::before { display: inline-block; margin-right: 0 !important; padding: 0 .4em 2pt 0; border-bottom: 2.5pt solid ${PRIMARY}; }`,
      part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "bar", name: "竖条",
    css: [`h1 { display: table; font-size: 20pt; line-height: 1.3; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; padding: 0 16pt; border-left: 4.5pt solid ${PRIMARY}; border-right: 4.5pt solid ${PRIMARY}; margin: 2pt auto 13pt; }`,
      `h2 { font-size: 12.5pt; line-height: 1.4; color: ${PRIMARY}; padding: 1pt 0 1pt 8pt; border-left: 4.5pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    // Sections in the middle of the column with a line running out on both sides, the paper's own colour behind the words.
    id: "flank", name: "侧线", needsBackground: true,
    css: [`h1 { font-size: 21pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 13pt; }`,
      `h1::after { content: ""; display: block; width: 150pt; height: 3pt; margin: 6pt auto 0; border-top: 1.5pt solid ${PRIMARY}; border-bottom: .5pt solid ${PRIMARY}; box-sizing: border-box; }`,
      `h2 { font-size: 13pt; line-height: 1.5; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; background: linear-gradient(90deg, rgba(255, 255, 255, 0), ${PRIMARY} 30%, ${PRIMARY} 70%, rgba(255, 255, 255, 0)) center / 100% .75pt no-repeat; margin: 18pt 0 9pt; }`,
      `h2 > .chalklee-heading-text { background: ${PAPER}; padding: 0 14pt; }`,
      `h2::before { margin-right: -14pt !important; padding: 0 14pt; background: ${PAPER}; }`,
      part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    // Everything from the left in the sans-serif bold, a block of colour before each section.
    id: "left", name: "左齐", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 23pt; line-height: 1.35; letter-spacing: .02em; text-align: left; color: inherit; margin: 0 0 10pt; }`,
      `h1 > .chalklee-heading-text { display: inline-block; padding-top: 10pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) left top / 42pt 4pt no-repeat; }`,
      `h2 { ${SANS} font-size: 13.5pt; line-height: 1.5; color: ${PRIMARY}; padding-left: 15pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) left center / 8pt 8pt no-repeat; margin: 18pt 0 7pt; }`,
      `h3 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: inherit; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${SECONDARY}; margin: 8pt 0 3pt; }`].join("\n")
  },
  {
    id: "soft", name: "浅底", needsBackground: true,
    css: [`h1 { display: table; font-size: 20pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; background: ${SOFT}; padding: 4pt 26pt; border-radius: 5pt; margin: 0 auto 13pt; }`,
      `h2 { font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; background: ${SOFT}; padding: 3pt 10pt; border-left: 3pt solid ${PRIMARY}; border-radius: 0 3pt 3pt 0; margin: 16pt 0 8pt; }`, part(PRIMARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "band", name: "色带", needsBackground: true,
    css: [`h1 { font-size: 20pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; padding: 6pt 0 5pt; border-top: 2.5pt solid ${PRIMARY}; border-bottom: .75pt solid ${PRIMARY}; margin: 0 0 12pt; }`,
      `h2 { font-size: 12pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 3pt 10pt; border-radius: 2pt; margin: 16pt 0 8pt; }`,
      `h3 { font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; padding-bottom: 1.5pt; border-bottom: .75pt dashed ${PRIMARY}; margin: 10pt 0 5pt; }`, minor(PRIMARY)].join("\n")
  },
  {
    // A table shrinks to a short heading and still wraps a long one at the column's width.
    id: "tag", name: "标签", needsBackground: true,
    css: [`h1 { position: relative; display: table; max-width: 78%; font-size: 20pt; line-height: 1.45; letter-spacing: .06em; text-align: center; color: ${PRIMARY}; padding: 0 14pt; margin: 0 auto 11pt; }`,
      `h1::after { content: ""; position: absolute; top: 50%; left: -38pt; right: -38pt; height: 3pt; margin-top: -1.5pt; background: linear-gradient(90deg, rgba(255, 255, 255, 0), ${PRIMARY}) left center / 38pt 1.5pt no-repeat, linear-gradient(270deg, rgba(255, 255, 255, 0), ${PRIMARY}) right center / 38pt 1.5pt no-repeat; }`,
      `h2 { display: table; font-size: 11.5pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 12pt 2.5pt 10pt; border-radius: 3pt 12pt 12pt 3pt; margin: 16pt 0 8pt; }`, part(PRIMARY), minor(PRIMARY)].join("\n")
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
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; background: linear-gradient(90deg, ${SOFT} 0, ${SOFT} 35%, rgba(255, 255, 255, 0)); padding: 1.5pt 10pt 1.5pt 8pt; border-left: 3.5pt solid ${PRIMARY}; margin: 12pt 0 6pt; }`, minor(PRIMARY)].join("\n")
  },
  {
    // A workbook's headings. The lesson's title on a capsule between two rings, its number (第1讲, 专题1) in a white
    // capsule at the start and a white dot at the end; a section as a tab, its number in a block of its own pointing
    // at words on a bar that fades out; the parts (例题精讲) as a dashed tag on a heavy rounded rule across the column.
    id: "buckle", name: "环扣", needsBackground: true, numbered: true,
    css: [`h1 { position: relative; display: table; ${SANS} font-size: 16pt; line-height: 1.55; letter-spacing: .04em; color: #ffffff; background: radial-gradient(circle at calc(100% - 15pt) 50%, #ffffff 0 7pt, rgba(255, 255, 255, 0) 7.4pt), ${PRIMARY}; padding: 3pt 34pt 3pt 22pt; border-radius: 999pt; margin: 4pt auto 16pt; }`,
      `h1::after { content: ""; position: absolute; top: 50%; left: -28pt; right: -28pt; height: 15pt; margin-top: -7.5pt; background: ${RING_WIDE} left center / 15pt 15pt no-repeat, ${RING_WIDE} right center / 15pt 15pt no-repeat; pointer-events: none; }`,
      `h1::before { display: inline-block; margin: 0 12pt 0 -17pt !important; padding: 0 13pt; border-radius: 999pt; color: ${PRIMARY}; background: #ffffff; }`,
      `h1 .chalklee-heading-number { display: inline-block; margin: 0 12pt 0 -17pt; padding: 0 13pt; border-radius: 999pt; color: ${PRIMARY}; background: #ffffff; }`,
      `h2 { display: table; ${SANS} font-size: 12pt; line-height: 1.65; color: #ffffff; padding: 0 46pt 0 10pt; border-radius: 3pt 0 0 3pt; background: linear-gradient(90deg, ${PRIMARY} 0, ${PRIMARY} calc(100% - 56pt), rgba(255, 255, 255, 0)); margin: 16pt 0 8pt; }`,
      `h2::before { position: relative; display: inline-block; margin: 0 15pt 0 -10pt !important; padding: 0 8pt 0 10pt; border-radius: 3pt 0 0 3pt; background: ${PRIMARY}; }`,
      `h2 .chalklee-heading-number { position: relative; display: inline-block; margin: 0 15pt 0 -10pt; padding: 0 8pt 0 10pt; border-radius: 3pt 0 0 3pt; background: ${PRIMARY}; }`,
      // The arrow from the number to the words: white, cut into the start of the bar.
      `h2 .chalklee-heading-number::after { content: ""; position: absolute; top: 0; bottom: 0; right: -11pt; width: 9pt; background: #ffffff; clip-path: polygon(0 0, 38% 0, 100% 50%, 38% 100%, 0 100%); }`,
      `h3 { position: relative; ${SANS} font-size: 11pt; font-weight: 500; line-height: 1.6; color: ${PRIMARY}; padding-bottom: 6pt; margin: 12pt 0 8pt; }`,
      `h3::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 3pt; border-radius: 1.5pt; background: ${PRIMARY}; }`,
      `h3 > .chalklee-heading-text { display: inline-block; color: #ffffff; background: ${PRIMARY}; padding: 0 14pt; border-radius: 4pt; outline: .75pt dashed rgba(255, 255, 255, .9); outline-offset: -2.5pt; }`,
      minor(PRIMARY)].join("\n")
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
      `h2 > .chalklee-heading-text > .chalklee-heading-number { display: inline-block; vertical-align: bottom; margin: -2.5pt 8pt -2.5pt -10pt; padding: 2.5pt 13pt 2.5pt 9pt; color: #ffffff; background: ${SECONDARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 10pt) 100%, 0 100%); }`,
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
      `h2 .chalklee-heading-number { display: inline-block; margin: -2.5pt .4em -2.5pt -8pt; padding: 2.5pt 10pt 2.5pt 8pt; color: #ffffff; background: ${PRIMARY}; font-style: italic; clip-path: polygon(0 0, 100% 0, calc(100% - 5pt) 100%, 0 100%); }`,
      part(PRIMARY), minor(PRIMARY)].join("\n")
  },
  {
    // A table shrinks to a short heading; the clipped end points into the section.
    id: "arrow", name: "箭头", needsBackground: true, numbered: true,
    css: [title(PRIMARY),
      `h2 { display: table; font-size: 11.5pt; line-height: 1.5; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 18pt 2.5pt 9pt; margin: 16pt 0 8pt; clip-path: polygon(0 0, calc(100% - 9pt) 0, 100% 50%, calc(100% - 9pt) 100%, 0 100%); }`,
      `h2::before { padding-right: 7pt; border-right: .75pt solid rgba(255, 255, 255, .7); }`,
      `h2 .chalklee-heading-number { margin-right: .5em; padding-right: 7pt; border-right: .75pt solid rgba(255, 255, 255, .7); }`,
      `h3 { font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; margin: 10pt 0 4pt; }`, minor(PRIMARY)].join("\n")
  },
  {
    id: "round", name: "圆号", needsBackground: true, numbered: true,
    css: [`h1 { display: table; font-size: 18pt; line-height: 1.45; letter-spacing: .06em; color: ${PRIMARY}; padding: 3pt 22pt; border: 1.5pt solid ${PRIMARY}; border-radius: 20pt; margin: 0 auto 12pt; }`,
      `h2 { font-size: 12.5pt; line-height: 1.5; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: .75pt solid ${SOFT}; margin: 16pt 0 8pt; }`,
      `h2::before { display: inline-block; min-width: 1.5em; padding: 0 .3em; color: #ffffff; background: ${PRIMARY}; border-radius: .75em; text-align: center; font-size: .9em; line-height: 1.5em; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.5em; margin-right: .4em; padding: 0 .3em; color: #ffffff; background: ${PRIMARY}; border-radius: .75em; text-align: center; font-size: .9em; line-height: 1.5em; }`,
      part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    // A lecture's title in two blocks: its number (第1讲) on a dark block cut on the slant, its words on a light band
    // over a rule; its sections as a tag of the other colour in the middle of the column.
    id: "duo", name: "双块", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 16pt; line-height: 1.6; letter-spacing: .04em; color: ${PRIMARY}; background: ${SOFT}; padding: 0 16pt 0 12pt; border-bottom: 1.5pt solid ${PRIMARY}; margin: 0 auto 14pt; }`,
      `h1::before { display: inline-block; margin: 0 6pt 0 -12pt !important; padding: 0 20pt 0 12pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, calc(100% - 12pt) 0, 100% 100%, 0 100%); }`,
      `h1 .chalklee-heading-number { display: inline-block; margin: 0 6pt 0 -12pt; padding: 0 20pt 0 12pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, calc(100% - 12pt) 0, 100% 100%, 0 100%); }`,
      `h2 { display: table; ${SANS} font-size: 12pt; line-height: 1.5; color: #ffffff; background: ${SECONDARY}; padding: 2.5pt 14pt; border-radius: 4pt; outline: .75pt dashed rgba(255, 255, 255, .85); outline-offset: -3pt; margin: 14pt auto 8pt; }`,
      part(PRIMARY), minor(PRIMARY)].join("\n")
  },
  {
    // Outlined and drop-shadowed in the pale colour: lively with little ink.
    id: "outline", name: "描边", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 19pt; line-height: 1.5; letter-spacing: .08em; color: ${PRIMARY}; padding: 4pt 26pt; border: 1.75pt solid ${PRIMARY}; border-radius: 4pt; box-shadow: 3pt 3pt 0 ${SHADE}; margin: 2pt auto 15pt; }`,
      `h2 { display: table; ${SANS} font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; padding: 2pt 12pt; border: 1.25pt solid ${PRIMARY}; border-radius: 3pt; box-shadow: 2pt 2pt 0 ${SHADE}; margin: 16pt 0 9pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; padding-bottom: 1.5pt; border-bottom: 1pt dotted ${PRIMARY}; margin: 11pt 0 5pt; }`,
      minor(PRIMARY)].join("\n")
  },
  {
    // For younger children: rounded tags with the number in a disc, a wavy line under the title.
    id: "playful", name: "童趣", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 22pt; line-height: 1.6; letter-spacing: .1em; text-align: center; color: ${PRIMARY}; margin: 0 0 14pt; }`,
      `h1 > .chalklee-heading-text { text-decoration: underline wavy 1.5pt ${SECONDARY}; text-underline-offset: 6pt; }`,
      `h2 { display: table; ${SANS} font-size: 13pt; line-height: 1.6; letter-spacing: .04em; color: ${PRIMARY}; background: ${SOFT}; padding: 2pt 18pt 2pt 12pt; border-radius: 999pt; margin: 17pt 0 9pt; }`,
      `h2::before { display: inline-block; min-width: 1.65em; margin: 0 .5em 0 -8pt !important; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; line-height: 1.65em; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.65em; margin: 0 .5em 0 -8pt; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; line-height: 1.65em; }`,
      `h3 { ${SANS} font-size: 12pt; line-height: 1.6; color: ${SECONDARY}; margin: 12pt 0 5pt; }`,
      `h4 { ${SANS} font-size: 11pt; line-height: 1.6; color: ${PRIMARY}; margin: 8pt 0 3pt; }`].join("\n")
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
  return keepingColours(css, rest => chalkLeeDesignWithHeadings(withoutLevelLooks(rest), preset.css ? { id: preset.id, css: preset.css } : null));
}

/**
 * A look for the headings of one level alone, taken from a preset: 标题 1 in 胶囊 and 标题 2 in 双线. Its rules are
 * the preset's for that level.
 */
export interface ChalkLeeHeadingLevelPreset {
  /** The preset it comes from. */
  id: string;
  name: string;
  level: number;
  css: string;
  /** Drawn with a filled background, which only prints when the paper prints backgrounds. */
  needsBackground: boolean;
  /** Sets the automatic number apart, so choosing it turns numbering on when the document has none. */
  numbered: boolean;
  /** Presets that draw the level as near the same as makes no difference, so a document in them is in this look. */
  alike: readonly string[];
}

/**
 * Each level's looks, one for each way the presets draw it, named for how it looks at that level: the title most
 * presets give in the layout's colour is 彩色, not 下划线. Levels the presets leave alone have none.
 */
const LEVEL_LOOKS: Record<number, ReadonlyArray<readonly [id: string, name: string, alike?: readonly string[]]>> = {
  1: [["standard", "标准"], ["centered", "居中"], ["slim", "紧凑"], ["exam", "黑体"], ["kaiti", "楷书"], ["underline", "彩色", ["accent"]], ["weights", "粗细线"], ["bar", "竖条"], ["flank", "双线"],
    ["left", "左齐"], ["soft", "浅底"], ["band", "上下线"], ["tag", "侧线"], ["capsule", "胶囊"], ["buckle", "环扣"], ["slash", "斜标"], ["round", "圆框"], ["duo", "双块"], ["outline", "描边"], ["playful", "波浪"]],
  2: [["standard", "标准", ["centered"]], ["slim", "紧凑"], ["exam", "黑体"], ["kaiti", "楷书"], ["underline", "下划线"], ["accent", "短线"], ["double", "双线"], ["weights", "粗细线"], ["bar", "竖条"],
    ["flank", "侧线"], ["left", "方块"], ["soft", "浅底"], ["band", "色带"], ["tag", "标签"], ["capsule", "胶囊"], ["buckle", "渐变条"], ["slash", "斜标"], ["slant", "斜块"], ["arrow", "箭头"], ["round", "圆号"],
    ["duo", "居中标签"], ["outline", "描边"], ["playful", "圆标签"]],
  3: [["standard", "标准", ["centered", "double"]], ["slim", "紧凑"], ["exam", "黑体"], ["kaiti", "楷书"], ["left", "左齐"],
    ["soft", "彩色", ["underline", "bar", "accent", "round", "duo", "flank", "weights"]], ["band", "虚线"], ["capsule", "浅底"], ["buckle", "标签横线"], ["slash", "斜标"], ["outline", "点线"], ["playful", "圆润"]],
  4: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["kaiti", "楷书"], ["underline", "主色"], ["left", "黑体"], ["playful", "圆润"]],
  5: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["underline", "主色"], ["left", "黑体"]],
  6: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["underline", "主色"], ["left", "黑体"]]
};
/** The two lowest levels, which no preset draws, take 标题 3's looks a little smaller. */
const LOWER_SIZES: Readonly<Record<number, string>> = { 5: "10.5pt", 6: "10pt" };

/** A preset's rules for one level: each is a line of its own, starting with the level's tag. */
function levelRulesOf(preset: ChalkLeeHeadingPreset, level: number): string {
  const lower = LOWER_SIZES[level];
  const rules = preset.css.split("\n").filter(line => new RegExp(`^h${lower ? 4 : level}(?![0-9])`).test(line.trim())).join("\n");
  return lower ? rules.replace(/^h4/gm, `h${level}`).replace(/font-size: [\d.]+pt/g, `font-size: ${lower}`) : rules;
}

/** The looks one level of headings can take by itself; none for a level the presets leave alone. */
export function chalkLeeHeadingLevelPresets(level: number): readonly ChalkLeeHeadingLevelPreset[] {
  return (LEVEL_LOOKS[level] ?? []).map(([id, name, alike = []]) => {
    const css = levelRulesOf(CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id)!, level);
    return { id, name, level, css, alike, needsBackground: /\bbackground\s*:/.test(css), numbered: Boolean(CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id)?.numbered) && css.includes("::before") };
  });
}

/** The look of one level a document is in; null when the level is drawn some other way, by hand or by ChalkLee AI. */
export function chalkLeeCurrentHeadingLevelPreset(css: string | undefined, level: number): ChalkLeeHeadingLevelPreset | null {
  // A look chosen before typed numbers were drawn apart has no rule for them, and is the same look.
  const rules = (text: string) => chalkLeeDesignHeadingLevelRules(text, level).split("\n").filter(line => !line.includes("chalklee-heading-number")).join("\n");
  const drawn = rules((css ?? "").replace(COLOUR_BLOCKS, ""));
  return chalkLeeHeadingLevelPresets(level).find(look => [look.id, ...look.alike].some(id =>
    rules(levelRulesOf(CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id)!, level)) === drawn)) ?? null;
}

/**
 * The document CSS with one level of headings in a look of its own; the other levels keep theirs, and formatting
 * given to the level's headings by hand gives way to it. Every level in one preset's look is that preset again.
 */
export function chalkLeeDesignWithHeadingLevelPreset(css: string | undefined, look: ChalkLeeHeadingLevelPreset): string {
  return keepingColours(css, rest => chalkLeeDesignWithHeadingLevel(rest.replace(levelBlock(look.level), ""), look.level, look.css, CHALKLEE_HEADING_PRESETS));
}

/*
 * A level's headings in a colour of their own (标题 1 in red while the rest keep the layout's): the layout's colour
 * variables set again on the level, so whatever look it takes draws in it. A marked block of its own, kept when the
 * level or the whole set takes another look, and no part of the look itself.
 */
const COLOUR_OPEN = "chalklee-heading-colour:";
const COLOUR_CLOSE = "end chalklee-heading-colour";
const COLOUR_BLOCKS = new RegExp(`/\\* ${COLOUR_OPEN} \\d \\*/[\\s\\S]*?/\\* ${COLOUR_CLOSE} \\*/\\n?`, "g");
const colourBlock = (level: number) => new RegExp(`/\\* ${COLOUR_OPEN} ${level} \\*/\\n?([\\s\\S]*?)/\\* ${COLOUR_CLOSE} \\*/\\n?`);

/** A change to the headings' look that leaves each level's own colour as it was. */
function keepingColours(css: string | undefined, change: (rest: string) => string): string {
  const text = css ?? "";
  const kept = (text.match(COLOUR_BLOCKS) ?? []).map(block => block.endsWith("\n") ? block : `${block}\n`);
  const next = change(text.replace(COLOUR_BLOCKS, ""));
  if (!kept.length) return next;
  const body = next.trimEnd();
  return `${body ? `${body}\n` : ""}${kept.join("")}`;
}

/** The colour a level's headings are given of their own; null where they take the layout's. */
export function chalkLeeHeadingLevelColour(css: string | undefined, level: number): string | null {
  const body = colourBlock(level).exec(css ?? "")?.[1] ?? "";
  return /--design-primary:\s*(#[0-9a-f]{6})\b/i.exec(body)?.[1]?.toLowerCase() ?? null;
}

/** The document CSS with a level's headings in a colour of their own, given as its variables; null takes the layout's again. */
export function chalkLeeDesignWithHeadingLevelColour(css: string | undefined, level: number, variables: string | null): string {
  const rest = (css ?? "").replace(colourBlock(level), "").trimEnd();
  // Declarations of colours alone: nothing that could close the rule or the block.
  if (!variables || !/^[\w\s:;#.,()%-]*$/.test(variables)) return rest ? `${rest}\n` : "";
  return `${rest ? `${rest}\n` : ""}/* ${COLOUR_OPEN} ${level} */\nh${level} { ${variables} }\n/* ${COLOUR_CLOSE} */\n`;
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
