import { CHALKLEE_DIFFICULTIES, CHALKLEE_DIFFICULTY_LABELS, type ChalkLeeDifficulty, type ChalkLeeDifficultyStyle } from "@chalklee/format";

export type ChalkLeeDifficultyLook = NonNullable<ChalkLeeDifficultyStyle["look"]>;

/** The ways a paper prints difficulty, the standard first; 色条 is five cells filled up to it, 标签 the word on a small coloured label. */
export const CHALKLEE_DIFFICULTY_LOOKS: ReadonlyArray<{ id: ChalkLeeDifficultyLook; name: string }> = [
  { id: "stars", name: "星号" }, { id: "rated", name: "五星" }, { id: "dots", name: "圆点" }, { id: "meter", name: "色条" },
  { id: "words", name: "文字" }, { id: "tag", name: "标签" }
];

/**
 * Each difficulty's own colour where they are coloured by it, 易 blue through green, gold and orange to 难 red: `mark`
 * for stars, dots, the bar and a label's ground, `ink` darker for the words to read on white, `on` for a label's word.
 */
export const CHALKLEE_DIFFICULTY_COLORS: Record<ChalkLeeDifficulty, { mark: string; ink: string; on: string }> = {
  "easy": { mark: "#0090ff", ink: "#0d74ce", on: "#ffffff" },
  "fairly-easy": { mark: "#30a46c", ink: "#218358", on: "#ffffff" },
  "medium": { mark: "#ffc53d", ink: "#ab6400", on: "#4f3422" },
  "hard": { mark: "#f76b15", ink: "#cc4e00", on: "#ffffff" },
  "very-hard": { mark: "#e5484d", ink: "#ce2c31", on: "#ffffff" }
};

/** A difficulty style kept to what can be printed; nothing for the standard ★ in the words' colour. */
export function chalkLeeDifficultyStyleSettled(style: ChalkLeeDifficultyStyle | null | undefined): ChalkLeeDifficultyStyle | undefined {
  const look = CHALKLEE_DIFFICULTY_LOOKS.some(item => item.id === style?.look) && style?.look !== "stars" ? style!.look : undefined;
  const colorBy = style?.colorBy === "level" ? "level" as const : undefined;
  // Coloured by difficulty, one colour of its own has no part.
  const color = !colorBy && style?.color && /^#[0-9a-f]{6}$/i.test(style.color) ? style.color.toLowerCase() : undefined;
  return look || color || colorBy ? { ...look ? { look } : {}, ...color ? { color } : {}, ...colorBy ? { colorBy } : {} } : undefined;
}

/** How far up the scale a difficulty is, 1 for 易 to 5 for 难; 0 for none. */
export function chalkLeeDifficultyStep(value: unknown): number {
  return CHALKLEE_DIFFICULTIES.indexOf(value as ChalkLeeDifficulty) + 1;
}

/** A colour mixed with white, `share` of it left: a bar's empty cells in its colour, as the paper draws them. */
export function chalkLeeDifficultyTint(color: string, share: number): string {
  const value = Number.parseInt(color.replace("#", ""), 16);
  return "#" + [16, 8, 0].map(shift => Math.round(255 - (255 - (value >> shift & 255)) * share).toString(16).padStart(2, "0")).join("");
}

/**
 * A question's difficulty as a paper prints it after the number when it shows difficulty, as workbooks mark their
 * questions: one ★ for 易 up to five for 难, those out of five, dots, or the word. A label prints the word alone, on its
 * colour; the bar, drawn on the paper, is written as filled and empty squares. Null for a question without one.
 */
export function printedDifficulty(value: unknown, look: ChalkLeeDifficultyLook = "stars"): string | null {
  const step = CHALKLEE_DIFFICULTIES.indexOf(value as ChalkLeeDifficulty);
  if (step < 0) return null;
  const word = CHALKLEE_DIFFICULTY_LABELS[value as ChalkLeeDifficulty];
  switch (look) {
    case "rated": return "★".repeat(step + 1) + "☆".repeat(4 - step);
    case "dots": return "●".repeat(step + 1) + "○".repeat(4 - step);
    case "meter": return "■".repeat(step + 1) + "□".repeat(4 - step);
    case "words": return `〔${word}〕`;
    case "tag": return word;
    default: return "★".repeat(step + 1);
  }
}
