import type { AppSelectOption } from "../ui/appSelectBehavior";
import { localFontEntry, quoteCssFontFamily } from "../editor/toolbar";
import { CHINESE_FONT_OPTIONS, LATIN_FONT_OPTIONS, chalkLeeChineseFamilies, chalkLeeLatinFamily } from "../editor/latinFont";

/**
 * The faces a document's default may be: the ones the app names on every computer, then those this computer has,
 * each listed in its own face so the choice can be made by looking.
 */
export function chineseFontOptions(localFamilies: readonly string[]): AppSelectOption[] {
  const group = localFamilies.length ? "常用字体" : undefined;
  return withLocal(CHINESE_FONT_OPTIONS.map(option => ({ ...option, group, style: { fontFamily: chalkLeeChineseFamilies(option.value).join(", ") } })), localFamilies, true);
}

export function latinFontOptions(localFamilies: readonly string[]): AppSelectOption[] {
  const group = localFamilies.length ? "常用字体" : undefined;
  return withLocal(LATIN_FONT_OPTIONS.map(option => ({ ...option, group, style: { fontFamily: chalkLeeLatinFamily(option.value) } })), localFamilies, false);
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
