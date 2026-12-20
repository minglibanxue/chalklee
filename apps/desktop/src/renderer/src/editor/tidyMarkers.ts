import { markerExample, type MarkerRule } from "../../../shared/conversion/markerRules";
import { chalkLeeTidyRule, type ChalkLeeTidyItem } from "./tidyFindings";

/** The other markers of the workspace stay as they are, and a writing set again replaces the one saved before it. */
function mergedRules(saved: readonly MarkerRule[], ours: readonly MarkerRule[]): MarkerRule[] {
  const examples = new Set(ours.map(rule => markerExample(rule)));
  return [...saved.filter(rule => rule.kind !== "question" || !examples.has(markerExample(rule))), ...ours];
}

/**
 * Writes the writings questions were set by into the workspace's markers, which conversion reads from then on. Words
 * kept in their questions (解方程) are no marker of a kind.
 */
export function chalkLeeRememberWritings(items: readonly ChalkLeeTidyItem[]) {
  const rules = new Map<string, MarkerRule>();
  for (const item of items) {
    if (item.group !== "kind" || !item.category || item.keepWords) continue;
    const rule = chalkLeeTidyRule(item.writing, item.category);
    if (rule) rules.set(item.writing, rule);
  }
  if (!rules.size) return;
  window.chalkLee.getConversionRules()
    .then(saved => window.chalkLee.saveConversionRules({ version: 1, rules: mergedRules(saved.rules, [...rules.values()]) }))
    .catch(() => undefined);
}
