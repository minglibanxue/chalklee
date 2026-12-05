import { CHALKLEE_DIFFICULTIES, type ChalkLeeDifficulty } from "@chalklee/format";

/**
 * A question's difficulty as a paper prints it after the number when it shows difficulty, as workbooks mark their
 * questions: one ★ for 易 up to five for 难. Null for a question without one.
 */
export function printedDifficulty(value: unknown): string | null {
  const step = CHALKLEE_DIFFICULTIES.indexOf(value as ChalkLeeDifficulty);
  return step < 0 ? null : "★".repeat(step + 1);
}
