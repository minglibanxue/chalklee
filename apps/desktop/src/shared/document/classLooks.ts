import {
  CHALKLEE_CATEGORY_LIMIT, chalkLeeCategoryEnsured, chalkLeeCategoryName, chalkLeeCategoryNamed, chalkLeeCategoryNumberingWith, chalkLeeCategoryStyleKey, chalkLeeClassSpacePt, chalkLeeStyleTableCategories, chalkLeeStyleTableIsEmpty, isChalkLeeCategory, isChalkLeeNumberedCategory, isChalkLeeOrdinaryApart, sameChalkLeeValue,
  type ChalkLeeBoxStyle, type ChalkLeeCategoryNumbering, type ChalkLeeDocument, type ChalkLeeParagraphStyle, type ChalkLeeStyleTable
} from "@chalklee/format";
import { chalkLeeClassSolutionPreset, chalkLeeDesignWithClassSolutionPreset } from "./solutionPresets";
import { CHALKLEE_COMMON_QUESTION_KINDS, chalkLeeClassStyleForKind, chalkLeeClassStyles, chalkLeeClassWords, chalkLeeKindsOfQuestion } from "./blockKinds";

/**
 * A template's looks for questions — 一类, 二类, 三类 — given to the kinds a document has: each kind (例题, 典例, 跟踪训练)
 * finds its look by its name, so its questions keep what they are called, what they print before their numbers and how
 * they count, and only look as the template draws them.
 */

/** What a class's look is made of, apart from what its questions are called and print before their numbers. */
const LOOK_FIELDS = ["color", "labelColor", "brackets", "numberLook", "words", "solutionFill", "solutionSpacePt", "groundScope", "boxStyleRef", "spaceBeforePt"] as const;
type ClassLook = Pick<ChalkLeeCategoryNumbering, typeof LOOK_FIELDS[number] | "numberStyle">;

export function chalkLeeClassLook(entry: ChalkLeeCategoryNumbering | undefined): ClassLook {
  const look: Record<string, unknown> = {};
  for (const field of LOOK_FIELDS) if (entry?.[field] !== undefined) look[field] = entry[field];
  // 变式1-1 counts on from the question before it: that is what the kind is, not how it is drawn.
  if (entry?.numberStyle && entry.numberStyle !== "sub") look.numberStyle = entry.numberStyle;
  return look as ClassLook;
}

/**
 * What a class's look is made of, in its table. 一类's 题间距 is the paper's, which the rest follow: in its look is only
 * what 普通题 has apart from it. Its numbers are the paper's, written its way with no 【】.
 */
export function chalkLeeClassLookIn(table: ChalkLeeStyleTable | undefined, category: number): ClassLook {
  const look = chalkLeeClassLook(table?.categories?.[String(category)]);
  if (isChalkLeeNumberedCategory(category)) return look;
  const { boxStyleRef, color, labelColor, numberLook, words, solutionFill, solutionSpacePt, groundScope } = look, spaceBeforePt = chalkLeeClassSpacePt(table, category);
  return { ...boxStyleRef !== undefined ? { boxStyleRef } : {}, ...color !== undefined ? { color } : {}, ...labelColor !== undefined ? { labelColor } : {},
    ...numberLook !== undefined ? { numberLook } : {}, ...words !== undefined ? { words } : {}, ...solutionFill !== undefined ? { solutionFill } : {}, ...solutionSpacePt !== undefined ? { solutionSpacePt } : {}, ...groundScope !== undefined ? { groundScope } : {}, ...spaceBeforePt !== null ? { spaceBeforePt } : {} };
}

/** A class's numbering less what the template it was in gave it: that goes with the template, what the teacher set stays. */
function withoutLookOf(entry: ChalkLeeCategoryNumbering | undefined, given: ChalkLeeCategoryNumbering | undefined): ChalkLeeCategoryNumbering {
  const look = chalkLeeClassLook(given) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(entry ?? {}).filter(([field, value]) => !(field in look) || !sameChalkLeeValue(value, look[field]))) as ChalkLeeCategoryNumbering;
}

/** What stays the document's of a kind whatever its look. */
function classOwn(entry: ChalkLeeCategoryNumbering | undefined): ChalkLeeCategoryNumbering {
  const { kind, label, numberStyle } = entry ?? {};
  return { ...kind !== undefined ? { kind } : {}, ...label !== undefined ? { label } : {}, ...numberStyle === "sub" ? { numberStyle } : {} };
}

/**
 * A table of what a template's classes are called, print and count by, without their looks: what a document made from
 * the template starts with, so a question its words begin with is of the class the template says.
 */
export function chalkLeeClassNames(table: ChalkLeeStyleTable | undefined): ChalkLeeStyleTable | undefined {
  const categories = Object.fromEntries(chalkLeeClassStyles(table).map(category => [String(category), classOwn(table!.categories![String(category)])]));
  return Object.keys(categories).length ? { version: 1, paragraphs: {}, categories } : undefined;
}

/**
 * A table with only the names it gives — what its kinds of question are called and print, what a 说明 is called — and no
 * look at all: what stays the document's when it goes back to its template.
 */
export function chalkLeeStyleNames(table: ChalkLeeStyleTable | undefined): ChalkLeeStyleTable | undefined {
  if (!table) return table;
  const { categories, paragraphs, lists: _lists, strong: _strong, ...rest } = table;
  const named = Object.fromEntries(Object.entries(categories ?? {}).flatMap(([key, entry]) => {
    if (!/^[0-9]+$/.test(key)) return [[key, entry]];
    const own = classOwn(entry);
    return Object.keys(own).length || Number(key) > 3 ? [[key, own]] : [];
  }));
  const roles = Object.fromEntries(Object.entries(paragraphs ?? {}).flatMap(([key, style]) =>
    key.startsWith("role.") && style.name?.trim() ? [[key, { ...style, look: {} }]] : []));
  const names: ChalkLeeStyleTable = { ...rest, paragraphs: roles, ...Object.keys(named).length ? { categories: named } : {} };
  return chalkLeeStyleTableIsEmpty(names) ? undefined : names;
}

/** The styles of a class's parts, 题干 and the rest, by part. */
export function chalkLeeClassParagraphs(table: ChalkLeeStyleTable | undefined, category: number): Record<string, ChalkLeeParagraphStyle> {
  return Object.fromEntries(Object.entries(table?.paragraphs ?? {}).flatMap(([key, style]) => {
    const found = chalkLeeCategoryStyleKey(key);
    return found?.category === category ? [[found.region, style]] : [];
  }));
}
const paragraphsAs = (parts: Record<string, ChalkLeeParagraphStyle>, category: number) =>
  Object.fromEntries(Object.entries(parts).map(([part, style]) => { const key = `q.${category}${part ? `.${part}` : ""}`; return [key, { ...style, id: key }]; }));
const withoutClassParagraphs = (table: ChalkLeeStyleTable | undefined) =>
  Object.fromEntries(Object.entries(table?.paragraphs ?? {}).filter(([key]) => chalkLeeCategoryStyleKey(key) === null));

type ClassFrames = { left?: Record<string, unknown>; right?: Record<string, unknown> };
/**
 * What a class looks as: its number, frame, spacing and the words of its parts. As `ordinary` would take it, without how
 * its numbers are written, 普通题's being the paper's.
 */
function wholeClassLook(table: ChalkLeeStyleTable | undefined, category: number, styles?: Record<string, unknown>, ordinary = false) {
  const { boxStyleRef, numberStyle, brackets, ...look } = chalkLeeClassLookIn(table, category);
  const rest = ordinary ? look : { ...look, ...numberStyle !== undefined ? { numberStyle } : {}, ...brackets !== undefined ? { brackets } : {} };
  return { ...rest, frame: boxStyleRef ? styles?.[boxStyleRef] ?? boxStyleRef : null,
    parts: Object.fromEntries(Object.entries(chalkLeeClassParagraphs(table, category)).map(([part, style]) => [part, style.look]).filter(([, value]) => Object.keys(value as object).length)) };
}

/** Whether two classes, each in its own table, look the same: their numbers, frames, spacing and parts. */
export function chalkLeeSameClassLook(left: ChalkLeeStyleTable | undefined, one: number, right: ChalkLeeStyleTable | undefined, other: number, frames?: ClassFrames): boolean {
  return sameChalkLeeValue(wholeClassLook(left, one, frames?.left), wholeClassLook(right, other, frames?.right));
}

/**
 * The settings two classes' looks differ in: `frame`, counting as one, `numberLook`, and a part's by the part,
 * `stem.fontSizePt`, the whole question's `.fontSizePt`. The fewer, the likelier `one` was made from the other.
 */
export function chalkLeeClassLookChanges(left: ChalkLeeStyleTable | undefined, one: number, right: ChalkLeeStyleTable | undefined, other: number, frames?: ClassFrames): string[] {
  const settings = (table: ChalkLeeStyleTable | undefined, category: number, styles?: Record<string, unknown>) => {
    const { parts, ...rest } = wholeClassLook(table, category, styles, !isChalkLeeNumberedCategory(one));
    return new Map<string, unknown>([...Object.entries(rest), ...Object.entries(parts).flatMap(([part, look]) => Object.entries(look as object).map(([key, value]) => [`${part}.${key}`, value] as const))]);
  };
  const mine = settings(left, one, frames?.left), theirs = settings(right, other, frames?.right);
  return [...new Set([...mine.keys(), ...theirs.keys()])].filter(key => !sameChalkLeeValue(mine.get(key), theirs.get(key)));
}

/** The classes a document's questions are of. */
export function chalkLeeUsedClasses(document: Pick<ChalkLeeDocument, "content">): Set<number> {
  const used = new Set<number>();
  type Walked = { attrs?: Record<string, unknown>; content?: Walked[] };
  const visit = (nodes: Walked[] | undefined) => nodes?.forEach(node => { if (isChalkLeeCategory(node.attrs?.category)) used.add(node.attrs.category); visit(node.content); });
  visit(document.content.content as Walked[]);
  return used;
}

const CLASS_SELECTOR = /\[data-chalklee-category=(["'])([0-9]+)\1\]/g;
const SOLUTIONS = /\/\* chalklee-solutions-class-([0-9]+): ([a-z-]+) \*\/\n?([\s\S]*?)\/\* end chalklee-solutions-class-\1 \*\/\n?/g;

/**
 * CSS written for one table's classes as another's: each class's rules on the classes that take its look, those no
 * class takes on none. The blocks marking how a class's answers are labelled are written once for each.
 */
export function chalkLeeClassCss(css: string, to: (category: number) => readonly number[]): string {
  const only = (text: string, from: number, target: number) => text.replace(CLASS_SELECTOR, (found, _quote, of: string) => Number(of) === from ? `[data-chalklee-category="${target}"]` : found);
  const blocks = new Map<number, string>();
  const rest = css.replace(SOLUTIONS, (_block, of: string, preset: string, body: string) => {
    for (const target of to(Number(of))) blocks.set(target, `/* chalklee-solutions-class-${target}: ${preset} */\n${only(body, Number(of), target)}/* end chalklee-solutions-class-${target} */`);
    return "";
  }).replace(CLASS_SELECTOR, (found, _quote, of: string) => {
    const targets = to(Number(of));
    if (targets.length === 1 && targets[0] === Number(of)) return found;
    const written = targets.map(target => `[data-chalklee-category="${target}"]`);
    return written.length > 1 ? `:is(${written.join(", ")})` : written[0] ?? `[data-chalklee-category="none"]`;
  });
  if (!blocks.size) return rest;
  return [rest.trimEnd(), ...blocks.values()].filter(Boolean).join("\n");
}

export type ChalkLeeClassed = { table: ChalkLeeStyleTable | undefined; css: string };

/**
 * Class `category` drawn as class `from` of `source` is — its number, frame, spacing, parts and how its answers are
 * labelled — while what it is called, prints and counts by stay. `from` 1 is the ordinary question's look. 普通题 drawn as
 * another has its words and spacing apart from those the rest start from, which stay as they are.
 */
export function chalkLeeWithClassLook(own: ChalkLeeClassed, category: number, source: ChalkLeeClassed, from: number): ChalkLeeClassed {
  const entry = own.table?.categories?.[String(category)];
  const { appliesTo } = entry ?? {};
  const look = structuredClone(chalkLeeClassLookIn(source.table, from));
  const next: ChalkLeeCategoryNumbering = isChalkLeeNumberedCategory(category)
    ? { ...classOwn(entry), ...look, ...appliesTo ? { appliesTo } : {}, ...entry?.numberStyle === "sub" ? { numberStyle: "sub" } : {} }
    : ordinaryAs(entry, look, isChalkLeeNumberedCategory(from) || isChalkLeeOrdinaryApart(source.table));
  const base = own.table ?? { version: 1 as const, paragraphs: {} };
  const paragraphs = Object.fromEntries(Object.entries(base.paragraphs ?? {}).filter(([key]) => chalkLeeCategoryStyleKey(key)?.category !== category));
  Object.assign(paragraphs, paragraphsAs(structuredClone(chalkLeeClassParagraphs(source.table, from)), category));
  const categories = { ...base.categories };
  if (Object.keys(next).length || category > 3) categories[String(category)] = next;
  else delete categories[String(category)];
  const { categories: _categories, ...rest } = base;
  const table: ChalkLeeStyleTable = { ...rest, paragraphs, ...Object.keys(categories).length ? { categories } : {} };
  let css = own.css;
  if (source.css === own.css && from !== category) css = chalkLeeClassCss(css, item => item === category ? [] : item === from ? [from, category] : [item]);
  else {
    const preset = chalkLeeClassSolutionPreset(source.css, from);
    css = chalkLeeDesignWithClassSolutionPreset(own.css, category, preset === "document" ? null : preset);
  }
  return { table: chalkLeeStyleTableIsEmpty(table) ? undefined : table, css };
}

/** 普通题's entry with a look: its numbers and frame, and its spacing where that is its own; the paper's spacing stays. */
function ordinaryAs(entry: ChalkLeeCategoryNumbering | undefined, look: ClassLook, apart: boolean): ChalkLeeCategoryNumbering {
  const { spaceBeforePt, numberStyle: _written, brackets: _brackets, ...drawn } = look;
  return { ...entry?.spaceBeforePt !== undefined ? { spaceBeforePt: entry.spaceBeforePt } : {}, ...drawn, ...apart ? { apart: spaceBeforePt !== undefined ? { spaceBeforePt } : {} } : {} };
}

/**
 * The kind of question a name says, as the document has it, or one added to it by that name, printing it before its
 * numbers and looking as the class for such a name does: 跟踪训练 as 练习. `counts`, one added counts as its kind commonly
 * does: 变式1-1 on from the question before it. Null when the name cannot be one, or a document has no more places.
 */
export function chalkLeeQuestionKindEnsured(own: ChalkLeeClassed, name: string, taken: Iterable<number>, counts = false): (ChalkLeeClassed & { category: number }) | null {
  const used = [...taken];
  const known = chalkLeeCategoryNamed(own.table, name, used);
  const ensured = chalkLeeCategoryEnsured(own.table, name, used);
  if (!ensured) return null;
  const { category } = ensured;
  if (known !== null) return { table: ensured.table, css: own.css, category };
  const called = chalkLeeCategoryName(ensured.table, category), from = chalkLeeClassStyleForKind(own.table, called);
  const numberStyle = counts ? CHALKLEE_COMMON_QUESTION_KINDS.find(kind => kind.name === called)?.numberStyle : undefined;
  const added = { table: numberStyle ? chalkLeeCategoryNumberingWith(ensured.table, category, { numberStyle }) : ensured.table, css: own.css };
  return { ...from === null ? added : chalkLeeWithClassLook(added, category, added, from), category };
}

export type ChalkLeeClassesTaken = { table: ChalkLeeStyleTable | undefined; css(css: string): string };

/**
 * The document's classes in a template's looks. `own` is the document's table, `taken` the template's, `previous` that
 * of the template the document was in; `replaces` when the template has styles for every paragraph, so a kind it has a
 * look for takes all of it, and not only what a template of frames alone sets over what the kind had.
 */
export function chalkLeeTakeClasses(document: ChalkLeeDocument, own: ChalkLeeStyleTable | undefined, taken: ChalkLeeStyleTable | undefined, previous: ChalkLeeStyleTable | undefined, replaces: boolean): ChalkLeeClassesTaken {
  const used = chalkLeeUsedClasses(document);
  const name = (category: number) => chalkLeeCategoryName(own, category);
  /** What the last template has for a kind of the document. */
  const before = (category: number) => { const from = chalkLeeClassStyleForKind(previous, name(category)); return from === null ? undefined : previous?.categories?.[String(from)]; };
  const listed = chalkLeeKindsOfQuestion(own, used).filter(isChalkLeeNumberedCategory)
    // A kind no question is of, that only the last template brought, goes with it.
    .filter(category => category <= 3 || used.has(category) || !chalkLeeClassStyles(previous).some(given => chalkLeeCategoryName(previous, given) === name(category)
      && sameChalkLeeValue(classOwn(previous?.categories?.[String(given)]).label, classOwn(own?.categories?.[String(category)]).label)));
  const given = new Map<number, number[]>();
  const categories: Record<string, ChalkLeeCategoryNumbering> = {};
  const paragraphs: Record<string, ChalkLeeParagraphStyle> = replaces ? withoutClassParagraphs(taken) : withoutClassParagraphs(own);
  const names = new Set(listed.filter(category => used.has(category) || own?.categories?.[String(category)]).map(name));
  // 普通题 drawn as another of the last template's styles is 一类 again, as every kind finds its style anew.
  const mine = isChalkLeeOrdinaryApart(own) ? ordinaryAs(own?.categories?.["1"], {}, false) : own?.categories?.["1"];
  const ordinary = replaces ? taken?.categories?.["1"] ?? mine : { ...withoutLookOf(mine, previous?.categories?.["1"]), ...taken?.categories?.["1"] };
  if (ordinary && Object.keys(ordinary).length) categories["1"] = structuredClone(ordinary);
  Object.assign(paragraphs, paragraphsAs(structuredClone(chalkLeeClassParagraphs(taken, 1)), 1));
  given.set(1, [1]);
  const take = (category: number, from: number, entry: ChalkLeeCategoryNumbering) => {
    const { appliesTo } = taken!.categories![String(from)]!;
    const next = { ...entry, ...structuredClone(appliesTo ? { appliesTo } : {}) };
    if (Object.keys(next).length || category > 3) categories[String(category)] = next;
    given.set(from, [...given.get(from) ?? [], category]);
    if (replaces) Object.assign(paragraphs, paragraphsAs(structuredClone(chalkLeeClassParagraphs(taken, from)), category));
    else Object.assign(paragraphs, paragraphsAs(chalkLeeClassParagraphs(own, category), category));
  };
  for (const category of listed) {
    const entry = own?.categories?.[String(category)];
    const from = chalkLeeClassStyleForKind(taken, name(category));
    if (from === null) {
      // A look the last template gave is that template's and goes with it; one the teacher gave stays.
      const last = chalkLeeClassStyleForKind(previous, name(category));
      const borrowed = last !== null && taken !== undefined && chalkLeeSameClassLook(own, category, previous, last);
      const kept = borrowed ? classOwn(entry) : entry;
      if (kept && (Object.keys(kept).length || category > 3)) categories[String(category)] = structuredClone(kept);
      if (!borrowed) Object.assign(paragraphs, paragraphsAs(chalkLeeClassParagraphs(own, category), category));
      continue;
    }
    const look = taken!.categories![String(from)]!;
    // 例题 and 练习 no question is of yet, and nobody named, are called and counted as the template has them.
    const blank = !entry && !used.has(category) && !names.has(chalkLeeCategoryName(taken, from));
    if (blank) names.add(chalkLeeCategoryName(taken, from));
    const { appliesTo: _appliesTo, ...whole } = structuredClone(look);
    take(category, from, blank ? whole : { ...replaces ? {} : withoutLookOf(entry, before(category)), ...classOwn(entry), ...chalkLeeClassLook(look), ...entry?.numberStyle === "sub" ? { numberStyle: "sub" } : {} });
  }
  // What the template has and the document has nothing of is offered in it.
  for (const from of chalkLeeClassStyles(taken)) {
    const called = chalkLeeCategoryName(taken, from);
    if (given.has(from) || [...names, ...listed.map(name)].includes(called)) continue;
    const at = !listed.includes(from) && !categories[String(from)] ? from
      : Array.from({ length: CHALKLEE_CATEGORY_LIMIT - 3 }, (_, index) => index + 4).find(category => !listed.includes(category) && !categories[String(category)]);
    if (at === undefined) continue;
    names.add(called);
    const { appliesTo: _appliesTo, ...whole } = structuredClone(taken!.categories![String(from)]!);
    const entry = at === from ? whole : { ...whole, kind: whole.kind ?? called, label: whole.label ?? (from === 2 ? "例" : from === 3 ? "练习" : "") };
    take(at, from, entry);
  }
  const base = replaces ? taken : own;
  // What a later version keeps beside the numbered classes stays with the table it came in.
  for (const [key, entry] of Object.entries(base?.categories ?? {})) if (!/^[0-9]+$/.test(key) && entry) categories[key] = structuredClone(entry);
  const { categories: _categories, ...rest } = base ?? { version: 1 as const, paragraphs: {} };
  const table: ChalkLeeStyleTable = { ...rest, paragraphs, ...Object.keys(categories).length ? { categories } : {} };
  return { table: chalkLeeStyleTableIsEmpty(table) ? undefined : table, css: css => chalkLeeClassCss(css, category => category === 1 ? [1] : given.get(category) ?? []) };
}

/**
 * The document's classes as a template's: what `parent` — the template it is in, in the document's colours — has stays,
 * used or not. A kind looking as one of its classes do is one more name that class is for; one with a look of its own
 * is a class of its own, or the new look of the class of its very name, whose prefix it brings too.
 */
export function chalkLeeClassesForTemplate(document: ChalkLeeDocument, own: ChalkLeeStyleTable | undefined, parent: ChalkLeeStyleTable | undefined,
  frames: { own?: Record<string, unknown>; parent?: Record<string, unknown> }): { table: ChalkLeeStyleTable | undefined; css(css: string): string; taken: Set<number> } {
  const used = chalkLeeUsedClasses(document);
  const rows = chalkLeeClassStyles(parent);
  if (!rows.length) return { table: own, css: css => css, taken: new Set() };
  const categories: Record<string, ChalkLeeCategoryNumbering> = structuredClone(parent!.categories!);
  if (own?.categories?.["1"]) categories["1"] = structuredClone(own.categories["1"]);
  else delete categories["1"];
  const paragraphs = { ...withoutClassParagraphs(own), ...paragraphsAs(structuredClone(chalkLeeClassParagraphs(own, 1)), 1) };
  for (const row of rows) Object.assign(paragraphs, paragraphsAs(structuredClone(chalkLeeClassParagraphs(parent, row)), row));
  const from = new Map<number, number[]>([[1, [1]]]);
  // The parent's classes whose look the document's own table now gives: their frames are the document's.
  const taken = new Set<number>();
  for (const category of chalkLeeKindsOfQuestion(own, used).filter(isChalkLeeNumberedCategory)) {
    const entry = own?.categories?.[String(category)];
    if (!entry && !used.has(category)) continue;
    const name = chalkLeeCategoryName(own, category);
    const named = rows.find(row => chalkLeeCategoryName(parent, row) === name);
    const matched = chalkLeeClassStyleForKind(parent, name);
    const same = (row: number) => chalkLeeSameClassLook(own, category, parent, row, { left: frames.own, right: frames.parent });
    const like = named === undefined ? [...matched === null ? [] : [matched], ...rows].find(same) : undefined;
    if (like !== undefined) {
      if (like !== matched) categories[String(like)]!.appliesTo = [...new Set([...chalkLeeAppliesTo(parent, like), name])];
      from.set(category, [...from.get(category) ?? [], like]);
      continue;
    }
    const at = named ?? (categories[String(category)] ? Array.from({ length: CHALKLEE_CATEGORY_LIMIT - 1 }, (_, index) => index + 2).find(free => !categories[String(free)]) : category);
    if (at === undefined) continue;
    if (named === undefined || !same(named)) taken.add(at);
    const { appliesTo: _appliesTo, ...rest } = structuredClone(entry ?? {});
    const words = named !== undefined ? parent?.categories?.[String(named)]?.appliesTo : undefined;
    categories[String(at)] = { ...rest, ...at === category || rest.kind ? {} : { kind: name }, ...words ? { appliesTo: words } : {} };
    for (const part of Object.keys(chalkLeeClassParagraphs({ version: 1, paragraphs }, at))) delete paragraphs[`q.${at}${part ? `.${part}` : ""}`];
    Object.assign(paragraphs, paragraphsAs(structuredClone(chalkLeeClassParagraphs(own, category)), at));
    from.set(category, [...from.get(category) ?? [], at]);
  }
  const { categories: _categories, ...rest } = own ?? { version: 1 as const, paragraphs: {} };
  const table: ChalkLeeStyleTable = { ...rest, paragraphs, categories };
  return { table: chalkLeeStyleTableIsEmpty(table) ? undefined : table, css: css => chalkLeeClassCss(css, category => category === 1 ? [1] : [...new Set(from.get(category) ?? [])]), taken };
}

/** The words written for a class of a table, or the common ones it goes by, so adding a name to them keeps those. */
function chalkLeeAppliesTo(table: ChalkLeeStyleTable | undefined, category: number): readonly string[] {
  return chalkLeeClassWords(table, category).words;
}

type Framed = ChalkLeeClassed & { boxStyles: Record<string, ChalkLeeBoxStyle> };
/** A kind drawn as a template's class, its frame coming with it, under a name of its own where the document has another by that name. */
export function chalkLeeWithFramedClassLook(own: Framed, category: number, source: Framed, from: number): Framed {
  const next = chalkLeeWithClassLook(own, category, source, from);
  const ref = next.table?.categories?.[String(category)]?.boxStyleRef, frame = ref ? source.boxStyles[ref] : undefined;
  if (!ref || !frame) return { ...next, boxStyles: own.boxStyles };
  let key = ref;
  for (let index = 2; own.boxStyles[key] && !sameChalkLeeValue(own.boxStyles[key], frame); index += 1) key = `${ref}.${index}`;
  return {
    css: next.css, table: key === ref ? next.table : chalkLeeCategoryNumberingWith(next.table, category, { boxStyleRef: key }),
    boxStyles: own.boxStyles[key] ? own.boxStyles : { ...own.boxStyles, [key]: structuredClone(frame) }
  };
}

const CLASS_STYLE_NAMES = ["一类", "二类", "三类"];
/** What a template's class of question is called by its place: 一类, 二类, 三类, and those added after them by their names. */
export const chalkLeeClassStyleName = (styles: ChalkLeeStyleTable | undefined, category: number) => CLASS_STYLE_NAMES[category - 1] ?? chalkLeeCategoryName(styles, category);

/** The template's class a kind of question looks most like, its own by name first, and the settings it was changed in since. */
export function chalkLeeClassStyleOf(own: Framed, category: number, template: Framed, name = chalkLeeCategoryName(own.table, category)): { from: number; changes: string[] } {
  const frames = { left: own.boxStyles, right: template.boxStyles };
  const labels = (css: string, kind: number) => { const look = chalkLeeClassSolutionPreset(css, kind); return look === null ? "custom" : look === "document" ? look : look.id; };
  const called = isChalkLeeNumberedCategory(category) ? chalkLeeClassStyleForKind(template.table, name) : null;
  return [...called === null ? [] : [called], 1, ...chalkLeeClassStyles(template.table)]
    .map(from => ({ from, changes: [...chalkLeeClassLookChanges(own.table, category, template.table, from, frames), ...labels(own.css, category) === labels(template.css, from) ? [] : ["solutions"]] }))
    .reduce((best, item) => item.changes.length < best.changes.length ? item : best);
}
