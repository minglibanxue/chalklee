import { chalkLeeAppearanceChanges, chalkLeeResolvedAppearance, sameChalkLeeValue, type ChalkLeeStoredAppearance } from "./appearance";
import type { ChalkLeeAppearance, ChalkLeeBoxStyle, ChalkLeeDocument, ChalkLeeQuestionStyle } from "./types";

/**
 * How files written by earlier versions are read. Each step here turns what an older file says into the current
 * form and is never written back: the types, the schema and `docs/chalklee-format.md` describe only the current
 * form. The application adds its own step for question kinds (see `setChalkLeeDocumentUpgrade`).
 */

/** The document schema versions this version opens. Files of the older one are read into the current form. */
export const CHALKLEE_READABLE_SCHEMA_VERSIONS: readonly string[] = ["chalklee/0.3", "chalklee/0.2"];

/**
 * What new documents were given under `chalklee/0.2`, which stored every item. Items of such a file equal to
 * these count as never changed. Fixed: do not edit when the standard appearance changes.
 */
const SCHEMA_0_2_APPEARANCE: Readonly<ChalkLeeAppearance> = {
  page: {
    size: "A4",
    orientation: "portrait",
    marginsPt: { top: 45.5, right: 54, bottom: 72, left: 54 },
    background: { type: "solid", color: "#FFFFFF" },
    printBackground: false
  },
  body: {
    fontFamilies: ["Times New Roman", "Songti SC", "SimSun", "Noto Serif SC", "serif"],
    fontSizePt: 10.5,
    lineHeight: 1.485714,
    color: "#000000"
  },
  defaults: {
    questionStyleRef: "question.exam",
    optionStyleRef: "option.exam",
    answerStyleRef: "answer.standard",
    analysisStyleRef: "analysis.standard"
  },
  questionStyles: { "question.exam": { gapPt: 0, breakInside: "auto" } },
  optionStyles: { "option.exam": { marker: "label", layout: "auto", columnGapPt: 16, rowGapPt: 0, labelGapPt: 4 } },
  answerStyles: { "answer.standard": { label: "答案", text: { color: "#1F5F98" } } },
  analysisStyles: { "analysis.standard": { label: "解析", text: { color: "#3C4653" } } }
};

/** Until November 2026 converted documents stored this list as their own fonts. It meant the standard fonts. Fixed: do not edit. */
const OLD_CONVERSION_FONTS = ["Times New Roman", "Songti SC", "SimSun", "serif"];

/** A stored appearance as the current form stores it: only the items the document changed. */
export function chalkLeeUpgradedAppearance(schemaVersion: string, stored: ChalkLeeStoredAppearance | undefined): ChalkLeeStoredAppearance {
  // `chalklee/0.2` stored every item; those equal to what new documents had then follow the standard appearance.
  const own = schemaVersion === "chalklee/0.2" ? chalkLeeAppearanceChanges(chalkLeeResolvedAppearance(stored), SCHEMA_0_2_APPEARANCE) : stored ?? {};
  // Files from a development version may still carry a sealing line, which is no longer part of the format.
  const { sealingLine: _sealingLine, ...current } = own as ChalkLeeStoredAppearance & { sealingLine?: unknown };
  // Body fonts that only restated the old conversion default follow the standard.
  if (!current.body || !sameChalkLeeValue(current.body.fontFamilies, OLD_CONVERSION_FONTS)) return current;
  const { fontFamilies: _fontFamilies, ...body } = current.body;
  return { ...current, body };
}

/** Answer lines are rows that can carry words; files before 2026-10-24 only counted them and read as that many empty rows. */
export function chalkLeeAnswerLineRows<T>(value: T): T {
  if (Array.isArray(value)) return value.map(chalkLeeAnswerLineRows) as T;
  if (!value || typeof value !== "object") return value;
  const node = value as { type?: string; attrs?: Record<string, unknown>; content?: unknown[] };
  if (node.type !== "answerLines") return (Array.isArray(node.content) ? { ...node, content: chalkLeeAnswerLineRows(node.content) } : node) as T;
  const { count, ...attrs } = node.attrs ?? {};
  const rows = node.content?.length ? node.content : Array.from({ length: Math.max(1, Math.min(40, Math.round(Number(count)) || 3)) }, () => ({ type: "answerLine" }));
  return { ...node, attrs, content: rows } as T;
}

type LegacyNode = { type?: string; attrs?: Record<string, unknown>; content?: LegacyNode[] };

/** Some converted papers put subsequent whole questions in a solution, even inside a
 * subquestion. Restore them beside the enclosing question before indexing or editing.
 * Only the freshly decoded archive tree is changed. */
export function restoreQuestionsInSolutions(document: ChalkLeeDocument) {
  const whole = (node: LegacyNode) => node.type === "question" || node.type === "questionGroup";
  function restore(block: LegacyNode): LegacyNode[] {
    if (block.type === "box" && block.content) block.content = block.content.flatMap(restore);
    const blocks = [block];
    function visitQuestion(question: LegacyNode) {
      for (const region of question.content ?? []) {
        if (region.type === "subQuestionList") region.content?.forEach(visitQuestion);
        if (region.type !== "questionAnswer" && region.type !== "questionAnalysis") continue;
        if (!region.content?.some(whole)) continue;
        const nested = region.content.filter(whole);
        region.content = region.content.filter(child => !whole(child));
        blocks.push(...nested.flatMap(restore));
      }
    }
    if (whole(block)) visitQuestion(block);
    return blocks;
  }
  const blocks = document.content.content as LegacyNode[];
  document.content.content = blocks.flatMap(restore) as ChalkLeeDocument["content"]["content"];
  return document;
}

/** What a question style could draw until 2026-12-05, when the frames of questions became boxes. */
const QUESTION_DECORATION = ["backgroundColor", "border", "borderRadiusPt", "paddingPt", "frame"] as const;
/** What a framed question's box takes from its style besides the decoration: the space and page breaks around it. */
const AROUND_QUESTION = ["spaceBeforePt", "spaceAfterPt", "breakBefore"] as const;

const drawsFrame = (style: Record<string, unknown> | undefined) => Boolean(style?.frame || style?.border || style?.backgroundColor);

/**
 * The box style a question style of earlier versions framed its questions with: its frame, surface and the space
 * and page breaks around it; null for a style that drew no frame. Layouts saved then carry such styles too.
 */
export function chalkLeeLegacyFrameBoxStyle(style: Record<string, unknown> | undefined): ChalkLeeBoxStyle | null {
  if (!style || !drawsFrame(style)) return null;
  return Object.fromEntries([...QUESTION_DECORATION, ...AROUND_QUESTION, "breakInside"]
    .filter(key => style[key] !== undefined).map(key => [key, structuredClone(style[key])])) as ChalkLeeBoxStyle;
}

/**
 * Until 2026-12-05 a question could be framed by its style (例题, 典例精讲), its title in `frameLabel`, beside boxes
 * that look the same. Such a question in the body is now a box holding it alone: its style's frame, surface and the
 * space around it become a box style (`question.example` → `box.example`, an equal box style reused; styles no
 * question used too), its title the box's, and a frame that numbered its questions (例1) numbers the box, which names
 * its question the same. The question keeps its style for the spacing inside it. Questions in a box or a group keep
 * only their content, boxes not holding boxes. Returns the same document when nothing was framed.
 */
export function chalkLeeQuestionFramesAsBoxes(document: ChalkLeeDocument): ChalkLeeDocument {
  const appearance = document.appearance;
  const styles = appearance.questionStyles as Record<string, Record<string, unknown>>;
  const blocks = (document.content.content ?? []) as LegacyNode[];
  const hasLabel = (nodes: LegacyNode[]): boolean => nodes.some(node => (node.attrs && "frameLabel" in node.attrs) || hasLabel(node.content ?? []));
  const decorated = Object.values(styles).some(style => QUESTION_DECORATION.some(key => style?.[key] !== undefined));
  if (!decorated && !hasLabel(blocks)) return document;

  const ids = new Set<string>();
  const collect = (nodes: LegacyNode[]) => nodes.forEach(node => { if (typeof node.attrs?.id === "string") ids.add(node.attrs.id); collect(node.content ?? []); });
  collect(blocks);
  const boxStyles: Record<string, ChalkLeeBoxStyle> = { ...(appearance.boxStyles ?? {}) };
  const boxRefs = new Map<string, string>();
  const boxStyleFor = (ref: string) => {
    if (boxRefs.has(ref)) return boxRefs.get(ref)!;
    const boxStyle = chalkLeeLegacyFrameBoxStyle(styles[ref])!;
    const base = `box.${ref.replace(/^question\./, "")}`;
    let target = base;
    for (let suffix = 2; boxStyles[target] && !sameChalkLeeValue(boxStyles[target], boxStyle); suffix++) target = `${base}.${suffix}`;
    boxStyles[target] = boxStyle;
    boxRefs.set(ref, target);
    return target;
  };
  const refOf = (node: LegacyNode) => String(node.attrs?.styleRef ?? appearance.defaults.questionStyleRef ?? "");
  const isQuestion = (node: LegacyNode) => node.type === "question" || node.type === "questionGroup";
  // A question's own title goes to its box; elsewhere it has nothing to title.
  const withoutTitle = (node: LegacyNode): LegacyNode => {
    const content = node.content?.map(withoutTitle);
    if (!node.attrs || !("frameLabel" in node.attrs)) return content ? { ...node, content } : node;
    const { frameLabel: _title, ...attrs } = node.attrs;
    return { ...node, attrs, ...(content ? { content } : {}) };
  };
  const boxId = (questionId: string) => {
    let id = `box_${questionId}`;
    for (let suffix = 2; ids.has(id); suffix++) id = `box_${questionId}_${suffix}`;
    ids.add(id);
    return id;
  };
  // Every frame a style drew becomes a box style, used or not, as the 例题 and 变式训练 a layout brought.
  for (const [ref, style] of Object.entries(styles)) if (drawsFrame(style)) boxStyleFor(ref);
  const content = blocks.map(node => {
    if (!isQuestion(node) || !drawsFrame(styles[refOf(node)])) return withoutTitle(node);
    const title = node.attrs?.frameLabel;
    return {
      type: "box",
      attrs: { id: boxId(String(node.attrs?.id ?? "question")), styleRef: boxStyleFor(refOf(node)), ...(typeof title === "string" ? { label: title } : {}) },
      content: [withoutTitle(node)]
    };
  });
  // Question styles keep what spaces a question inside; a framed one's outer space went to its box.
  const questionStyles = Object.fromEntries(Object.entries(styles).map(([ref, style]) => {
    const dropped: readonly string[] = drawsFrame(style) ? [...QUESTION_DECORATION, ...AROUND_QUESTION] : QUESTION_DECORATION;
    return [ref, Object.fromEntries(Object.entries(style ?? {}).filter(([key]) => !dropped.includes(key)))];
  })) as Record<string, ChalkLeeQuestionStyle>;
  return {
    ...document,
    appearance: { ...appearance, questionStyles, ...(Object.keys(boxStyles).length ? { boxStyles } : {}) },
    content: { ...document.content, content: content as ChalkLeeDocument["content"]["content"] }
  };
}

