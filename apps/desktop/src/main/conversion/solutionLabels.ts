import type { ChalkLeeAppearance } from "@chalklee/format";
import { CHALKLEE_SOLUTION_LABELS } from "../../shared/document/solutionLabels";
import { dropLeadingText, leadingText } from "./importNumbers";

const answers = new Set(["答案", "参考答案"]);
const analyses = new Set(["解析", "解答", "详解", "详细解析", "参考解析"]);
const words = (label: string) => label.replace(/\s/g, "").replace(/[：:]$/, "").replace(/^【(.*)】$/, "$1");

/** A submitted document may copy printed headings into its regional styles.
 * Keep the document's explicit label settings and template overrides. */
export function normalizeImportSolutionLabels(appearance: ChalkLeeAppearance) {
  for (const style of Object.values(appearance.answerStyles)) {
    if (answers.has(words(style.label))) style.label = CHALKLEE_SOLUTION_LABELS.answer;
  }
  for (const style of Object.values(appearance.analysisStyles)) {
    if (analyses.has(words(style.label))) style.label = CHALKLEE_SOLUTION_LABELS.analysis;
  }
}

/** Only a matching heading at the start is redundant. Keep the working
 * itself, including 解： and 证明：, and any labels quoted later in it. */
export function removePrintedSolutionLabel(region: Record<string, any>) {
  if (region.type !== "questionAnswer" && region.type !== "questionAnalysis") return;
  const first = region.content?.[0];
  if (first?.type !== "paragraph") return;
  const labels = region.type === "questionAnswer" ? answers : analyses;
  const prefix = leadingText(first).match(/^\s*(?:【[^【】\n]{1,16}】[：:]?|[\p{Script=Han}]{2,4}\s*[：:])/u)?.[0];
  if (!prefix || !labels.has(words(prefix))) return;
  dropLeadingText(first, prefix.length);
  if (!first.content.length && region.content.length > 1) region.content.shift();
}
