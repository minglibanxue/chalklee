/**
 * How a question is answered, as documents before ChalkLee 0.4 and converters on their way to a
 * paper say it. Documents now name a question's type as teachers do (`typeName`) and write no kind.
 */
export const CHALKLEE_QUESTION_KINDS = ["choice", "single-choice", "multiple-choice", "true-false", "fill-blank", "free-response", "writing"] as const;
export const CHALKLEE_GROUP_KINDS = ["composite", "reading", "cloze", "grammar-fill", "sentence-restoration", "matching"] as const;
export type ChalkLeeQuestionKind = typeof CHALKLEE_QUESTION_KINDS[number];
export type ChalkLeeGroupKind = typeof CHALKLEE_GROUP_KINDS[number];

const GROUP_ALIASES: Record<string, ChalkLeeGroupKind> = {
  "reading": "reading", "reading-choice": "reading",
  "cloze": "cloze", "cloze-choice": "cloze",
  "grammar-fill": "grammar-fill", "grammarfill": "grammar-fill", "grammar-fill-slot": "grammar-fill",
  "sentence-restoration": "sentence-restoration", "sentencerestoration": "sentence-restoration", "restoration": "sentence-restoration",
  "matching": "matching", "informationmatching": "matching", "information-matching": "matching"
};

const QUESTION_ALIASES: Record<string, ChalkLeeQuestionKind> = {
  "choice": "choice", "single-choice": "single-choice", "multiple-choice": "multiple-choice",
  "true-false": "true-false", "truefalse": "true-false", "judge": "true-false",
  "fill-blank": "fill-blank", "blank": "fill-blank", "fill": "fill-blank", "grammar-fill-slot": "fill-blank",
  "writing": "writing", "essay": "writing", "composition": "writing",
  "free-response": "free-response", "solution": "free-response", "proof": "free-response", "calculation": "free-response",
  // Items answered by picking one of a passage's or a matching table's choices.
  "reading-choice": "single-choice", "cloze-choice": "single-choice", "matching-item": "single-choice",
  "sentence-restoration-slot": "single-choice", "restoration-slot": "single-choice"
};

/**
 * The canonical kind for any spelling a document may carry: earlier names such as
 * `general.single-choice`, `english.matching` or `grammarFill`, or a converter's short
 * `blank` and `solution`. An unknown question kind is told by its structure.
 */
export function canonicalChalkLeeKind(kind: unknown, group: true): ChalkLeeGroupKind;
export function canonicalChalkLeeKind(kind: unknown, group: false, structure?: { options?: boolean; blanks?: boolean }): ChalkLeeQuestionKind;
export function canonicalChalkLeeKind(kind: unknown, group: boolean, structure?: { options?: boolean; blanks?: boolean }): ChalkLeeQuestionKind | ChalkLeeGroupKind;
export function canonicalChalkLeeKind(kind: unknown, group: boolean, structure: { options?: boolean; blanks?: boolean } = {}): ChalkLeeQuestionKind | ChalkLeeGroupKind {
  const value = String(kind ?? "").trim().replace(/^(?:general|english|math|chinese|physics|chemistry|group)\./i, "").replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
  if (group) return (CHALKLEE_GROUP_KINDS as readonly string[]).includes(value) ? value as ChalkLeeGroupKind : GROUP_ALIASES[value] ?? GROUP_ALIASES[value.replace(/-/g, "")] ?? "composite";
  return QUESTION_ALIASES[value] ?? (structure.options ? "choice" : structure.blanks ? "fill-blank" : "free-response");
}


/**
 * Converters' blocks in the one vocabulary, however the model spelled a kind: every question and group gets one,
 * told by its structure where none was written. The document a conversion makes keeps none (see `typeName`).
 */
export function canonicalChalkLeeKinds<T>(value: T): T {
  if (Array.isArray(value)) return value.map(item => canonicalChalkLeeKinds(item)) as T;
  if (!value || typeof value !== "object") return value;
  const node = value as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
  const content = Array.isArray(node.content) ? canonicalChalkLeeKinds(node.content) : node.content;
  if (node.type !== "question" && node.type !== "questionGroup") return (content === node.content ? node : { ...node, content }) as T;
  const options = (content ?? []).some(child => (child as { type?: string; content?: unknown[] })?.type === "optionGroup" && Boolean((child as { content?: unknown[] }).content?.length));
  const blanks = JSON.stringify(content ?? []).includes('"type":"blank"');
  return { ...node, attrs: { ...node.attrs, kind: canonicalChalkLeeKind(node.attrs?.kind, node.type === "questionGroup", { options, blanks }) }, content } as T;
}

/**
 * A question's difficulty, easiest first. The values keep what older documents meant by
 * `easy`, `medium` and `hard`; `fairly-easy` and `very-hard` came later.
 */
export const CHALKLEE_DIFFICULTIES = ["easy", "fairly-easy", "medium", "hard", "very-hard"] as const;
export type ChalkLeeDifficulty = typeof CHALKLEE_DIFFICULTIES[number];
export const CHALKLEE_DIFFICULTY_LABELS: Record<ChalkLeeDifficulty, string> = { "easy": "易", "fairly-easy": "较易", "medium": "中档", "hard": "较难", "very-hard": "难" };
export const isChalkLeeDifficulty = (value: unknown): value is ChalkLeeDifficulty => (CHALKLEE_DIFFICULTIES as readonly unknown[]).includes(value);
