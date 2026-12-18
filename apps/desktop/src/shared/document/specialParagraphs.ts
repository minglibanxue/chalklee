/** The names of the paragraph uses the app knows, the special paragraphs a teacher picks from the paragraph menu. */
export const CHALKLEE_ROLE_NAMES: Readonly<Record<string, string>> = { subtitle: "副标题", byline: "作者与日期", lead: "导语", key: "重点句", note: "说明", quote: "引文" };

/**
 * A heading level by the name teachers know it by: the first level is the paper's own title, 大标题, and the
 * sections under it count from 标题 1 (h2) down to 标题 5 (h6).
 */
export const chalkLeeHeadingLevelName = (level: number): string => level <= 1 ? "大标题" : `标题 ${level - 1}`;
