import { chalkLeeDeclarationFaces, chalkLeeDesignHeadingLevelRules, chalkLeeDesignHeadingsId, chalkLeeDesignWithHeadingLevel, chalkLeeDesignWithHeadings, chalkLeeSpanFontFamily, type ChalkLeeDesignedLook } from "@chalklee/format";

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

const PRIMARY = "var(--design-primary, #1b6ec2)";
const SECONDARY = "var(--design-secondary, #157c7c)";
const SOFT = "var(--design-soft, #ecf4fc)";
const SANS = `font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-weight: 700;`;
/** A delicate tint of the layout's colour, for refined hairlines and subtle offset shadows. */
const LINE = `color-mix(in srgb, ${PRIMARY} 32%, #ffffff)`;
/** A highlighter's stroke under the words, in the second colour or in the first. */
const MARKER = `color-mix(in srgb, ${SECONDARY} 28%, #ffffff)`;
const MARKER_FIRST = `color-mix(in srgb, ${PRIMARY} 20%, #ffffff)`;
const highlighted = (color: string) => `background: linear-gradient(rgba(255, 255, 255, 0) 58%, ${color} 58%, ${color} 92%, rgba(255, 255, 255, 0) 92%); box-decoration-break: clone; -webkit-box-decoration-break: clone;`;
/** The paper behind the words, to break a line running under them. */
const PAPER = "var(--chalklee-page-background, #ffffff)";
/** A subtitle under a title set from the left edge starts there too. */
const LEFT_SUBTITLE = `[data-role="subtitle"], [data-role="byline"] { text-align: left; }`;
/** A ring in the layout's colour, `size` pt across, as declarations of an empty part of its own. */
const ring = (size: number, thick: number, color = PRIMARY) =>
  `content: ""; position: absolute; box-sizing: border-box; width: ${size}pt; height: ${size}pt; border: ${thick}pt solid ${color}; border-radius: 50%;`;
/** A hairline from the words to the edge of the column, cut off there by the heading. */
const sideLine = (side: "left" | "right") =>
  `content: ""; position: absolute; top: 50%; ${side === "left" ? "right" : "left"}: 100%; width: 1200pt; margin-${side === "left" ? "right" : "left"}: 12pt; border-top: .75pt solid ${LINE};`;

/**
 * Two strokes on the slant, each `thick` wide, as declarations of an empty part of its own. They are cut out of a flat
 * ground: a slanted gradient is drawn in dots on a PDF, and its edges show it. The colours meet between the strokes.
 */
export const chalkLeeSlantedStrokes = (first: string, second: string, height: number, thick: number, gap: number) => {
  const slant = Math.round(height * 45) / 100, next = thick + gap, pt = (x: number) => `${Math.round(x * 100) / 100}pt`;
  const stroke = (at: number) => `${pt(at + slant)} 0, ${pt(at + slant + thick)} 0, ${pt(at + thick)} 100%, ${pt(at)} 100%, ${pt(at + slant)} 0`;
  return `content: ""; position: absolute; width: ${pt(next + thick + slant)}; height: ${pt(height)}; background: ${first === second ? first : `linear-gradient(114.2deg, ${first} 50%, ${second} 50%)`}; clip-path: polygon(${stroke(0)}, ${stroke(next)});`;
};

/** The title of the document, centred and set apart. Numbering, when on, writes into ::before, so looks use borders, backgrounds and ::after. */
const title = (color = "inherit", size = 20) =>
  `h1 { font-size: ${size}pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${color}; margin: 0 0 11pt; }`;
const part = (color = "inherit") => `h3 { font-size: 11pt; line-height: 1.5; color: ${color}; margin: 11pt 0 4pt; }`;
/** The same in 黑体, for looks whose titles are. */
const sub = (color: string) => `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${color}; margin: 11pt 0 4pt; }`;
/** The level below, apart from the words round it as the others are. */
const minor = (color = "inherit") => `h4 { font-size: 10.5pt; line-height: 1.5; color: ${color}; margin: 8pt 0 3pt; }`;
/** The same in 黑体. */
const small = (color = "inherit") => `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${color}; margin: 8pt 0 3pt; }`;
const KAI = `font-family: "LXGW WenKai Lite", "Kaiti SC", "KaiTi", "STKaiti", serif; font-weight: 700;`;

export const CHALKLEE_HEADING_PRESETS: readonly ChalkLeeHeadingPreset[] = [
  { id: "standard", name: "标准", css: "" },
  {
    id: "centered", name: "居中",
    css: [`h1 { font-size: 20pt; line-height: 1.45; letter-spacing: .12em; text-align: center; color: inherit; margin: 0 0 12pt; }`,
      `h2 { font-size: 12pt; line-height: 1.5; letter-spacing: .04em; margin: 15pt 0 6pt; }`, part(), minor()].join("\n")
  },
  {
    // Small and close to the words, for papers meant to fit on fewer sheets.
    id: "slim", name: "紧凑",
    css: [`h1 { ${SANS} font-size: 15pt; line-height: 1.35; letter-spacing: .05em; text-align: center; color: ${PRIMARY}; margin: 0 0 6pt; }`,
      `h2 { ${SANS} font-size: 11pt; line-height: 1.4; color: ${PRIMARY}; padding-bottom: 2pt; border-bottom: 1pt solid ${PRIMARY}; margin: 10pt 0 4pt; }`,
      `h3 { ${SANS} font-size: 10pt; line-height: 1.4; color: ${PRIMARY}; margin: 6pt 0 2pt; }`,
      `h4 { font-size: 9.5pt; line-height: 1.4; font-weight: 700; color: inherit; margin: 4pt 0 1pt; }`].join("\n")
  },
  {
    // An exam paper's headings: crisp ink in sans-serif bold, clear hierarchy by size and rhythm alone.
    id: "exam", name: "黑体",
    css: [`h1 { ${SANS} font-size: 18.5pt; line-height: 1.4; letter-spacing: .06em; text-align: center; color: inherit; margin: 0 0 10pt; }`,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.5; letter-spacing: .02em; color: inherit; margin: 14pt 0 5pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: inherit; margin: 9pt 0 4pt; }`,
      `h4 { font-family: "LXGW WenKai Lite", "Kaiti SC", "KaiTi", "STKaiti", serif; font-size: 11pt; font-weight: 700; line-height: 1.5; color: inherit; margin: 7pt 0 3pt; }`].join("\n")
  },
  {
    // Literary and humanities: LXGW WenKai throughout, sections numbered in a refined seal square.
    id: "kaiti", name: "楷书", numbered: true,
    css: [`h1 { ${KAI} font-size: 23pt; line-height: 1.45; letter-spacing: .18em; text-align: center; color: ${PRIMARY}; margin: 0 0 13pt; }`,
      `h2 { ${KAI} font-size: 14.5pt; line-height: 1.5; letter-spacing: .08em; color: ${PRIMARY}; padding-bottom: 3.5pt; border-bottom: 1.75pt double ${LINE}; margin: 18pt 0 9pt; }`,
      `h2::before { display: inline-block; min-width: 1.35em; margin-right: .5em !important; color: ${PRIMARY}; border: .85pt solid ${PRIMARY}; border-radius: 1.5pt; box-sizing: border-box; text-align: center; font-size: .85em; line-height: 1.3em; letter-spacing: 0; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.35em; margin-right: .5em; color: ${PRIMARY}; border: .85pt solid ${PRIMARY}; border-radius: 1.5pt; box-sizing: border-box; text-align: center; font-size: .85em; line-height: 1.3em; letter-spacing: 0; }`,
      `h3 { ${KAI} font-size: 12.5pt; line-height: 1.5; letter-spacing: .04em; color: ${SECONDARY}; margin: 11pt 0 4pt; }`,
      `h4 { ${KAI} font-size: 11.5pt; line-height: 1.5; color: inherit; margin: 8pt 0 3pt; }`].join("\n")
  },
  {
    // Clean editorial underline: crisp two-weight section rule without heavy ink.
    id: "underline", name: "下划线",
    css: [`h1 { ${SANS} font-size: 19.5pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; padding-bottom: 6pt; border-bottom: .75pt solid ${LINE}; margin: 0 0 12pt; }`,
      `h2 { ${SANS} font-size: 12.5pt; line-height: 1.5; color: ${PRIMARY}; border-bottom: .75pt solid ${LINE}; margin: 16pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; padding-bottom: 3pt; border-bottom: 2pt solid ${PRIMARY}; }`,
      `h2::before { display: inline-block; margin-right: 0 !important; padding: 0 .35em 3pt 0; border-bottom: 2pt solid ${PRIMARY}; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${SECONDARY}; margin: 11pt 0 4pt; }`, small(PRIMARY)].join("\n")
  },
  {
    id: "accent", name: "短线",
    css: [title(PRIMARY, 21), `h2 { font-size: 12.5pt; line-height: 1.5; letter-spacing: .1em; text-align: center; color: ${PRIMARY}; margin: 18pt 0 9pt; }`,
      `h2::after { content: ""; display: block; width: 2.2em; height: 1.75pt; margin: 4pt auto 0; background: ${SECONDARY}; border-radius: 1pt; }`, part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "double", name: "双线",
    css: [`h1 { ${SANS} font-size: 19pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 11pt; }`,
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.5; letter-spacing: .04em; color: ${PRIMARY}; padding: 3.5pt 0 3pt; border-top: 1.25pt solid ${PRIMARY}; border-bottom: .5pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, sub("inherit"), small()].join("\n")
  },
  {
    // A heavy line under the words on a fine one across the column: all lines, so it prints clearly on any printer.
    id: "weights", name: "粗细线",
    css: [`h1 { font-size: 20.5pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; border-bottom: .6pt solid ${LINE}; margin: 0 0 13pt; }`,
      `h1 > .chalklee-heading-text { display: inline-block; padding: 0 14pt 5pt; border-bottom: 2.25pt solid ${PRIMARY}; }`,
      `h2 { font-size: 12.5pt; line-height: 1.5; color: ${PRIMARY}; border-bottom: .6pt solid ${LINE}; margin: 16pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; padding: 0 8pt 2.5pt 0; border-bottom: 2pt solid ${PRIMARY}; }`,
      `h2::before { display: inline-block; margin-right: 0 !important; padding: 0 .4em 2.5pt 0; border-bottom: 2pt solid ${PRIMARY}; }`,
      part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    id: "bar", name: "竖条",
    css: [`h1 { display: table; font-size: 20pt; line-height: 1.35; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; padding: 0 16pt; border-left: 3pt solid ${PRIMARY}; border-right: 3pt solid ${PRIMARY}; margin: 2pt auto 13pt; }`,
      `h2 { font-size: 12.5pt; line-height: 1.45; color: ${PRIMARY}; padding: 1pt 0 1pt 9pt; border-left: 3pt solid ${PRIMARY}; margin: 16pt 0 8pt; }`, part(SECONDARY), minor(PRIMARY)].join("\n")
  },
  {
    // The words with a hairline beside them: on both sides of the title, and from a section's to the edge of the column.
    id: "flank", name: "侧线",
    css: [`h1 { overflow: hidden; ${SANS} font-size: 20pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 12pt; }`,
      `h1 > .chalklee-heading-text { position: relative; display: inline-block; max-width: 80%; }`,
      `h1 > .chalklee-heading-text::before { ${sideLine("left")} }`,
      `h1 > .chalklee-heading-text::after { ${sideLine("right")} }`,
      `h2 { overflow: hidden; ${SANS} font-size: 12.5pt; line-height: 1.5; letter-spacing: .02em; color: ${PRIMARY}; margin: 17pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { position: relative; display: inline-block; max-width: 90%; }`,
      `h2 > .chalklee-heading-text::after { ${sideLine("right")} }`,
      sub(SECONDARY), small(PRIMARY)].join("\n")
  },
  {
    // Everything from the left edge: a short heavy rule over the title, and again, on a hairline, over each section.
    id: "left", name: "左齐", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 23pt; line-height: 1.35; letter-spacing: .03em; text-align: left; color: inherit; margin: 0 0 9pt; }`, LEFT_SUBTITLE,
      `h1 > .chalklee-heading-text { display: inline-block; padding-top: 11pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) left top / 30pt 3pt no-repeat; }`,
      `h2 { ${SANS} font-size: 13pt; line-height: 1.5; color: ${PRIMARY}; padding-top: 6pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) left top / 30pt 1.75pt no-repeat, linear-gradient(${LINE}, ${LINE}) left top / 100% .5pt no-repeat; margin: 19pt 0 7pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: inherit; margin: 12pt 0 4pt; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${SECONDARY}; margin: 8pt 0 3pt; }`].join("\n")
  },
  {
    id: "soft", name: "浅底", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 19pt; line-height: 1.5; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; background: ${SOFT}; padding: 5pt 28pt; border-radius: 6pt; margin: 0 auto 13pt; }`,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.55; color: ${PRIMARY}; background: ${SOFT}; padding: 3pt 12pt; border-radius: 4pt; margin: 16pt 0 8pt; }`,
      sub(PRIMARY), small(PRIMARY)].join("\n")
  },
  {
    id: "band", name: "色带", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 19.5pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; padding: 6pt 0 5pt; border-top: 2pt solid ${PRIMARY}; border-bottom: .6pt solid ${LINE}; margin: 0 0 12pt; }`,
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.55; letter-spacing: .04em; color: #ffffff; background: ${PRIMARY}; padding: 3pt 11pt; border-radius: 3pt; margin: 16pt 0 8pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; margin: 11pt 0 4pt; }`, small(PRIMARY)].join("\n")
  },
  {
    // An index tab standing on a hairline across the column, and a flat one under the title.
    id: "tag", name: "标签", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; padding-bottom: 7pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) center bottom / 46pt 3pt no-repeat, linear-gradient(${LINE}, ${LINE}) center bottom / 100% .75pt no-repeat; margin: 0 0 11pt; }`,
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${PRIMARY}; background-clip: text !important; border-bottom: 1.25pt solid ${PRIMARY}; margin: 17pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; vertical-align: bottom; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 14pt 2pt; border-radius: 5pt 5pt 0 0; }`,
      `h2::before { display: inline-block; vertical-align: bottom; margin-right: 0 !important; padding: 2.5pt 4pt 2pt 12pt; color: #ffffff; background: ${PRIMARY}; border-radius: 5pt 0 0 0; }`,
      sub(PRIMARY), small(PRIMARY)].join("\n")
  },
  {
    // One shape at three sizes: a filled capsule in a fine outline, a smaller one on a hairline, a pale one.
    id: "capsule", name: "胶囊", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 17pt; line-height: 1.5; letter-spacing: .1em; color: #ffffff; background: ${PRIMARY}; padding: 4pt 30pt; border-radius: 999pt; outline: .75pt solid ${LINE}; outline-offset: 2.5pt; margin: 4pt auto 14pt; }`,
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${PRIMARY}; background-clip: text !important; padding-bottom: 4pt; border-bottom: .75pt solid ${LINE}; margin: 17pt 0 8pt; }`,
      `h2 > .chalklee-heading-text { color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 13pt; border-radius: 999pt; box-decoration-break: clone; -webkit-box-decoration-break: clone; }`,
      `h3 { display: table; ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; background: ${SOFT}; padding: 1.5pt 11pt; border-radius: 999pt; margin: 12pt 0 5pt; }`, small(PRIMARY)].join("\n")
  },
  {
    // Rings: one at each end of the title's capsule and one before a level's words, with a section's number joined to them.
    id: "buckle", name: "环扣", needsBackground: true, numbered: true,
    css: [`h1 { position: relative; display: table; ${SANS} font-size: 17pt; line-height: 1.5; letter-spacing: .08em; color: #ffffff; background: ${PRIMARY}; padding: 3.5pt 26pt; border-radius: 999pt; margin: 4pt auto 15pt; }`,
      `h1 > .chalklee-heading-text::before { ${ring(9, 1.5)} top: 50%; left: -16pt; margin-top: -4.5pt; }`,
      `h1 > .chalklee-heading-text::after { ${ring(9, 1.5)} top: 50%; right: -16pt; margin-top: -4.5pt; }`,
      `h1::before { display: inline-block; margin: 0 10pt 0 -20pt !important; padding: 0 11pt; border-radius: 999pt; color: ${PRIMARY}; background: #ffffff; }`,
      `h1 .chalklee-heading-number { display: inline-block; margin: 0 10pt 0 -20pt; padding: 0 11pt; border-radius: 999pt; color: ${PRIMARY}; background: #ffffff; }`,
      `h2 { display: table; ${SANS} font-size: 12pt; line-height: 1.65; color: ${PRIMARY}; background: ${SOFT}; padding: 1pt 15pt 1pt 12pt; border-radius: 999pt; margin: 17pt 0 8pt; }`,
      `h2::before { display: inline-block; margin: -1pt 8pt -1pt -12pt !important; padding: 1pt 10pt 1pt 12pt; border-radius: 999pt; color: #ffffff; background: ${PRIMARY}; }`,
      `h2 .chalklee-heading-number { display: inline-block; margin: -1pt 8pt -1pt -12pt; padding: 1pt 10pt 1pt 12pt; border-radius: 999pt; color: #ffffff; background: ${PRIMARY}; }`,
      `h3 { position: relative; ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; padding-left: 12pt; margin: 12pt 0 4pt; }`,
      `h3::after { ${ring(7, 1.5, SECONDARY)} top: calc(.75em - 3.5pt); left: 0; }`,
      small(PRIMARY)].join("\n")
  },
  {
    // Academic review handout headings: razor-sharp slanted two-tone flag on a delicate hairline, twin diagonal strokes on h3.
    id: "slash", name: "斜标", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.4; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 14pt; }`,
      `h1::after { content: ""; display: block; width: 120pt; height: 3pt; margin: 7pt auto 0; background: linear-gradient(90deg, ${PRIMARY} 0 68%, rgba(255, 255, 255, 0) 68% 72%, ${SECONDARY} 72%); clip-path: polygon(3pt 0, 100% 0, calc(100% - 3pt) 100%, 0 100%); }`,
      `h2 { ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${PRIMARY}; border-bottom: .75pt solid ${LINE}; background-clip: text !important; position: relative; margin: 18pt 0 9pt; }`,
      `h2 > .chalklee-heading-text { display: inline-block; vertical-align: bottom; max-width: 100%; box-sizing: border-box; padding: 2pt 18pt 2pt 10pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 9pt) 100%, 0 100%); }`,
      `h2::before { display: inline-block; vertical-align: bottom; margin-right: -6pt !important; padding: 2pt 12pt 2pt 9pt; color: #ffffff; background: ${SECONDARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 9pt) 100%, 0 100%); }`,
      `h2 > .chalklee-heading-text > .chalklee-heading-number { display: inline-block; vertical-align: bottom; margin: -2pt 8pt -2pt -10pt; padding: 2pt 12pt 2pt 9pt; color: #ffffff; background: ${SECONDARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 9pt) 100%, 0 100%); }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; position: relative; padding-left: 14pt; margin: 12pt 0 5pt; }`,
      `h3::after { ${chalkLeeSlantedStrokes(SECONDARY, SECONDARY, 8.5, 2.2, 1.8)} top: calc(.75em - 4.25pt); left: 0; }`,
      `h4 { ${SANS} font-size: 10.5pt; line-height: 1.5; color: ${SECONDARY}; margin: 8pt 0 3pt; }`].join("\n")
  },
  // Looks for chapters and sections that set the number apart, like the coloured title blocks of printed workbooks.
  {
    id: "slant", name: "斜块", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 11pt; }`,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.5; color: ${PRIMARY}; background: ${SOFT}; padding: 2.5pt 10pt 2.5pt 8pt; margin: 16pt 0 8pt; }`,
      `h2::before { display: inline-block; margin: -2.5pt 0 -2.5pt -8pt; padding: 2.5pt 11pt 2.5pt 9pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 5pt) 100%, 0 100%); }`,
      `h2 .chalklee-heading-number { display: inline-block; margin: -2.5pt .4em -2.5pt -8pt; padding: 2.5pt 11pt 2.5pt 9pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, 100% 0, calc(100% - 5pt) 100%, 0 100%); }`,
      sub(PRIMARY), small(PRIMARY)].join("\n")
  },
  {
    // A crisp pennant tab sitting cleanly over a fine hairline rule.
    id: "arrow", name: "箭头", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 19.5pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 0 0 12pt; }`,
      `h1::after { content: ""; display: block; width: 80pt; height: 2pt; margin: 6pt auto 0; background: linear-gradient(90deg, ${PRIMARY} 0 55%, ${SECONDARY} 55%); border-radius: 1pt; }`,
      `h2 { display: table; ${SANS} font-size: 11.5pt; line-height: 1.55; color: #ffffff; background: ${PRIMARY}; padding: 2.5pt 18pt 2.5pt 10pt; margin: 16pt 0 8pt; clip-path: polygon(0 0, calc(100% - 8pt) 0, 100% 50%, calc(100% - 8pt) 100%, 0 100%); }`,
      `h2::before { padding-right: 7pt; border-right: .75pt solid rgba(255, 255, 255, .65); }`,
      `h2 .chalklee-heading-number { margin-right: .5em; padding-right: 7pt; border-right: .75pt solid rgba(255, 255, 255, .65); }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; margin: 11pt 0 4pt; }`, small(PRIMARY)].join("\n")
  },
  {
    // Refined double-outlined pill title (zero fill, crisp in print) paired with circular section badges.
    id: "round", name: "圆号", needsBackground: true, numbered: true,
    css: [`h1 { display: table; ${SANS} font-size: 17.5pt; line-height: 1.45; letter-spacing: .08em; color: ${PRIMARY}; padding: 3.5pt 24pt; border: 1pt solid ${PRIMARY}; outline: .5pt solid ${LINE}; outline-offset: 2.5pt; border-radius: 999pt; margin: 3pt auto 14pt; }`,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.55; color: ${PRIMARY}; padding-bottom: 3.5pt; border-bottom: .75pt solid ${LINE}; margin: 16pt 0 8pt; }`,
      `h2::before { display: inline-block; box-sizing: border-box; min-width: 1.8em; padding: 0 .4em; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; font-size: .8em; line-height: 1.8em; }`,
      `h2 .chalklee-heading-number { display: inline-block; box-sizing: border-box; min-width: 1.8em; margin-right: .5em; padding: 0 .4em; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; font-size: .8em; line-height: 1.8em; }`,
      sub(SECONDARY), small(PRIMARY)].join("\n")
  },
  {
    // A lecture's title in two blocks: its number (第1讲) on a dark block cut on the slant, its words on a light band
    // over a rule; its sections as a tag of the other colour in the middle of the column.
    id: "duo", name: "双块", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 16pt; line-height: 1.6; letter-spacing: .06em; color: ${PRIMARY}; background: ${SOFT}; padding: 0 16pt 0 12pt; border-bottom: 1.25pt solid ${PRIMARY}; margin: 0 auto 14pt; }`,
      `h1::before { display: inline-block; margin: 0 6pt 0 -12pt !important; padding: 0 20pt 0 12pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, calc(100% - 12pt) 0, 100% 100%, 0 100%); }`,
      `h1 .chalklee-heading-number { display: inline-block; margin: 0 6pt 0 -12pt; padding: 0 20pt 0 12pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(0 0, calc(100% - 12pt) 0, 100% 100%, 0 100%); }`,
      `h2 { display: table; ${SANS} font-size: 11.5pt; line-height: 1.5; color: #ffffff; background: ${SECONDARY}; padding: 2.5pt 14pt; border-radius: 3.5pt; margin: 15pt auto 8pt; }`,
      sub(PRIMARY), small(PRIMARY)].join("\n")
  },
  {
    // A fine frame round the title, and the same smaller round each section's.
    id: "outline", name: "描边", needsBackground: true,
    css: [`h1 { display: table; ${SANS} font-size: 18.5pt; line-height: 1.5; letter-spacing: .08em; color: ${PRIMARY}; padding: 4pt 26pt; border: 1.25pt solid ${PRIMARY}; border-radius: 5pt; margin: 2pt auto 15pt; }`,
      `h2 { display: table; ${SANS} font-size: 11.5pt; line-height: 1.5; color: ${PRIMARY}; padding: 2pt 12pt; border: 1pt solid ${PRIMARY}; border-radius: 3.5pt; margin: 16pt 0 9pt; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: ${PRIMARY}; margin: 11pt 0 4pt; }`,
      small(PRIMARY)].join("\n")
  },
  {
    // Picture-book elegance for younger grades: crisp rounded title with twin-tone geometric accent, airy pill sections.
    id: "playful", name: "童趣", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 21pt; line-height: 1.55; letter-spacing: .1em; text-align: center; color: ${PRIMARY}; margin: 0 0 14pt; }`,
      `h1::after { content: ""; display: block; width: 64pt; height: 3pt; margin: 5pt auto 0; background: linear-gradient(90deg, ${PRIMARY} 0 42pt, rgba(255, 255, 255, 0) 42pt 46pt, ${SECONDARY} 46pt 56pt, rgba(255, 255, 255, 0) 56pt 60pt, ${SECONDARY} 60pt 64pt); border-radius: 999pt; }`,
      `h2 { display: table; ${SANS} font-size: 12.5pt; line-height: 1.6; letter-spacing: .04em; color: ${PRIMARY}; background: ${SOFT}; padding: 2pt 16pt 2pt 11pt; border-radius: 999pt; margin: 17pt 0 9pt; }`,
      `h2::before { display: inline-block; box-sizing: border-box; min-width: 1.8em; padding: 0 .4em; margin: 0 .5em 0 -7pt !important; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; font-size: .88em; line-height: 1.8em; }`,
      `h2 .chalklee-heading-number { display: inline-block; box-sizing: border-box; min-width: 1.8em; padding: 0 .4em; margin: 0 .5em 0 -7pt; color: #ffffff; background: ${PRIMARY}; border-radius: 999pt; text-align: center; font-size: .88em; line-height: 1.8em; }`,
      `h3 { ${SANS} font-size: 11.5pt; line-height: 1.6; color: ${SECONDARY}; margin: 12pt 0 5pt; }`,
      `h4 { ${SANS} font-size: 11pt; line-height: 1.6; color: ${PRIMARY}; margin: 8pt 0 3pt; }`].join("\n")
  },
  {
    // Flat bands across the column: the title's in the full colour, a section's pale behind its number.
    id: "banner", name: "通栏", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 18pt; line-height: 1.4; letter-spacing: .06em; text-align: left; color: #ffffff; background: linear-gradient(${SECONDARY}, ${SECONDARY}) right center / 26pt 100% no-repeat, ${PRIMARY}; padding: 8pt 40pt 8pt 16pt; margin: 0 0 10pt; }`, LEFT_SUBTITLE,
      `h2 { ${SANS} font-size: 12pt; line-height: 1.6; color: ${PRIMARY}; background: ${SOFT}; padding: 2pt 10pt 2pt 14pt; margin: 17pt 0 8pt; }`,
      `h2::before { display: inline-block; box-sizing: border-box; min-width: 1.4em; margin: -2pt 10pt -2pt -14pt !important; padding: 2pt 7pt; color: #ffffff; background: ${PRIMARY}; text-align: center; }`,
      `h2 .chalklee-heading-number { display: inline-block; box-sizing: border-box; min-width: 1.4em; margin: -2pt 10pt -2pt -14pt; padding: 2pt 7pt; color: #ffffff; background: ${PRIMARY}; text-align: center; }`,
      sub(SECONDARY),
      small(PRIMARY)].join("\n")
  },
  {
    // Squares, for paper ruled in them: four before the title, one round a section's number, a small one before the level below.
    id: "square", name: "方块", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.4; letter-spacing: .04em; text-align: left; color: inherit; padding-left: 27pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) 0 5pt / 8pt 8pt no-repeat, linear-gradient(${LINE}, ${LINE}) 9.5pt 5pt / 8pt 8pt no-repeat, linear-gradient(${LINE}, ${LINE}) 0 14.5pt / 8pt 8pt no-repeat, linear-gradient(${SECONDARY}, ${SECONDARY}) 9.5pt 14.5pt / 8pt 8pt no-repeat; margin: 0 0 8pt; }`, LEFT_SUBTITLE,
      `h2 { ${SANS} font-size: 12.5pt; line-height: 1.6; color: ${PRIMARY}; border-bottom: 1pt solid ${PRIMARY}; margin: 17pt 0 8pt; }`,
      `h2::before { display: inline-block; min-width: 1.6em; margin-right: .6em !important; padding: 0 .3em; box-sizing: border-box; color: #ffffff; background: ${PRIMARY}; text-align: center; }`,
      `h2 .chalklee-heading-number { display: inline-block; min-width: 1.6em; margin-right: .6em; padding: 0 .3em; box-sizing: border-box; color: #ffffff; background: ${PRIMARY}; text-align: center; }`,
      `h3 { ${SANS} font-size: 11pt; line-height: 1.5; color: inherit; padding-left: 11pt; background: linear-gradient(${PRIMARY}, ${PRIMARY}) left center / 5pt 5pt no-repeat; margin: 12pt 0 4pt; }`,
      small(PRIMARY)].join("\n")
  },
  {
    // A notebook gone over with a highlighter: a stroke under the title's words and under each section's.
    id: "marker", name: "荧光笔", needsBackground: true,
    css: [`h1 { ${SANS} font-size: 21pt; line-height: 1.5; letter-spacing: .05em; text-align: left; color: inherit; margin: 0 0 7pt; }`, LEFT_SUBTITLE,
      `h1 > .chalklee-heading-text { padding: 0 5pt 0 2pt; ${highlighted(MARKER)} }`,
      `h2 { ${SANS} font-size: 13pt; line-height: 1.55; color: ${PRIMARY}; margin: 18pt 0 7pt; }`,
      `h2 > .chalklee-heading-text { padding: 0 5pt 0 2pt; ${highlighted(MARKER_FIRST)} }`,
      sub(SECONDARY),
      small(PRIMARY)].join("\n")
  },
  {
    // Strokes on the slant: a pair on each side of the title, a section's number cut on both sides over a double rule.
    id: "stripe", name: "斜条", needsBackground: true, numbered: true,
    css: [`h1 { ${SANS} font-size: 20pt; line-height: 1.45; letter-spacing: .08em; text-align: center; color: ${PRIMARY}; margin: 5pt 0 11pt; }`,
      `h1 > .chalklee-heading-text { position: relative; display: inline-block; padding: 0 30pt; }`,
      `h1 > .chalklee-heading-text::before { ${chalkLeeSlantedStrokes(PRIMARY, SECONDARY, 13, 3.8, 2.4)} top: 50%; left: 0; margin-top: -6.5pt; }`,
      `h1 > .chalklee-heading-text::after { ${chalkLeeSlantedStrokes(PRIMARY, SECONDARY, 13, 3.8, 2.4)} top: 50%; right: 0; margin-top: -6.5pt; }`,
      `h2 { ${SANS} font-size: 12.5pt; line-height: 1.55; color: ${PRIMARY}; padding-bottom: 3pt; border-bottom: 2.25pt double ${PRIMARY}; margin: 17pt 0 8pt; }`,
      `h2::before { display: inline-block; margin-right: 7pt !important; padding: 0 14pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(7pt 0, 100% 0, calc(100% - 7pt) 100%, 0 100%); }`,
      `h2 .chalklee-heading-number { display: inline-block; margin-right: 7pt; padding: 0 14pt; color: #ffffff; background: ${PRIMARY}; clip-path: polygon(7pt 0, 100% 0, calc(100% - 7pt) 100%, 0 100%); }`,
      sub(SECONDARY),
      small(PRIMARY)].join("\n")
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
  /** One of the document's own looks, as it was put away, rather than the application's. */
  designed?: ChalkLeeDesignedLook;
}

/**
 * Each level's looks, one for each way the presets draw it, named for how it looks at that level: the title most
 * presets give in the layout's colour is 彩色, not 下划线. Levels the presets leave alone have none.
 */
const LEVEL_LOOKS: Record<number, ReadonlyArray<readonly [id: string, name: string, alike?: readonly string[]]>> = {
  1: [["standard", "标准"], ["centered", "居中"], ["slim", "紧凑"], ["exam", "黑体"], ["kaiti", "楷书"], ["slant", "彩色", ["accent"]], ["double", "简黑"], ["underline", "底线"], ["weights", "粗细线"], ["bar", "竖条"], ["flank", "侧线"],
    ["left", "左齐"], ["soft", "浅底"], ["band", "上下线"], ["tag", "短粗线"], ["capsule", "胶囊"], ["buckle", "环扣"], ["slash", "斜标"], ["arrow", "双色线"], ["round", "圆框"], ["duo", "双块"], ["outline", "描边"], ["playful", "点线"],
    ["banner", "通栏"], ["square", "方块"], ["marker", "荧光笔"], ["stripe", "斜条"]],
  2: [["standard", "标准"], ["centered", "疏朗"], ["slim", "紧凑"], ["exam", "黑体"], ["kaiti", "楷书"], ["underline", "下划线"], ["accent", "短线"], ["double", "双线"], ["weights", "粗细线"], ["bar", "竖条"],
    ["flank", "侧线"], ["left", "顶线"], ["soft", "浅底"], ["band", "色带"], ["tag", "标签"], ["capsule", "胶囊"], ["buckle", "圆头号"], ["slash", "斜标"], ["slant", "斜块"], ["arrow", "箭头"], ["round", "圆号"],
    ["duo", "居中标签"], ["outline", "描边"], ["playful", "圆标签"], ["banner", "通栏"], ["square", "方块"], ["marker", "荧光笔"], ["stripe", "斜条"]],
  3: [["standard", "标准", ["centered"]], ["slim", "紧凑"], ["exam", "黑体", ["double"]], ["kaiti", "楷书"], ["left", "左齐"], ["bar", "辅色", ["accent", "weights"]],
    ["underline", "黑体辅色", ["flank", "round", "banner", "marker", "stripe"]], ["arrow", "黑体主色", ["soft", "band", "tag", "slant", "duo", "outline"]],
    ["capsule", "浅底"], ["buckle", "圆环"], ["slash", "斜标"], ["playful", "圆润"], ["square", "方点"]],
  4: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["kaiti", "楷书"], ["bar", "主色", ["accent", "weights"]], ["double", "黑体"],
    ["underline", "黑体主色", ["flank", "soft", "band", "tag", "capsule", "buckle", "slant", "arrow", "round", "duo", "outline", "banner", "square", "marker", "stripe"]], ["left", "黑体辅色", ["slash"]], ["playful", "圆润"]],
  5: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["double", "黑体"], ["underline", "黑体主色"], ["left", "黑体辅色"]],
  6: [["standard", "标准"], ["centered", "宽松"], ["slim", "紧凑"], ["exam", "楷体"], ["double", "黑体"], ["underline", "黑体主色"], ["left", "黑体辅色"]]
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
  const unnumbered = (rules: string) => rules.split("\n").filter(line => !line.includes("chalklee-heading-number")).join("\n");
  const drawn = chalkLeeDesignHeadingLevelRules((css ?? "").replace(COLOUR_BLOCKS, ""), level);
  return chalkLeeHeadingLevelPresets(level).find(look => [look.id, ...look.alike].some(id => {
    const rules = chalkLeeDesignHeadingLevelRules(levelRulesOf(CHALKLEE_HEADING_PRESETS.find(preset => preset.id === id)!, level), level);
    return rules === drawn || unnumbered(rules) === drawn;
  })) ?? null;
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

/** The CSS without the levels' own colours, which are no part of how they are drawn. */
export const chalkLeeWithoutHeadingColours = (css: string): string => css.replace(COLOUR_BLOCKS, "");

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
  const body = chalkLeeHeadingLevelVariables(css, level) ?? "";
  return /--design-primary:\s*(#[0-9a-f]{6})\b/i.exec(body)?.[1]?.toLowerCase() ?? null;
}

/** Save the already resolved colours. Generating a palette again can darken a light primary colour. */
export function chalkLeeHeadingLevelVariables(css: string | undefined, level: number) {
  const body = colourBlock(level).exec(css ?? "")?.[1] ?? "";
  const variables = body.match(/--design-(?:primary|secondary|soft):\s*#[0-9a-f]{6}\b/gi);
  return variables?.length ? `${variables.join("; ")};` : undefined;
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
