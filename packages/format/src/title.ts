import schema from "../schema/document.schema.json";

export const CHALKLEE_BOX_LABEL_MAX_LENGTH = 120;
export const CHALKLEE_TITLE_SOURCE_PATTERN = schema.$defs.titleSource.pattern;
const source = new RegExp(CHALKLEE_TITLE_SOURCE_PATTERN);

/** A title is saved while its formula may still be open. Waiting for the closing
 * delimiter before allowing the source would prevent typing beyond the plain text limit. */
export function chalkLeeTitleText(value: string, limit: number): string {
  if (value.length <= limit || source.test(value)) return value;
  return Array.from(value).slice(0, limit).join("");
}

/** Earlier readers can truncate a long formula just by opening and leaving its field. */
export function needsLongTitle(value: unknown, limit: number): boolean {
  return typeof value === "string" && value.length > limit && Array.from(value).length > limit;
}
