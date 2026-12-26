import { chalkLeeDesignWithoutVariables } from "@chalklee/format";

/**
 * A look for every answer and analysis of a document, shipped with the app. It only sets the `--design-solution-*`
 * variables the paper draws answers and analyses with, written into the document CSS as a marked block, so it travels
 * with the document's layout and ChalkLee AI sees it. Colours follow the layout's `--design-primary` and
 * `--design-soft` where the document has them. `--design-solution-divider` is the hairline around a label; a preset
 * that clears it leaves the label as plain or filled text.
 */
export interface ChalkLeeSolutionPreset {
  id: string;
  name: string;
  /** Empty: answers and analyses as the application draws them. */
  variables: Readonly<Record<string, string>>;
  /** Drawn on a filled background, which only prints when the paper prints backgrounds. */
  needsBackground?: boolean;
}

const PRIMARY = "var(--design-primary, #1b6ec2)";
const SOFT = "var(--design-soft, #ecf4fc)";
const RED = "#c43038";
/** No frame and no outline: the label starts where the stem's words do. */
const BARE = { "--design-solution-divider": "transparent", "--design-solution-label-padding": "0", "--design-solution-border": "transparent", "--design-solution-gutter": "0px", "--design-solution-label-room": "2.7em", "--design-solution-pad": "0px" };
const TAG = {
  "--design-solution-label-background": PRIMARY,
  "--design-solution-label-text": "#fff",
  "--design-solution-label-radius": "3pt",
  "--design-solution-label-padding": "0 .45em",
  "--design-solution-divider": "transparent"
};

export const CHALKLEE_SOLUTION_PRESETS: readonly ChalkLeeSolutionPreset[] = [
  { id: "standard", name: "标准", variables: {} },
  { id: "mono", name: "黑白", variables: { "--design-solution-color": "#1c2024", "--design-solution-text": "#1c2024", "--design-solution-divider": "#b9bbc6", "--design-solution-border": "#b9bbc6" } },
  // Bare labels in line with the stem.
  { id: "plain", name: "简洁", variables: BARE },
  // Labels and text in the template's colour: no frame, no outline.
  { id: "coloured", name: "彩字", variables: { "--design-solution-text": PRIMARY, ...BARE } },
  // The same in red, as answers are marked by hand.
  { id: "red", name: "红字", variables: { "--design-solution-color": RED, "--design-solution-text": RED, ...BARE } },
  { id: "tag", name: "标签", needsBackground: true, variables: TAG },
  { id: "pill", name: "胶囊", needsBackground: true, variables: { ...TAG, "--design-solution-label-radius": "999pt", "--design-solution-label-padding": "0 .55em", "--design-solution-border": "transparent", "--design-solution-gutter": "0px" } },
  { id: "tint", name: "底色", needsBackground: true, variables: { "--design-solution-background": SOFT, "--design-solution-border": "transparent" } },
  // Grey behind black, which copies cleanly in black and white.
  { id: "grey", name: "灰底", needsBackground: true, variables: { "--design-solution-color": "#1c2024", "--design-solution-text": "#1c2024", "--design-solution-divider": "#8b8d98", "--design-solution-background": "#f0f0f3", "--design-solution-border": "transparent" } },
  { id: "card", name: "卡片", needsBackground: true, variables: { ...TAG, "--design-solution-background": SOFT, "--design-solution-border": "transparent" } }
];

const OPEN = /\/\* chalklee-solutions: ([a-z-]+) \*\/\n?[\s\S]*?\/\* end chalklee-solutions \*\/\n?/g;
/** A class's own labels (例题 marked 标签 where the rest are 红字), a marked block on its questions. */
const CLASS = /\/\* chalklee-solutions-class-([0-9]+): ([a-z-]+) \*\/\n?[\s\S]*?\/\* end chalklee-solutions-class-\1 \*\/\n?/g;
const withoutClasses = (css: string) => css.replace(CLASS, "");

/** The CSS a preset writes: its variables on the paper. */
export function chalkLeeSolutionPresetCss(preset: ChalkLeeSolutionPreset): string {
  const declarations = Object.entries(preset.variables).map(([name, value]) => `  ${name}: ${value};`);
  return declarations.length ? `:root {\n${declarations.join("\n")}\n}` : "";
}

/** The answer and analysis look a document has from the presets; null when its CSS designs them otherwise. */
export function chalkLeeCurrentSolutionPreset(css: string | undefined): ChalkLeeSolutionPreset | null {
  const text = withoutClasses(css ?? "");
  const id = [...text.matchAll(OPEN)].at(-1)?.[1];
  if (id) return CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id) ?? null;
  return /--design-solution-|data-chalklee-region="(answer|analysis)"/.test(text) ? null : CHALKLEE_SOLUTION_PRESETS[0];
}

/**
 * The document CSS with a preset in place of the answers' and analyses' look: the marked block goes, and so do answer
 * variables ChalkLee AI set outside it, or they would still show through the preset.
 */
export function chalkLeeDesignWithSolutionPreset(css: string | undefined, preset: ChalkLeeSolutionPreset): string {
  const text = css ?? "";
  // The classes' own labels stay as they are: they are blocks of their own, after the document's.
  const classes = [...text.matchAll(CLASS)].map(match => match[0].trim());
  const rest = chalkLeeDesignWithoutVariables(withoutClasses(text).replace(OPEN, ""), "--design-solution-").trim();
  const own = chalkLeeSolutionPresetCss(preset);
  return [rest, own ? `/* chalklee-solutions: ${preset.id} */\n${own}\n/* end chalklee-solutions */` : "", ...classes].filter(Boolean).join("\n");
}

/** The rules a look of the document's own marks answers and analyses with; null where a preset does, or where they are not told apart. */
export function chalkLeeDesignedSolutionCss(css: string | undefined): string | null {
  const block = [...withoutClasses(css ?? "").matchAll(OPEN)].at(-1);
  if (!block || CHALKLEE_SOLUTION_PRESETS.some(preset => preset.id === block[1])) return null;
  return block[0].replace(/^\/\*[^*]*\*\/\n?/, "").replace(/\n?\/\* end chalklee-solutions \*\/\n?$/, "").trim() || null;
}

/** The document CSS with answers and analyses marked by rules of its own again, in place of a preset. */
export function chalkLeeDesignWithDesignedSolutions(css: string | undefined, own: string): string {
  const classes = [...(css ?? "").matchAll(CLASS)].map(match => match[0].trim());
  const rest = withoutClasses(chalkLeeDesignWithSolutionPreset(css, CHALKLEE_SOLUTION_PRESETS[0])).trim();
  return [rest, `/* chalklee-solutions: custom */\n${own}\n/* end chalklee-solutions */`, ...classes].filter(Boolean).join("\n");
}

/**
 * How a class of question (例题, by its number) marks its answers and analyses: a preset of its own, or `"document"`
 * where it marks them as 普通题 do, the document's.
 */
export function chalkLeeClassSolutionPreset(css: string | undefined, category: number): ChalkLeeSolutionPreset | "document" {
  const id = [...(css ?? "").matchAll(CLASS)].filter(match => match[1] === String(category)).at(-1)?.[2];
  return (id && CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id)) || "document";
}

/**
 * The document CSS with a class's own preset for its answers and analyses, or with none so they are marked as 普通题's.
 * As a box's, the preset sets its variables on the class's questions and puts back the application's look for those it
 * leaves out, so nothing of the document's preset shows through.
 */
export function chalkLeeDesignWithClassSolutionPreset(css: string | undefined, category: number, preset: ChalkLeeSolutionPreset | null): string {
  const rest = (css ?? "").replace(CLASS, (block, of: string) => of === String(category) ? "" : block).trim();
  if (!preset) return rest;
  const declarations = SOLUTION_VARIABLES.map(name => `  ${name}: ${preset.variables[name] ?? "initial"};`);
  return `${rest ? `${rest}\n` : ""}/* chalklee-solutions-class-${category}: ${preset.id} */\n[data-chalklee-category="${category}"] {\n${declarations.join("\n")}\n}\n/* end chalklee-solutions-class-${category} */`;
}

/** Every variable a preset may set, so a box's preset can put back what the document's would show through. */
const SOLUTION_VARIABLES = [
  "--design-solution-color", "--design-solution-analysis-color", "--design-solution-text", "--design-solution-divider",
  "--design-solution-background", "--design-solution-border", "--design-solution-label-background",
  "--design-solution-label-text", "--design-solution-label-radius", "--design-solution-label-padding", "--design-solution-gutter", "--design-solution-label-room", "--design-solution-pad"
];

/**
 * The look of answers and analyses a box style gives the questions in its boxes: `"document"` when they look as in the
 * rest of the document, a preset, or null when its CSS sets their variables otherwise (ChalkLee AI). Rules that only
 * place answers in the box, as a badge box's do, leave the look to the document.
 */
export function chalkLeeBoxSolutionPreset(css: string | undefined): ChalkLeeSolutionPreset | "document" | null {
  const text = css ?? "";
  const id = [...text.matchAll(OPEN)].at(-1)?.[1];
  if (id) return CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id) ?? null;
  return text.includes("--design-solution-") ? null : "document";
}

/**
 * A box style's CSS with a preset for the answers and analyses in its boxes, or with none so they look as in the rest
 * of the document. The preset sets its variables on the box, and puts back the application's look for the variables
 * it leaves out, so nothing of the document's own preset shows through (标准 is the application's look throughout).
 * Answer variables set outside the marked block go, as for the document.
 */
export function chalkLeeBoxCssWithSolutionPreset(css: string | undefined, preset: ChalkLeeSolutionPreset | null): string {
  const rest = chalkLeeDesignWithoutVariables((css ?? "").replace(OPEN, ""), "--design-solution-").trim();
  if (!preset) return rest;
  const declarations = SOLUTION_VARIABLES.map(name => `  ${name}: ${preset.variables[name] ?? "initial"};`);
  return `${rest ? `${rest}\n` : ""}/* chalklee-solutions: ${preset.id} */\n[data-chalklee-box] {\n${declarations.join("\n")}\n}\n/* end chalklee-solutions */`;
}
