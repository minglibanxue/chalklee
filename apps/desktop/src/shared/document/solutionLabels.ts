import { CHALKLEE_STANDARD_APPEARANCE, chalkLeeCssFamilies, chalkLeeDesignSolutionLabels, type ChalkLeeAppearance, type ChalkLeeSolutionLabelWords } from "@chalklee/format";

/** What answers and analyses are marked with where the document says nothing of it. */
const standard = CHALKLEE_STANDARD_APPEARANCE;
export const CHALKLEE_SOLUTION_LABELS = {
  answer: standard.answerStyles[standard.defaults.answerStyleRef].label,
  analysis: standard.analysisStyles[standard.defaults.analysisStyleRef].label
} as const;
export type ChalkLeeSolutionLabels = NonNullable<ChalkLeeAppearance["solutionLabels"]>;
export const CHALKLEE_SOLUTION_LABEL_LIMIT = 8;

/** What answers and analyses are marked with while the document sets no label: 答案 and 解析, or the words its own CSS writes out. */
export const chalkLeeUnsetSolutionLabels = (css: string | undefined): Record<"answer" | "analysis", string> => ({ ...CHALKLEE_SOLUTION_LABELS, ...chalkLeeDesignSolutionLabels(css) });

export type ChalkLeeSolutionLabelWordsPatch = { [K in keyof ChalkLeeSolutionLabelWords]?: ChalkLeeSolutionLabelWords[K] | null };

/** The labels kept to what can be printed and differs from `unset`, what is printed without them; nothing where neither does. */
export function chalkLeeSolutionLabelsSettled(labels: { answer?: string | null; analysis?: string | null; place?: "number" | "close" | null; words?: ChalkLeeSolutionLabelWordsPatch | null } | null | undefined, unset?: Record<"answer" | "analysis", string>): ChalkLeeSolutionLabels | undefined {
  const kept = (["answer", "analysis"] as const).flatMap(part => {
    const label = labels?.[part]?.replace(/[\u0000-\u001f<>"\\]/g, "").trim().slice(0, CHALKLEE_SOLUTION_LABEL_LIMIT);
    return label && label !== unset?.[part] ? [[part, label]] : [];
  });
  const words = Object.entries(labels?.words ?? {}).filter(([, value]) => value !== null && value !== undefined && !(Array.isArray(value) && !value.length));
  const settled: ChalkLeeSolutionLabels = { ...Object.fromEntries(kept), ...labels?.place === "number" || labels?.place === "close" ? { place: labels.place } : {}, ...words.length ? { words: Object.fromEntries(words) } : {} };
  return Object.keys(settled).length ? settled : undefined;
}

/** How wide a label is in its own size: a Chinese character or mark one, a letter or figure about half. */
const labelWidth = (label: string) => [...label].reduce((width, letter) => width + (/[\u0020-\u024f]/.test(letter) ? .55 : 1), 0);

/** The room of the longest label and nothing more, for the words that follow it at once. */
function closeRoom(labels: ChalkLeeSolutionLabels, sizePt: number | undefined): string {
  const widest = Math.max(...(["answer", "analysis"] as const).map(part => {
    const label = labels[part] ?? CHALKLEE_SOLUTION_LABELS[part];
    return labelWidth(label) - (bracketed(label) ? 1 : /[：】]$/.test(label) ? .5 : 0);
  })) + .2;
  return sizePt ? `${Math.round(widest * sizePt * 100) / 100}pt` : `${Math.round(widest * 80) / 100}em`;
}

/** Under the number, 【】 stand half a character out to either side, where they are blank. */
const bracketed = (label: string) => /^【.*】$/.test(label);

/** What the labels' own words set apart from the document's look, for the paper to hold over the document's CSS. */
export const chalkLeeSolutionLabelWordsSet = (labels: ChalkLeeSolutionLabels | undefined): string | undefined => {
  const { fontFamilies, fontSizePt, fontWeight, italic, color } = labels?.words ?? {};
  return [fontFamilies?.length && "face", fontSizePt && "size", fontWeight && "weight", italic !== undefined && "slant", color && "color"].filter(Boolean).join(" ") || undefined;
};

/** The labels as the paper's CSS prints them, with those of ChalkLee AI's unchecked answers, whose mark goes before a colon. */
export function chalkLeeSolutionLabelVariables(labels: ChalkLeeSolutionLabels | undefined): Record<string, string> {
  const settled = chalkLeeSolutionLabelsSettled(labels);
  if (!settled) return {};
  const printed = (["answer", "analysis"] as const).flatMap(part => settled[part] ? [[part, settled[part]!] as const] : []);
  const { fontFamilies, fontSizePt, fontWeight, italic, color } = settled.words ?? {};
  // The words after a label start clear of it, however long it is written.
  const longest = Math.max(...(["answer", "analysis"] as const).map(part => {
    const label = settled[part] ?? CHALKLEE_SOLUTION_LABELS[part];
    return labelWidth(label) - (settled.place && bracketed(label) ? 1 : 0);
  })) + .35;
  return Object.fromEntries([
    ...printed.flatMap(([part, label]) => [
      [`--chalklee-${part}-label`, `"${label}"`], [`--chalklee-${part}-label-ai`, `"${label.replace(/[:：]$/, "")}（AI）${/[:：]$/.exec(label)?.[0] ?? ""}"`],
      ...settled.place && bracketed(label) ? [[`--chalklee-${part}-label-hang`, "-.5em"]] : []
    ]),
    // Right after the label: its own width, half of a closing colon being blank, and a hair of room.
    ...settled.place === "close" ? [["--chalklee-solution-label-close", closeRoom(settled, fontSizePt)]] : [],
    ...printed.length || fontSizePt ? [["--chalklee-solution-label-least", fontSizePt ? `${Math.round(longest * fontSizePt * 100) / 100}pt` : `${Math.round(longest * 80) / 100}em`]] : [],
    ...fontFamilies?.length ? [["--chalklee-solution-label-face", chalkLeeCssFamilies(fontFamilies)]] : [],
    ...fontSizePt ? [["--chalklee-solution-label-size", `${fontSizePt}pt`]] : [],
    ...fontWeight ? [["--chalklee-solution-label-weight", fontWeight === "bold" ? "700" : "400"]] : [],
    ...italic !== undefined ? [["--chalklee-solution-label-slant", italic ? "italic" : "normal"]] : [],
    ...color ? [["--chalklee-solution-label-color", color]] : []
  ]);
}
