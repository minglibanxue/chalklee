import {
  CHALKLEE_INDENTS, CHALKLEE_ORDINARY_CATEGORY, CHALKLEE_QUESTION_REGIONS, chalkLeeCategoryName, chalkLeeCategoryStyleKey, chalkLeeClassStyleKey, chalkLeeParagraphLook, chalkLeeStyleTableIsEmpty,
  isChalkLeeOrdinaryApart, sameChalkLeeValue, type ChalkLeeParagraphLook, type ChalkLeeStyleTable
} from "@chalklee/format";
import { CHALKLEE_ROLE_NAMES, chalkLeeHeadingLevelName } from "./specialParagraphs";

/** What a style's own entry sets; `null` takes the field off again, so the style follows what it is based on. */
export type ChalkLeeStylePatch = { [K in keyof ChalkLeeParagraphLook]?: ChalkLeeParagraphLook[K] | null };

/** A patch to an indent in points takes off the one in characters, which would be drawn in its place. */
export function chalkLeeIndentPatch<T extends ChalkLeeStylePatch>(patch: T): T {
  const over = CHALKLEE_INDENTS.filter(({ points, characters }) => patch[points] !== undefined && patch[characters] === undefined);
  return over.length ? { ...patch, ...Object.fromEntries(over.map(({ characters }) => [characters, null])) } : patch;
}

/** Indents said in characters with about the same in points beside them, for an application that reads only points. */
export function chalkLeeWithIndentPoints<T extends ChalkLeeStylePatch>(patch: T, fontSizePt: number): T {
  const points = CHALKLEE_INDENTS.flatMap(({ points, characters }) => {
    const value = patch[characters];
    return value === undefined || value !== null && patch[points] != null ? [] : [[points, value === null ? null : Math.max(-144, Math.min(144, Math.round(value * fontSizePt * 100) / 100))]];
  });
  return points.length ? { ...patch, ...Object.fromEntries(points) } : patch;
}

/** The name the panel shows for a key, and the name a style saved under it carries. */
export function chalkLeeStyleKeyLabel(key: string, styles?: ChalkLeeStyleTable): string {
  const heading = /^h([1-6])$/.exec(key);
  if (heading) return chalkLeeHeadingLevelName(Number(heading[1]));
  // A class picked whole in 排版 (class.2) is called by its name: 例题.
  const whole = /^class\.([0-9]+)$/.exec(key);
  if (whole) return chalkLeeCategoryName(styles, Number(whole[1]));
  // A class's own looks: 例题, and 例题的题干.
  const category = chalkLeeCategoryStyleKey(key);
  if (category) {
    const name = chalkLeeCategoryName(styles, category.category);
    const region = category.region ? CHALKLEE_QUESTION_REGIONS.find(item => item.id === category.region)?.name : null;
    return region ? `${name}的${region}` : name;
  }
  // A special paragraph goes by the name the teacher or the template gave it: 说明 renamed 提示.
  const role = /^role\.(.+)$/.exec(key)?.[1];
  if (role) return styles?.paragraphs?.[key]?.name?.trim() || (CHALKLEE_ROLE_NAMES[role] ?? role);
  return ({ body: "正文", "q.stem": "题干", "q.option": "选项", "q.answer": "答案", "q.analysis": "解析" } as Record<string, string>)[key] ?? key;
}

/** Whether a special paragraph's style is named other than the paragraph use is: 说明 renamed 提示. */
export function chalkLeeIsRenamedRole(key: string, name: string | undefined): boolean {
  const role = /^role\.(.+)$/.exec(key)?.[1];
  return Boolean(role && name?.trim() && name.trim() !== (CHALKLEE_ROLE_NAMES[role] ?? role));
}

/** The table with one key's look written, or with the key taken out when nothing is left to say. */
export function chalkLeeStyleTableWith(table: ChalkLeeStyleTable | undefined, key: string, patch: ChalkLeeStylePatch): ChalkLeeStyleTable | undefined {
  const current = table ?? { version: 1, paragraphs: {} };
  const own = current.paragraphs[key];
  const look: Record<string, unknown> = { ...(own?.look ?? {}) };
  for (const [field, value] of Object.entries(chalkLeeIndentPatch(patch))) {
    if (value === null) delete look[field];
    else if (value !== undefined) look[field] = value;
  }
  const paragraphs = { ...current.paragraphs };
  // A style based on another still says something with no fields of its own: it is that style, under its own name; so
  // does a special paragraph given a name of its own.
  if (Object.keys(look).length || own?.basedOn || chalkLeeIsRenamedRole(key, own?.name)) paragraphs[key] = { id: key, name: own?.name ?? chalkLeeStyleKeyLabel(key, table), ...(own?.basedOn ? { basedOn: own.basedOn } : {}), look };
  else delete paragraphs[key];
  // The 题类 a sheet lists stay with it when its last look goes.
  return chalkLeeStyleTableIsEmpty({ ...current, paragraphs }) ? undefined : { ...current, paragraphs };
}

/**
 * 普通题's own words written — the whole question's, or one part's — the other kinds keeping theirs. What stems, options,
 * answers and analyses are set to for every kind stays with them, and from here on 普通题 has its own copy; with nothing
 * of its own left it is again what the rest start from.
 */
export function chalkLeeStyleTableWithOrdinary(table: ChalkLeeStyleTable | undefined, region: "" | "stem" | "option" | "answer" | "analysis", patch: ChalkLeeStylePatch): ChalkLeeStyleTable | undefined {
  const own = (part: string) => chalkLeeClassStyleKey(CHALKLEE_ORDINARY_CATEGORY, part as "stem");
  const parts = CHALKLEE_QUESTION_REGIONS.filter(item => item.id).map(item => ({ all: `q.${item.id}`, own: own(item.id) }));
  const whole = chalkLeeClassStyleKey(CHALKLEE_ORDINARY_CATEGORY);
  let styles = table;
  if (!isChalkLeeOrdinaryApart(styles)) for (const { all, own } of parts) if (Object.keys(chalkLeeParagraphLook(styles, all)).length) styles = chalkLeeStyleTableWith(styles, own, chalkLeeParagraphLook(styles, all));
  styles = chalkLeeStyleTableWith(styles, region ? own(region) : whole, patch);
  if (styles && !styles.paragraphs[whole] && !styles.categories?.[String(CHALKLEE_ORDINARY_CATEGORY)]?.apart
    && parts.every(({ all, own }) => sameChalkLeeValue(chalkLeeParagraphLook(styles, own), styles?.paragraphs[own] ? chalkLeeParagraphLook(styles, all) : {}))) {
    const paragraphs = Object.fromEntries(Object.entries(styles.paragraphs).filter(([key]) => !parts.some(part => part.own === key)));
    styles = chalkLeeStyleTableIsEmpty({ ...styles, paragraphs }) ? undefined : { ...styles, paragraphs };
  }
  return styles;
}
