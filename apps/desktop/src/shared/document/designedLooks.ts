import {
  chalkLeeDesignHeadingLevelRules, chalkLeeDesignNumberRules, chalkLeeDesignTableRules, validateChalkLeeDesign, type ChalkLeeCategoryNumbering, type ChalkLeeDesignedLook, type ChalkLeeQuestionNumbering, type ChalkLeeStyleTable, type ChalkLeeTableStyle
} from "@chalklee/format";
import { chalkLeeCurrentHeadingLevelPreset, chalkLeeWithoutHeadingColours } from "./headingPresets";
import { chalkLeeDesignedSolutionCss } from "./solutionPresets";
import { chalkLeeStyleTableWith } from "./styleEdits";

/**
 * 本文档: the looks drawn by the document's own CSS — ChalkLee AI's, or a template's — beside the ones the application
 * offers for headings, answers and numbers. One is no preset, so choosing a preset would lose it: it is put away in
 * the document as it was, whole, and offered again.
 */
export type ChalkLeeDesignedSource = { css: string | undefined; styles?: ChalkLeeStyleTable; questionNumbering?: ChalkLeeQuestionNumbering; tableStyle?: ChalkLeeTableStyle };

/** As many for one thing as a row of looks can hold; the oldest goes first. */
const KEPT_FOR_ONE = 6;
/** And as many in all: they go with the file. */
const KEPT_IN_ALL = 40;
export const CHALKLEE_DESIGNED_LOOK_NAME = "本文档";

const numberClass = (target: string) => Number(/^number\.([0-9]{1,2})$/.exec(target)?.[1] ?? 0);

/** Paper number designs saved in older files can include the parts' settings. Only take the paper's. */
const paperFields = (numbers: ChalkLeeQuestionNumbering = {}) =>
  Object.fromEntries(Object.entries(numbers).filter(([key]) => !key.startsWith("sub")));

export function withPaperNumberDesign(current: ChalkLeeQuestionNumbering | undefined, restored: ChalkLeeQuestionNumbering | undefined): ChalkLeeQuestionNumbering {
  return { ...paperFields(restored), ...Object.fromEntries(Object.entries(current ?? {}).filter(([key]) => key.startsWith("sub"))) };
}

/** The list's frame, spacing and alignment belong to the parts, not to the design of their numbers. */
function subNumberFields({ subStyle, subFontWeight, subColor }: ChalkLeeQuestionNumbering = {}) {
  return { ...subStyle ? { subStyle } : {}, ...subFontWeight ? { subFontWeight } : {}, ...subColor ? { subColor } : {} };
}

export type SubNumberChoice = NonNullable<ChalkLeeQuestionNumbering["subLook"]> | ChalkLeeDesignedLook;

export function chalkLeeSubNumbering(numbers: ChalkLeeQuestionNumbering | undefined, choice: SubNumberChoice): ChalkLeeQuestionNumbering {
  if (typeof choice === "string") return { ...numbers, subLook: choice };
  const { subStyle, subFontWeight, subColor, subLook, ...rest } = numbers ?? {};
  return { ...rest, ...subNumberFields(choice.questionNumbering), ...choice.questionNumbering?.subLook ? { subLook: choice.questionNumbering.subLook } : {} };
}

export function chalkLeeSubNumberChoice(source: ChalkLeeDesignedSource, choice: SubNumberChoice) {
  const css = chalkLeeDesignWithNumberRules(source.css, "subNumbers", typeof choice === "string" ? "" : choice.css);
  return { css, questionNumbering: chalkLeeSubNumbering(source.questionNumbering, choice) };
}

/** The settings a class's number is drawn with, beside the CSS. */
const numberFields = (numbering: ChalkLeeCategoryNumbering | undefined) => {
  const { numberLook, color, labelColor } = numbering ?? {};
  const fields = { ...numberLook ? { numberLook } : {}, ...color ? { color } : {}, ...labelColor ? { labelColor } : {} };
  return Object.keys(fields).length ? { numbering: fields } : {};
};

/** What draws `target` now where the document's own CSS does; null where one of the application's looks does. */
export function chalkLeeDesignedNow(source: ChalkLeeDesignedSource, target: string): ChalkLeeDesignedLook | null {
  if (!source.css?.trim()) return null;
  const level = Number(/^h([1-6])$/.exec(target)?.[1] ?? 0), category = numberClass(target);
  if (level) {
    if (chalkLeeCurrentHeadingLevelPreset(source.css, level)) return null;
    // Read a line a rule; one kept to screen or print names its place before its selector.
    const css = chalkLeeDesignHeadingLevelRules(chalkLeeWithoutHeadingColours(source.css), level).replace(/^(@\w+ \w+) (.*)$/gm, "$1 { $2 }");
    const look = source.styles?.paragraphs[target]?.look;
    return css ? { for: target, css, ...look && Object.keys(look).length ? { look } : {} } : null;
  }
  if (target === "solutions") { const css = chalkLeeDesignedSolutionCss(source.css); return css ? { for: target, css } : null; }
  if (target === "tables") { const css = chalkLeeDesignTableRules(source.css).own; return css ? { for: target, css, ...source.tableStyle ? { tableStyle: source.tableStyle } : {} } : null; }
  if (target === "subNumbers") {
    const { own } = chalkLeeDesignNumberRules(source.css, target);
    return own ? { for: target, css: own, questionNumbering: subNumberFields(source.questionNumbering) } : null;
  }
  if (!category) return null;
  const { own } = chalkLeeDesignNumberRules(source.css, category);
  if (!own) return null;
  return { for: target, css: own, ...numberFields(source.styles?.categories?.[String(category)]), ...category === 1 && source.questionNumbering ? { questionNumbering: paperFields(source.questionNumbering) } : {} };
}

/** Rules put into the document again may stand in another order; the look is the same. */
const lookOf = (look: ChalkLeeDesignedLook) => JSON.stringify([look.for, look.css.split("\n").sort(), look.numbering ?? {}, look.questionNumbering ?? {}, look.tableStyle ?? {}, look.look ?? {}]);
const same = (a: ChalkLeeDesignedLook, b: ChalkLeeDesignedLook) => lookOf(a) === lookOf(b);

const checked = new Map<string, boolean>();
/** A file may say anything here; CSS the paper would refuse is not offered. */
function drawable(css: string): boolean {
  let known = checked.get(css);
  if (known === undefined) {
    try { validateChalkLeeDesign(css); known = true; } catch { known = false; }
    if (checked.size > 200) checked.clear();
    checked.set(css, known);
  }
  return known;
}

/** The document's own looks for `target`: those put away, and the one in use, each by its name in the row. */
export function chalkLeeDesignedLooks(kept: readonly ChalkLeeDesignedLook[] | undefined, source: ChalkLeeDesignedSource, target: string): { id: string; name: string; look: ChalkLeeDesignedLook; current: boolean }[] {
  const now = chalkLeeDesignedNow(source, target), looks = (kept ?? []).filter(look => look.for === target && drawable(look.css));
  if (now && !looks.some(look => same(look, now))) looks.push(now);
  return looks.map((look, index) => ({ id: `document-${index + 1}`, name: looks.length > 1 ? `${CHALKLEE_DESIGNED_LOOK_NAME} ${index + 1}` : CHALKLEE_DESIGNED_LOOK_NAME, look, current: Boolean(now && same(look, now)) }));
}

/** The looks put away once others take the place of the targets' own; the same list where none of them is the document's. */
export function chalkLeeKeepingDesigned(kept: ChalkLeeDesignedLook[] | undefined, source: ChalkLeeDesignedSource, targets: readonly string[]): ChalkLeeDesignedLook[] | undefined {
  let looks = kept;
  for (const target of targets) {
    const now = chalkLeeDesignedNow(source, target);
    if (!now || looks?.some(look => same(look, now))) continue;
    const others = (looks ?? []).filter(look => look.for === target);
    const oldest = others.length >= KEPT_FOR_ONE ? others[0] : null;
    looks = [...(looks ?? []).filter(look => look !== oldest), now].slice(-KEPT_IN_ALL);
  }
  return looks;
}

const WHOLE_DOCUMENT = ["h1", "h2", "h3", "h4", "h5", "h6", "solutions", "tables", "number.1", "subNumbers"];

/**
 * The looks a template takes from a document: a kind's numbers stay behind, a kind being another number in another
 * document.
 */
export const chalkLeeDesignedLooksForTemplate = (looks: readonly ChalkLeeDesignedLook[] | undefined) => (looks ?? []).filter(look => WHOLE_DOCUMENT.includes(look.for));

/**
 * The document's own looks once it takes a template: those put away, what it is drawn with now where that is not what
 * the template it leaves gave it, and those the new template brings.
 */
export function chalkLeeDesignedLooksInTemplate(kept: ChalkLeeDesignedLook[] | undefined, source: ChalkLeeDesignedSource, previous: ChalkLeeDesignedSource | undefined, brought: ChalkLeeDesignedLook[] | undefined): ChalkLeeDesignedLook[] | undefined {
  const theirs = WHOLE_DOCUMENT.filter(target => {
    const now = chalkLeeDesignedNow(source, target), was = now && previous ? chalkLeeDesignedNow(previous, target) : null;
    return now && !(was && same(now, was));
  });
  const looks = chalkLeeKeepingDesigned(kept, source, theirs) ?? [];
  const added = (brought ?? []).filter(look => !looks.some(item => same(item, look)));
  return looks.length || added.length ? [...looks, ...added].slice(-KEPT_IN_ALL) : undefined;
}

/**
 * The styles of a document whose headings of one level take another look: a look of the document's own goes with the
 * settings it was designed with, and comes back with them; what a teacher sets over one of the application's stays.
 */
export function chalkLeeStylesForHeadingLook(source: ChalkLeeDesignedSource, level: number, designed: ChalkLeeDesignedLook | null): ChalkLeeStyleTable | undefined {
  const key = `h${level}`;
  if (!designed && !chalkLeeDesignedNow(source, key)) return source.styles;
  const before = source.styles?.paragraphs[key]?.look ?? {};
  return chalkLeeStyleTableWith(source.styles, key, { ...Object.fromEntries(Object.keys(before).map(field => [field, null])), ...designed?.look });
}

/** The document CSS with its tables drawn by `own` alone. */
export const chalkLeeDesignWithTableRules = (css: string | undefined, own: string): string => [chalkLeeDesignTableRules(css).rest.trim(), own.trim()].filter(Boolean).join("\n");

/** The document CSS with a class's numbers drawn by `own` alone. */
export function chalkLeeDesignWithNumberRules(css: string | undefined, category: number | "subNumbers", own: string): string {
  const { rest } = chalkLeeDesignNumberRules(css, category);
  if (!own && rest === (css ?? "")) return rest;
  const restored = chalkLeeDesignNumberRules(own, category).own;
  return [rest.trim(), restored].filter(Boolean).join("\n");
}
