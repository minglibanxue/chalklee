import { chalkLeeDesignSolutionLabels, type ChalkLeeAppearance } from "@chalklee/format";

/** What answers and analyses are marked with where the document says nothing of it. */
export const CHALKLEE_SOLUTION_LABELS = { answer: "答案", analysis: "解析" } as const;
export type ChalkLeeSolutionLabels = NonNullable<ChalkLeeAppearance["solutionLabels"]>;
export const CHALKLEE_SOLUTION_LABEL_LIMIT = 8;

/** What answers and analyses are marked with while the document sets no label: 答案 and 解析, or the words its own CSS writes out. */
export const chalkLeeUnsetSolutionLabels = (css: string | undefined): Required<ChalkLeeSolutionLabels> => ({ ...CHALKLEE_SOLUTION_LABELS, ...chalkLeeDesignSolutionLabels(css) });

/** The labels kept to what can be printed and differs from `unset`, what is printed without them; nothing where neither does. */
export function chalkLeeSolutionLabelsSettled(labels: { answer?: string | null; analysis?: string | null } | null | undefined, unset?: Required<ChalkLeeSolutionLabels>): ChalkLeeSolutionLabels | undefined {
  const kept = (["answer", "analysis"] as const).flatMap(part => {
    const label = labels?.[part]?.replace(/[\u0000-\u001f<>"\\]/g, "").trim().slice(0, CHALKLEE_SOLUTION_LABEL_LIMIT);
    return label && label !== unset?.[part] ? [[part, label]] : [];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The labels as the paper's CSS prints them, with those of ChalkLee AI's unchecked answers, whose mark goes before a colon. */
export function chalkLeeSolutionLabelVariables(labels: ChalkLeeSolutionLabels | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(chalkLeeSolutionLabelsSettled(labels) ?? {}).flatMap(([part, label]) => [
    [`--chalklee-${part}-label`, `"${label}"`], [`--chalklee-${part}-label-ai`, `"${label.replace(/[:：]$/, "")}（AI）${/[:：]$/.exec(label)?.[0] ?? ""}"`]
  ]));
}
