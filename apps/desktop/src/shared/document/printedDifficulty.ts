import { CHALKLEE_DIFFICULTIES, CHALKLEE_DIFFICULTY_LABELS, type ChalkLeeDifficulty, type ChalkLeeDifficultyStyle } from "@chalklee/format";

export type ChalkLeeDifficultyLook = NonNullable<ChalkLeeDifficultyStyle["look"]>;

/** The ways a paper prints difficulty, the standard first; 标签 is the word on a small coloured label. */
export const CHALKLEE_DIFFICULTY_LOOKS: ReadonlyArray<{ id: ChalkLeeDifficultyLook; name: string }> = [
  { id: "stars", name: "星号" }, { id: "rated", name: "五星" }, { id: "dots", name: "圆点" }, { id: "words", name: "文字" }, { id: "tag", name: "标签" }
];

/** A difficulty style kept to what can be printed; nothing for the standard ★ in the words' colour. */
export function chalkLeeDifficultyStyleSettled(style: ChalkLeeDifficultyStyle | null | undefined): ChalkLeeDifficultyStyle | undefined {
  const look = CHALKLEE_DIFFICULTY_LOOKS.some(item => item.id === style?.look) && style?.look !== "stars" ? style!.look : undefined;
  const color = style?.color && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color.toLowerCase() : undefined;
  return look || color ? { ...look ? { look } : {}, ...color ? { color } : {} } : undefined;
}

/**
 * A question's difficulty as a paper prints it after the number when it shows difficulty, as workbooks mark their
 * questions: one ★ for 易 up to five for 难, those out of five, dots, or the word. A label prints the word alone, on its
 * colour. Null for a question without one.
 */
export function printedDifficulty(value: unknown, look: ChalkLeeDifficultyLook = "stars"): string | null {
  const step = CHALKLEE_DIFFICULTIES.indexOf(value as ChalkLeeDifficulty);
  if (step < 0) return null;
  const word = CHALKLEE_DIFFICULTY_LABELS[value as ChalkLeeDifficulty];
  switch (look) {
    case "rated": return "★".repeat(step + 1) + "☆".repeat(4 - step);
    case "dots": return "●".repeat(step + 1) + "○".repeat(4 - step);
    case "words": return `〔${word}〕`;
    case "tag": return word;
    default: return "★".repeat(step + 1);
  }
}
