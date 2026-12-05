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

const PRIMARY = "var(--design-primary, #0d74ce)";
const SOFT = "var(--design-soft, #f1f7fd)";
const RED = "#ce2c31";
const BARE = { "--design-solution-divider": "transparent", "--design-solution-label-padding": "0" };
const TAG = {
  "--design-solution-label-background": PRIMARY,
  "--design-solution-label-text": "#fff",
  "--design-solution-label-radius": "3pt",
  "--design-solution-label-padding": "0 .45em",
  "--design-solution-divider": "transparent"
};

export const CHALKLEE_SOLUTION_PRESETS: readonly ChalkLeeSolutionPreset[] = [
  { id: "standard", name: "标准", variables: {} },
  { id: "tag", name: "标签", needsBackground: true, variables: TAG },
  { id: "tint", name: "底色", needsBackground: true, variables: { "--design-solution-background": SOFT, "--design-solution-border": "transparent" } },
  { id: "card", name: "卡片", needsBackground: true, variables: { ...TAG, "--design-solution-background": SOFT, "--design-solution-border": "transparent" } },
  // Bare labels, their text where an outlined label's frame would start.
  { id: "plain", name: "简洁", variables: { ...BARE, "--design-solution-border": "transparent" } },
  // Labels and text in red, as answers are marked by hand: no frame, no outline.
  { id: "red", name: "红字", variables: { "--design-solution-color": RED, "--design-solution-text": RED, ...BARE, "--design-solution-border": "transparent" } },
  { id: "mono", name: "黑白", variables: { "--design-solution-color": "#1c2024", "--design-solution-divider": "#b9bbc6", "--design-solution-border": "#b9bbc6" } }
];

const OPEN = /\/\* chalklee-solutions: ([a-z-]+) \*\/\n?[\s\S]*?\/\* end chalklee-solutions \*\/\n?/g;

/** The CSS a preset writes: its variables on the paper. */
export function chalkLeeSolutionPresetCss(preset: ChalkLeeSolutionPreset): string {
  const declarations = Object.entries(preset.variables).map(([name, value]) => `  ${name}: ${value};`);
  return declarations.length ? `:root {\n${declarations.join("\n")}\n}` : "";
}

/** The answer and analysis look a document has from the presets; null when its CSS designs them otherwise. */
export function chalkLeeCurrentSolutionPreset(css: string | undefined): ChalkLeeSolutionPreset | null {
  const text = css ?? "";
  const id = [...text.matchAll(OPEN)].at(-1)?.[1];
  if (id) return CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === id) ?? null;
  return /--design-solution-|data-chalklee-region="(answer|analysis)"/.test(text) ? null : CHALKLEE_SOLUTION_PRESETS[0];
}

/**
 * The document CSS with a preset in place of the answers' and analyses' look: the marked block goes, and so do answer
 * variables ChalkLee AI set outside it, or they would still show through the preset.
 */
export function chalkLeeDesignWithSolutionPreset(css: string | undefined, preset: ChalkLeeSolutionPreset): string {
  const rest = chalkLeeDesignWithoutVariables((css ?? "").replace(OPEN, ""), "--design-solution-").trim();
  const own = chalkLeeSolutionPresetCss(preset);
  if (!own) return rest;
  return `${rest ? `${rest}\n` : ""}/* chalklee-solutions: ${preset.id} */\n${own}\n/* end chalklee-solutions */`;
}
