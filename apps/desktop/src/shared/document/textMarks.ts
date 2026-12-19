/**
 * Marks by what they say. A printed 波浪线 or 着重号 is something a question asks about (“加点的词语”“画波浪线的句子”), as an
 * underline is, where a font, a size or a colour is only how the words look.
 */
type Mark = { type?: string; attrs?: Record<string, unknown> | null };

const MEANING = new Set(["bold", "italic", "underline", "strike", "superscript", "subscript"]);

export const chalkLeeIsWavy = (mark: Mark | null | undefined): boolean => mark?.type === "underline" && mark.attrs?.style === "wavy";
export const chalkLeeIsDotted = (mark: Mark | null | undefined): boolean => mark?.type === "textStyle" && mark.attrs?.emphasis === "dot";

/** What words carry besides their look, in one order, for telling whether two pieces of text say the same. */
export const chalkLeeMarkMeanings = (marks: readonly Mark[] | null | undefined): string[] => (marks ?? []).flatMap(mark =>
  chalkLeeIsWavy(mark) ? ["underline-wavy"] : chalkLeeIsDotted(mark) ? ["emphasis"] : MEANING.has(mark.type ?? "") ? [mark.type!] : []).sort();

/** Marks with the font, size and colours off, the dots under the words kept. */
export const chalkLeeMarksWithoutFont = <M extends Mark>(marks: readonly M[]): M[] => marks.flatMap(mark =>
  mark.type !== "textStyle" ? [mark] : chalkLeeIsDotted(mark) ? [{ ...mark, attrs: { emphasis: "dot" } }] : []);

/** Marks with one more over them: a second setting of the same words joins the first, as dots do a colour. */
export function chalkLeeMarksWith<M extends Mark>(marks: readonly M[], added: M): M[] {
  const at = marks.findIndex(mark => mark.type === added.type);
  if (at < 0) return [...marks, added];
  return added.attrs ? marks.map((mark, index) => index === at ? { ...mark, attrs: { ...mark.attrs, ...added.attrs } } : mark) : [...marks];
}

/** How the two are drawn, on the paper and wherever else a question is shown. */
export const CHALKLEE_WAVY_STYLE = "text-decoration: underline wavy; text-decoration-thickness: .06em; text-underline-offset: .16em";
export const CHALKLEE_DOTS_STYLE = "text-emphasis: filled dot; text-emphasis-position: under right";
