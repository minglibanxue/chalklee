import { expect, it } from "vitest";
import schema from "../schema/document.schema.json";
import type { ChalkLeeBorderSide } from "./styleTable";
import type * as Format from "./types";

// The types and the schema are written by hand. Each list below names every member of a type's union, which
// TypeScript checks (a missing or extra member does not compile); the test checks the schema allows the same.

type Definition = { $ref?: string; const?: unknown; enum?: unknown[]; properties?: Record<string, Definition>; items?: Definition; oneOf?: Definition[] };
const definitions = schema.$defs as unknown as Record<string, Definition>;
const resolved = (definition: Definition): Definition => definition.$ref ? resolved(definitions[definition.$ref.slice("#/$defs/".length)]) : definition;
const alternatives = (definition: Definition): Definition[] => [definition, ...(definition.oneOf ?? []).flatMap(variant => alternatives(resolved(variant)))];

/** The values the schema allows at a path of property names, through references and alternatives; `[]` is a list's members. */
function allowed(definition: string, ...path: string[]): string[] {
  let current = [resolved({ $ref: `#/$defs/${definition}` })];
  for (const key of path) current = current.flatMap(alternatives).flatMap(node => {
    const next = key === "[]" ? node.items : node.properties?.[key];
    return next ? [resolved(next)] : [];
  });
  const values = current.flatMap(alternatives).flatMap(node => node.const !== undefined ? [node.const] : node.enum ?? []);
  return [...new Set(values.map(String))].sort();
}

/** A list of every member of the union `U`. */
const every = <U extends string>() => <const L extends readonly U[]>(values: L & ([Exclude<U, L[number]>] extends [never] ? unknown : never)) => [...values].sort();

type Attr<Node extends { attrs: unknown }, Key extends keyof Node["attrs"]> = NonNullable<Node["attrs"][Key]>;
type Defined<T> = NonNullable<T>;

it("allows in the schema exactly the values the types name", () => {
  const pairs: Array<[string[], string[]]> = [
    [allowed("textAlign"), every<Format.ChalkLeeTextAlign>()(["left", "center", "right", "justify"])],
    [allowed("shortAlign"), every<Exclude<Format.ChalkLeeTextAlign, "justify">>()(["left", "center", "right"])],
    [allowed("optionLayout"), every<Format.ChalkLeeOptionLayout>()(["auto", "inline", "one-column", "two-column", "four-column"])],
    [allowed("paragraph", "attrs", "listType"), every<Defined<Format.ChalkLeeParagraphAttrs["listType"]>>()(["bullet", "ordered"])],
    [allowed("image", "attrs", "layout"), every<Defined<Format.ChalkLeeImageAttrs["layout"]>>()(["block", "wrap-left", "wrap-right"])],
    [allowed("answerLines", "attrs", "style"), every<Attr<Format.ChalkLeeAnswerLinesNode, "style">>()(["blank"])],
    [allowed("blank", "attrs", "shape"), every<Attr<Format.ChalkLeeBlankNode, "shape">>()(["box", "circle"])],
    [allowed("mark", "type"), every<Format.ChalkLeeMark["type"]>()(["bold", "italic", "underline", "strike", "superscript", "subscript", "textStyle", "link"])],
    [allowed("mark", "attrs", "style"), every<NonNullable<NonNullable<Extract<Format.ChalkLeeMark, { type: "underline" }>["attrs"]>["style"]>>()(["wavy"])],
    [allowed("mark", "attrs", "emphasis"), every<NonNullable<Extract<Format.ChalkLeeMark, { type: "textStyle" }>["attrs"]["emphasis"]>>()(["dot"])],
    [allowed("questionNumber", "mode"), every<Format.ChalkLeeQuestionNumber["mode"]>()(["auto", "fixed", "none", "continue"])],
    [allowed("questionAttrs", "answerSpace"), every<Defined<Format.ChalkLeeQuestionAttrs["answerSpace"]>>()(["none"])],
    [allowed("questionAttrs", "difficulty"), every<Defined<Format.ChalkLeeQuestionAttrs["difficulty"]>>()(["easy", "fairly-easy", "medium", "hard", "very-hard"])],
    [allowed("regionSource", "from"), every<Format.ChalkLeeRegionSource["from"]>()(["setting", "citation", "heading", "file", "folder"])],
    [allowed("questionAnswer", "attrs", "origin"), every<Attr<Format.ChalkLeeQuestionAnswerNode, "origin">>()(["ai"])],
    [allowed("questionAnalysis", "attrs", "origin"), every<Attr<Format.ChalkLeeQuestionAnalysisNode, "origin">>()(["ai"])],
    [allowed("pageAppearance", "size"), every<Format.ChalkLeePageAppearance["size"]>()(["A4", "A3", "Letter", "slide", "custom"])],
    [allowed("pageAppearance", "orientation"), every<Format.ChalkLeePageAppearance["orientation"]>()(["portrait", "landscape"])],
    [allowed("questionStyle", "breakInside"), every<Defined<Format.ChalkLeeQuestionStyle["breakInside"]>>()(["auto", "avoid"])],
    [allowed("questionStyle", "breakBefore"), every<Defined<Format.ChalkLeeQuestionStyle["breakBefore"]>>()(["auto", "page"])],
    [allowed("boxFrame", "design"), every<Defined<Format.ChalkLeeBoxFrame["design"]>>()(["line", "ribbon", "fold", "dashed", "rail", "double", "band"])],
    [allowed("boxFrame", "labelPosition"), every<Defined<Format.ChalkLeeBoxFrame["labelPosition"]>>()(["top-left", "top-center", "left"])],
    [allowed("boxFrame", "labelStyle"), every<Defined<Format.ChalkLeeBoxFrame["labelStyle"]>>()(["plain", "filled"])],
    [allowed("boxFrame", "numberStyle"), every<Defined<Format.ChalkLeeBoxFrame["numberStyle"]>>()(["arabic", "chinese", "sub"])],
    [allowed("optionStyle", "marker"), every<Format.ChalkLeeOptionStyle["marker"]>()(["label", "circle", "square", "square-after", "none"])],
    [allowed("paragraphLook", "borderSides", "[]"), every<ChalkLeeBorderSide>()(["top", "right", "bottom", "left"])],
    [allowed("border", "style"), every<Format.ChalkLeeBorder["style"]>()(["none", "solid", "dashed", "dotted"])],
    [allowed("paint", "type"), every<Format.ChalkLeePaint["type"]>()(["solid", "image"])],
    [allowed("paint", "fit"), every<Extract<Format.ChalkLeePaint, { type: "image" }>["fit"]>()(["cover", "contain", "stretch", "tile"])],
    [allowed("headingNumbering", "style"), every<Format.ChalkLeeHeadingNumbering["style"]>()(["decimal", "chinese"])],
    [allowed("questionNumbering", "style"), every<Defined<Format.ChalkLeeQuestionNumbering["style"]>>()(["dot", "comma", "paren", "circle", "plain"])],
    [allowed("questionNumbering", "subLook"), every<Defined<Format.ChalkLeeQuestionNumbering["subLook"]>>()(["text", "disc", "rounded", "outline"])],
    [allowed("questionNumbering", "subStyle"), every<Defined<Format.ChalkLeeQuestionNumbering["subStyle"]>>()(["dot", "paren", "circle"])],
    [allowed("questionNumbering", "fontWeight"), every<Defined<Format.ChalkLeeQuestionNumbering["fontWeight"]>>()(["normal", "bold"])],
    [allowed("runningLine", "style", "fontWeight"), every<Defined<Format.ChalkLeeRunningLineStyle["fontWeight"]>>()(["normal", "bold"])],
    [allowed("runningLine", "style", "rule", "style"), every<Defined<Format.ChalkLeeRunningRule["style"]>>()(["solid", "dashed", "dotted", "double"])],
    [allowed("pageDecoration", "place"), every<Format.ChalkLeePageDecoration["place"]>()(["left", "right", "content", "page"])],
    [allowed("pageDecoration", "pages"), every<Defined<Format.ChalkLeePageDecoration["pages"]>>()(["all", "first", "rest", "odd", "even"])],
    [allowed("appearance", "tableStyle", "look"), every<Defined<Format.ChalkLeeTableStyle["look"]>>()(["grid", "threeLine", "header", "stripes", "frame"])],
    [allowed("appearance", "tableStyle", "header"), every<Defined<Format.ChalkLeeTableStyle["header"]>>()(["row", "column", "both", "none"])],
    [allowed("appearance", "answerBracket"), every<Format.ChalkLeeAnswerBracketPlace>()(["right", "beforeNumber"])],
    [allowed("appearance", "citationStyle", "look"), every<Defined<Format.ChalkLeeCitationStyle["look"]>>()(["paren", "bracket", "small", "tag", "outline"])],
    [allowed("appearance", "difficultyStyle", "look"), every<Defined<Format.ChalkLeeDifficultyStyle["look"]>>()(["stars", "rated", "dots", "meter", "words", "tag"])],
    [allowed("appearance", "difficultyStyle", "colorBy"), every<Defined<Format.ChalkLeeDifficultyStyle["colorBy"]>>()(["level"])],
    [allowed("appearance", "cover", "style", "align"), every<Defined<Format.ChalkLeeCoverStyle["align"]>>()(["center", "left"])],
    [allowed("appearance", "cover", "style", "titleWeight"), every<Defined<Format.ChalkLeeCoverStyle["titleWeight"]>>()(["normal", "bold"])],
    [allowed("appearance", "tableOfContents", "style", "leader"), every<Defined<Format.ChalkLeeTableOfContentsStyle["leader"]>>()(["dots", "line", "none"])],
    [allowed("appearance", "tableOfContents", "style", "titleAlign"), every<Defined<Format.ChalkLeeTableOfContentsStyle["titleAlign"]>>()(["center", "left"])],
    [allowed("appearance", "tableOfContents", "style", "titleLook"), every<Defined<Format.ChalkLeeTableOfContentsStyle["titleLook"]>>()(["plain", "blocks", "stack"])],
    [allowed("appearance", "tableOfContents", "style", "firstLevelLook"), every<Defined<Format.ChalkLeeTableOfContentsStyle["firstLevelLook"]>>()(["plain", "box"])],
    [allowed("provenance", "method"), every<Format.ChalkLeeProvenance["method"]>()(["manual", "import", "ai"])],
    [allowed("source", "type"), every<Format.ChalkLeeSource["type"]>()(["doc", "docx", "pdf", "markdown", "latex", "wsd", "chalklee", "other"])],
    [allowed("source", "coverage"), every<Defined<Format.ChalkLeeSource["coverage"]>>()(["whole", "partial"])],
    [allowed("sourceAnchor", "locator", "kind"), every<Format.ChalkLeeSourceAnchor["locator"]["kind"]>()(["doc", "docx", "pdf", "markdown", "latex", "wsd", "chalklee", "manual"])]
  ];
  for (const [schemaValues, typeValues] of pairs) expect(schemaValues).toEqual(typeValues);
});
