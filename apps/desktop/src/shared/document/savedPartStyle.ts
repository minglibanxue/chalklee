import { sameChalkLeeValue, type ChalkLeeCategoryNumbering, type ChalkLeeDesignedLook } from "@chalklee/format";

/** A copy of one part, independent of the names and contents of the source document. */
export interface PartStyle extends ChalkLeeDesignedLook {
  /** Heading sets keep the six independent drawings, without changing the numbering sequence. */
  levels?: PartStyle[];
  colours?: string;
  preset?: string;
  category?: Pick<ChalkLeeCategoryNumbering, "numberStyle" | "brackets" | "words" | "solutionFill" | "solutionSpacePt">;
}

export interface ChalkLeeNamedPartStyle { name: string; style: PartStyle }
export interface SavedPartStyle extends ChalkLeeNamedPartStyle { id: string; savedAt: string }

/** Classes share badge styles. A CSS drawing can name a specific class, and stays with that class. */
export function partStyleGroup(style: PartStyle) {
  return style.for.startsWith("number.") && style.for !== "number.1" ? "classNumbers" : style.for;
}

export function samePartStyle(left: PartStyle, right: PartStyle) {
  // Without class selectors the drawing can be reused under a different question category.
  const comparable = (style: PartStyle) => style.css ? style : { ...style, for: partStyleGroup(style) };
  return sameChalkLeeValue(comparable(left), comparable(right));
}
