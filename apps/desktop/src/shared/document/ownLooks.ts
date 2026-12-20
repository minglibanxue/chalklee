import {
  CHALKLEE_ORDINARY_CATEGORY, chalkLeeCategorySpacePt, chalkLeeClassStyleKey, chalkLeeCssDeclarations, chalkLeeParagraphLook, chalkLeeQuestionNumberLook, isChalkLeeNumberedCategory,
  type ChalkLeeBlockText, type ChalkLeeBoxStyle, type ChalkLeeParagraphLook, type ChalkLeeQuestionCategory, type ChalkLeeQuestionNumbering, type ChalkLeeQuestionOwnLook,
  type ChalkLeeStyleTable, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { chalkLeeClassLookIn } from "./classLooks";

type Template = { styles?: ChalkLeeStyleTable; boxStyles?: Record<string, ChalkLeeBoxStyle> };
/** What of a document a question's look depends on. */
type Paper = { styles?: ChalkLeeStyleTable; questionNumbering?: ChalkLeeQuestionNumbering; css?: string; body: ChalkLeeTextAppearance | null };
/** What can be said of the words of a block or a question. */
export const CHALKLEE_BLOCK_TEXT_FIELDS = ["fontFamilies", "fontSizePt", "fontWeight", "italic", "underline", "color", "lineHeight"] as const satisfies readonly (keyof ChalkLeeBlockText)[];
const wordsOf = (look: ChalkLeeParagraphLook) => Object.fromEntries(CHALKLEE_BLOCK_TEXT_FIELDS.flatMap(field => look[field] === undefined ? [] : [[field, look[field]]])) as ChalkLeeBlockText;
/** What a class sets for the words of its questions as a whole. */
export const chalkLeeClassWordsLook = (table: ChalkLeeStyleTable | undefined, category: ChalkLeeQuestionCategory) => wordsOf(chalkLeeParagraphLook(table, chalkLeeClassStyleKey(category)));

/** The space before a 普通题 where the paper sets none. */
export const CHALKLEE_QUESTION_SPACE_PT = 6;

/**
 * One question of a kind as a template's class draws its questions: its frame, number, space and words. All of it is
 * said, also where the class has nothing and the kind does, or the kind would show through: `null` when the kind looks
 * so already. How the number is written stays the kind's, as it counts with the rest, and so do its 题干、选项、答案、解析.
 */
export function chalkLeeOwnLookLikeClass(paper: Paper, category: ChalkLeeQuestionCategory, template: Template, from: ChalkLeeQuestionCategory): { look: ChalkLeeQuestionOwnLook; frame: { name: string; style: ChalkLeeBoxStyle } | null } {
  const taken = chalkLeeClassLookIn(template.styles, from), kind = chalkLeeClassLookIn(paper.styles, category);
  const root = chalkLeeCssDeclarations(paper.css, [":root"]);
  const plainNumber = chalkLeeQuestionNumberLook(paper.questionNumbering).color, primary = root.get("--design-primary") ?? plainNumber;
  const badge = taken.numberLook, number = taken.color ?? (badge === "slash" ? root.get("--design-secondary") ?? primary : badge ? primary : plainNumber);
  const look: ChalkLeeQuestionOwnLook = {
    ...badge || kind.numberLook ? { numberLook: badge ?? "none" } : {},
    ...taken.color || kind.color ? { color: number } : {},
    ...taken.labelColor || kind.labelColor ? { labelColor: taken.labelColor ?? (badge === "slash" ? primary : number) } : {},
    // 普通题's numbers are the paper's, with no 【】.
    ...isChalkLeeNumberedCategory(category) && (taken.brackets || kind.brackets) ? { brackets: Boolean(taken.brackets) } : {},
    ...taken.spaceBeforePt !== undefined || kind.spaceBeforePt !== undefined
      ? { spaceBeforePt: taken.spaceBeforePt ?? chalkLeeCategorySpacePt(paper.styles, CHALKLEE_ORDINARY_CATEGORY) ?? CHALKLEE_QUESTION_SPACE_PT } : {}
  };
  const words = chalkLeeClassWordsLook(template.styles, from), kindWords = chalkLeeClassWordsLook(paper.styles, category);
  const { body } = paper, plain: ChalkLeeBlockText = { fontWeight: "normal", italic: false, underline: false,
    ...body ? { fontFamilies: body.fontFamilies, fontSizePt: body.fontSizePt, color: body.color, lineHeight: body.lineHeight } : {}, ...wordsOf(chalkLeeParagraphLook(paper.styles, "body")) };
  const text = Object.fromEntries(CHALKLEE_BLOCK_TEXT_FIELDS.flatMap(field => field in words || field in kindWords ? [[field, words[field] ?? plain[field]]] : []).filter(([, value]) => value !== undefined)) as ChalkLeeBlockText;
  if (Object.keys(text).length) look.text = text;
  const style = taken.boxStyleRef ? template.boxStyles?.[taken.boxStyleRef] : undefined;
  return { look, frame: style ? { name: taken.boxStyleRef!, style } : null };
}
