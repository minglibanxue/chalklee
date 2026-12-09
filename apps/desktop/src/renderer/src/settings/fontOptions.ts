import type { AppSelectOption } from "../ui/appSelectBehavior";
import { localFontEntry, quoteCssFontFamily } from "../editor/toolbar";
import { CHINESE_FONT_OPTIONS, LATIN_FONT_OPTIONS, chalkLeeChineseFamilies, chalkLeeChineseFontLabel, chalkLeeLatinFamily, chalkLeeLatinFontLabel } from "../editor/latinFont";

/**
 * The faces a document's default may be: the ones the app names on every computer, then those this computer has,
 * each listed in its own face so the choice can be made by looking.
 */
export function chineseFontOptions(localFamilies: readonly string[], current?: string): AppSelectOption[] {
  const group = localFamilies.length ? "常用字体" : undefined;
  const options = withLocal(CHINESE_FONT_OPTIONS.map(option => ({ ...option, group, style: { fontFamily: chalkLeeChineseFamilies(option.value).join(", ") } })), localFamilies, true);
  return withChosen(options, current, current && chalkLeeChineseFontLabel(current));
}

export function latinFontOptions(localFamilies: readonly string[], current?: string): AppSelectOption[] {
  const group = localFamilies.length ? "常用字体" : undefined;
  const options = withLocal(LATIN_FONT_OPTIONS.map(option => ({ ...option, group, style: { fontFamily: chalkLeeLatinFamily(option.value) } })), localFamilies, false);
  return withChosen(options, current, current && chalkLeeLatinFontLabel(current));
}

/** A face of this computer's chosen before the list of them is read: shown by its name and in its own face meanwhile. */
function withChosen(options: AppSelectOption[], current: string | undefined, label: string | undefined | ""): AppSelectOption[] {
  if (!current || options.some(option => option.value === current)) return options;
  return [...options, { value: current, label: label || current, title: current, group: "本机字体", style: { fontFamily: quoteCssFontFamily(current) } }];
}

/** A Chinese face may be named in Latin letters (SimSun); a Latin face is never named in Chinese. */
function withLocal(presets: AppSelectOption[], localFamilies: readonly string[], chinese: boolean): AppSelectOption[] {
  const seen = new Set(presets.map(option => option.label.toLocaleLowerCase()));
  const local: AppSelectOption[] = [];
  for (const raw of localFamilies) {
    const entry = localFontEntry(raw);
    if (!entry || entry.chinese !== chinese || seen.has(entry.label.toLocaleLowerCase())) continue;
    seen.add(entry.label.toLocaleLowerCase());
    local.push({ value: entry.family, label: entry.label, title: entry.family, group: "本机字体", style: { fontFamily: quoteCssFontFamily(entry.family) } });
  }
  local.sort((left, right) => left.label.localeCompare(right.label, chinese ? "zh-CN" : "en", { sensitivity: "base" }));
  return [...presets, ...local];
}
