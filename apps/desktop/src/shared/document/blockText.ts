import {
  CHALKLEE_INDENTS, chalkLeeLookOver, chalkLeeParagraphLook, chalkLeeParagraphLookDeclarations, chalkLeeParagraphRules,
  type ChalkLeeBlockText, type ChalkLeeBoxText, type ChalkLeeParagraphLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import { chalkLeeIndentPatch } from "./styleEdits";

/** How the paragraphs of running text in a framed block are set; the rest is how its words are written. */
const PARAGRAPH_FIELDS = ["textAlign", "spaceBeforePt", "spaceAfterPt", ...CHALKLEE_INDENTS.flatMap(({ points, characters }) => [points, characters])] as const satisfies readonly (keyof ChalkLeeBoxText)[];
const IN_BOX = "[data-chalklee-box] > .chalklee-box-content";
/** Its running text: questions in it are set as questions are, and a table's cells as cells are. */
const BOX_PARAGRAPHS = `${IN_BOX} [data-pstyle="body"]:not(:where(.chalklee-question-object *, td *, th *))`;

/** A block's look in two: its words' and its paragraphs'. */
function split(text: ChalkLeeBoxText): { words: ChalkLeeParagraphLook; paragraphs: ChalkLeeParagraphLook } {
  const ours = new Set<string>(PARAGRAPH_FIELDS), part = (paragraph: boolean) => Object.fromEntries(Object.entries(text).filter(([field]) => ours.has(field) === paragraph));
  return { words: part(false), paragraphs: part(true) };
}

/** How a framed block's words are written, as CSS for its style: after the style's own, which may set them too. */
export function chalkLeeBlockTextCss(text: ChalkLeeBoxText | undefined): string {
  const { words, paragraphs } = split(text ?? {});
  const declarations = chalkLeeParagraphLookDeclarations(words);
  // A line under the words is the paragraphs' own: from the block round them, no word could be without it.
  const inherited = declarations.filter(declaration => !declaration.startsWith("text-decoration"));
  return [
    ...inherited.length ? [`${IN_BOX} { ${inherited.join("; ")}; }`] : [],
    ...declarations.length ? [`${IN_BOX} p { ${declarations.join("; ")}; }`] : [],
    ...chalkLeeParagraphRules(BOX_PARAGRAPHS, paragraphs),
    // The frame keeps its own room above the first paragraph and under the last.
    ...paragraphs.spaceBeforePt ? [`${BOX_PARAGRAPHS}:first-child { margin-top: 0; }`] : [],
    ...paragraphs.spaceAfterPt ? [`${BOX_PARAGRAPHS}:last-child { margin-bottom: 0; }`] : []
  ].join("\n");
}

/** The document's style sheet with 正文 written as a framed block's words are, for what reads looks from a sheet. */
export function chalkLeeStyleTableInBlock(table: ChalkLeeStyleTable | undefined, text: ChalkLeeBoxText): ChalkLeeStyleTable {
  return { version: 1, paragraphs: { body: { id: "body", name: "正文", look: chalkLeeLookOver<ChalkLeeParagraphLook>(chalkLeeParagraphLook(table, "body"), text) } } };
}

/** A block's words with part of how they are written changed; `null` takes a setting off. Undefined when none is left. */
export function chalkLeeBlockTextWith<T extends ChalkLeeBlockText>(text: T | undefined, patch: { [K in keyof T]?: T[K] | null }): T | undefined {
  const next = Object.fromEntries(Object.entries({ ...text, ...chalkLeeIndentPatch(patch) }).filter(([, value]) => value !== null && value !== undefined)) as T;
  return Object.keys(next).length ? next : undefined;
}
