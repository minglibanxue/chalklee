import { chalkLeeAppearanceChanges, chalkLeeResolvedAppearance, sameChalkLeeValue, type ChalkLeeStoredAppearance } from "./appearance";
import { chalkLeeCssDeclarations } from "./cssDeclarations";
import { chalkLeeNumberingFrame } from "./questionNumbering";
import { chalkLeeCategoryEnsured, chalkLeeCategoryFromText, type ChalkLeeCategoryNumberBadge, chalkLeeCategoryNumbering, chalkLeeCategoryNumberingWith, chalkLeeFreeCategory, chalkLeeStyleTableIsEmpty, isChalkLeeCategory, isChalkLeeNumberedCategory, type ChalkLeeStyleTable } from "./styleTable";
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

/**
 * 题类 kept by name, as development builds before 2026-12-16 wrote them (`category: "例题"`, `categories: { 例题: {} }`,
 * `q.例题.stem`), read as the kinds they are now: each name the kind its common name has, or a free one named so.
 * Returns the same document when every 题类 is kept by kind.
 */
export function chalkLeeCategoriesByKind(document: ChalkLeeDocument): ChalkLeeDocument {
  const named = (value: unknown): value is string => typeof value === "string" && chalkLeeCategoryFromText(value) === null && value.trim() !== "";
  type Walked = { type?: string; attrs?: Record<string, unknown>; content?: Walked[] };
  const blocks = (document.content.content ?? []) as Walked[];
  const used = new Set<number>();
  let old = false;
  const scan = (nodes: Walked[]) => nodes.forEach(node => {
    const category = node.attrs?.category;
    if (isChalkLeeCategory(category)) used.add(category);
    else if (named(category)) old = true;
    scan(node.content ?? []);
  });
  scan(blocks);
  const styles = document.appearance.styles;
  const oldKeys = Object.keys(styles?.categories ?? {}).filter(named);
  if (!old && !oldKeys.length) return document;

  // The kinds kept by number stay; each name takes its kind, carrying how it numbered its questions.
  let table: ChalkLeeStyleTable | undefined = styles
    ? { ...styles, categories: Object.fromEntries(Object.entries(styles.categories ?? {}).filter(([key]) => !named(key))) }
    : undefined;
  const kinds = new Map<string, number>();
  const kindOf = (name: string) => {
    if (!kinds.has(name)) {
      const ensured = chalkLeeCategoryEnsured(table, name, [...used, ...kinds.values()]);
      if (!ensured) return null;
      table = ensured.table;
      kinds.set(name, ensured.category);
    }
    return kinds.get(name)!;
  };
  for (const name of oldKeys) {
    const kind = kindOf(name);
    if (kind === null || !table) continue;
    const { name: _name, ...numbering } = styles!.categories![name] as Record<string, unknown>;
    table = { ...table, categories: { ...table.categories, [String(kind)]: { ...table.categories?.[String(kind)], ...numbering } } };
  }
  if (table && styles) {
    const paragraphs: ChalkLeeStyleTable["paragraphs"] = {};
    for (const [key, style] of Object.entries(styles.paragraphs ?? {})) {
      const found = /^q\.([^.]+)(\.[a-z]+)?$/u.exec(key);
      const kind = found && named(found[1]) && !["stem", "option", "answer", "analysis"].includes(found[1]) ? kindOf(found[1]) : null;
      const next = kind === null ? key : `q.${kind}${found![2] ?? ""}`;
      paragraphs[next] = kind === null ? style : { ...style, id: next };
    }
    table = { ...table, paragraphs };
  }
  const visit = (nodes: Walked[]): Walked[] => nodes.map(node => {
    const category = node.attrs?.category;
    const attrs = named(category) ? { ...node.attrs, category: kindOf(category.trim()) } : node.attrs;
    return { ...node, ...(attrs ? { attrs } : {}), ...(node.content ? { content: visit(node.content) } : {}) };
  });
  const appearance = { ...document.appearance };
  if (table) appearance.styles = table;
  return { ...document, appearance, content: { ...document.content, content: visit(blocks) as never } };
}

/**
 * 题类 kept by kind with a name for each, as development builds of 2026-12-16 and 2026-12-17 wrote them
 * (`categories: { "1": { name: "例题" } }`, the first kind 例题, the second 练习, the third 作业), read as the classes
 * they are now: each kind the class that prints what it printed (例 is 二类's), else a free class printing it.
 * Returns the same document when no class has a name.
 */
export function chalkLeeCategoriesByClass(document: ChalkLeeDocument): ChalkLeeDocument {
  type Walked = { type?: string; attrs?: Record<string, unknown>; content?: Walked[] };
  const styles = document.appearance.styles;
  const old = Object.entries(styles?.categories ?? {}) as Array<[string, Record<string, unknown> | undefined]>;
  if (!old.some(([, entry]) => entry && typeof entry === "object" && "name" in entry)) return document;

  const blocks = (document.content.content ?? []) as Walked[];
  const kinds = new Set<number>();
  for (const [key] of old) { const kind = chalkLeeCategoryFromText(key); if (kind !== null) kinds.add(kind); }
  const scan = (nodes: Walked[]) => nodes.forEach(node => {
    if (isChalkLeeCategory(node.attrs?.category)) kinds.add(node.attrs.category);
    scan(node.content ?? []);
  });
  scan(blocks);
  // What each kind printed before its numbers: its own prefix, else its name, 例题 printing 例.
  const OLD_DEFAULT_NAMES = ["例题", "练习", "作业"];
  const printed = (kind: number) => {
    const entry = styles?.categories?.[String(kind)] as Record<string, unknown> | undefined;
    if (typeof entry?.label === "string") return entry.label.trim();
    const name = typeof entry?.name === "string" && entry.name.trim() ? entry.name.trim() : OLD_DEFAULT_NAMES[kind - 1] ?? "";
    return name === "例题" ? "例" : name;
  };
  let table: ChalkLeeStyleTable | undefined = styles
    ? {
      ...styles,
      categories: {},
      paragraphs: Object.fromEntries(Object.entries(styles.paragraphs ?? {}).filter(([key]) => !/^q\.[0-9]+(\.[a-z]+)?$/u.test(key)))
    }
    : undefined;
  const classes = new Map<number, number>();
  for (const kind of [...kinds].sort((a, b) => a - b)) {
    const word = printed(kind);
    const taken = [...classes.values()];
    const ensured = word ? chalkLeeCategoryEnsured(table, word, taken) : (() => {
      const free = chalkLeeFreeCategory(table, taken);
      return free === null ? null : { table: chalkLeeCategoryNumberingWith(table, free, { label: "" }), category: free };
    })();
    if (!ensured || taken.includes(ensured.category)) continue;
    const entry = (styles?.categories?.[String(kind)] ?? {}) as Record<string, unknown>;
    const { name: _name, label: _label, ...numbering } = entry;
    table = chalkLeeCategoryNumberingWith(ensured.table, ensured.category, numbering as never);
    classes.set(kind, ensured.category);
  }
  if (table && styles) {
    const paragraphs = { ...table.paragraphs };
    for (const [key, style] of Object.entries(styles.paragraphs ?? {})) {
      const found = /^q\.([0-9]+)(\.[a-z]+)?$/u.exec(key);
      const kind = found ? classes.get(Number(found[1])) : undefined;
      if (kind === undefined) continue;
      const next = `q.${kind}${found![2] ?? ""}`;
      paragraphs[next] = { ...style, id: next };
    }
    table = { ...table, paragraphs };
  }
  const visit = (nodes: Walked[]): Walked[] => nodes.map(node => {
    const category = node.attrs?.category;
    const attrs = isChalkLeeCategory(category) ? { ...node.attrs, category: classes.get(category) ?? null } : node.attrs;
    return { ...node, ...(attrs ? { attrs } : {}), ...(node.content ? { content: visit(node.content) } : {}) };
  });
  const appearance = { ...document.appearance };
  if (table && !chalkLeeStyleTableIsEmpty(table)) appearance.styles = table;
  else delete appearance.styles;
  return { ...document, appearance, content: { ...document.content, content: visit(blocks) as never } };
}

/**
 * A box numbered by its title around a single question (例1, 变式1-1) counted that question, as documents before
 * 2026-12-17 did. Questions are numbered and framed by their class now: the question takes the class its box's title
 * prints (例 is 二类's), the box goes, and the class frames its questions as the box did, printing their numbers where
 * the box printed its title, so the paper reads as before. A class not yet saying how it writes its numbers writes them
 * as the box did (例一, 变式1-1, 【例1】). Boxes whose class numbers other questions already, or that another title
 * prints, keep counting on their own, as the paper counted them apart. Returns the same document when no box is
 * converted.
 */
export function chalkLeeBoxedQuestionsByClass(document: ChalkLeeDocument): ChalkLeeDocument {
  type Walked = { type?: string; attrs?: Record<string, unknown>; content?: Walked[] };
  const isQuestion = (node: Walked) => node.type === "question" || node.type === "questionGroup";
  const blocks = (document.content.content ?? []) as Walked[];
  const boxStyles = { ...(document.appearance.boxStyles ?? {}) };
  const defaultRef = document.appearance.defaults.boxStyleRef;
  const source = { boxStyles, defaults: document.appearance.defaults };
  const styleOf = (box: Walked) => {
    const own = typeof box.attrs?.styleRef === "string" && boxStyles[box.attrs.styleRef] ? box.attrs.styleRef : null;
    return own ?? (defaultRef && boxStyles[defaultRef] ? defaultRef : null);
  };
  const named = (box: Walked) => {
    if (box.type !== "box") return null;
    const frame = chalkLeeNumberingFrame({ type: "box", attrs: box.attrs }, source);
    const questions = (box.content ?? []).filter(isQuestion);
    if (!frame || questions.length !== 1 || (box.content ?? []).length !== 1) return null;
    // A box around a question of a class already printed that class's number (例1): the class takes the box's frame.
    const kind = isChalkLeeNumberedCategory(questions[0].attrs?.category) ? questions[0].attrs!.category as number : null;
    const own = typeof box.attrs?.label === "string" ? box.attrs.label.trim() : "";
    const word = (own || frame.label).trim().replace(/^【(.*)】$/u, "$1").trim().replace(/^(.*?[^\d\s-])\s*\d{1,3}(?:\s*-\s*\d{1,3})?$/u, "$1").trim();
    const style = styleOf(box);
    return (word || kind !== null) && style ? { frame, question: questions[0], word, style, kind, key: kind !== null ? `#${kind}` : word } : null;
  };
  if (!blocks.some(named)) return document;

  const used = new Set<number>();
  const scan = (nodes: Walked[]) => nodes.forEach(node => {
    if (isChalkLeeNumberedCategory(node.attrs?.category)) used.add(node.attrs.category);
    scan(node.content ?? []);
  });
  scan(blocks);
  let table: ChalkLeeStyleTable | undefined = document.appearance.styles;
  const classes = new Map<string, { kind: number; style: string } | null>();
  const classOf = (found: NonNullable<ReturnType<typeof named>>) => {
    if (classes.has(found.key)) return classes.get(found.key)!;
    if (found.kind !== null) {
      // Its class keeps its numbers; it takes the frame unless it has one of its own.
      const item = table?.categories?.[String(found.kind)]?.boxStyleRef ? null : { kind: found.kind, style: found.style };
      classes.set(found.key, item);
      return item;
    }
    const taken = [...classes.values()].filter(Boolean).map(item => item!.kind);
    const ensured = chalkLeeCategoryEnsured(table, found.word, [...used, ...taken]);
    // A class that numbers other questions already, or another title's (例 and 例题), counted apart from these boxes:
    // they keep their own count.
    if (!ensured || !isChalkLeeNumberedCategory(ensured.category) || used.has(ensured.category) || taken.includes(ensured.category)
      || table?.categories?.[String(ensured.category)]?.boxStyleRef) {
      classes.set(found.key, null);
      return null;
    }
    table = ensured.table;
    const kind = ensured.category, own = table?.categories?.[String(kind)];
    table = chalkLeeCategoryNumberingWith(table, kind, {
      // The box printed its title as written: 例题1 stays 例题1 where 二类 would print 例.
      ...own?.label === undefined && chalkLeeCategoryNumbering(table, kind)?.label !== found.word ? { label: found.word } : {},
      ...own?.numberStyle === undefined && (found.frame.numberStyle === "chinese" || found.frame.numberStyle === "sub") ? { numberStyle: found.frame.numberStyle } : {},
      ...own?.brackets === undefined && found.frame.numberBrackets ? { brackets: true } : {}
    });
    const item = { kind, style: found.style };
    classes.set(found.key, item);
    return item;
  };
  const converted = new Set<Walked>();
  for (const block of blocks) {
    const found = named(block);
    const item = found ? classOf(found) : null;
    // Boxes of one title in another style than its first stay boxes: a class has one frame.
    if (found && item && item.style === found.style) converted.add(block);
  }
  if (!converted.size) return document;
  // A box style other boxes still use, or the boxes' default, is copied for the class, so each can change apart.
  const stillUsed = new Set<string>();
  const scanStyles = (nodes: Walked[]) => nodes.forEach(node => {
    if (node.type === "box" && !converted.has(node)) { const style = styleOf(node); if (style) stillUsed.add(style); }
    scanStyles(node.content ?? []);
  });
  scanStyles(blocks);
  for (const item of new Set([...classes.values()].filter(Boolean) as Array<{ kind: number; style: string }>)) {
    let ref = item.style;
    if (stillUsed.has(ref) || ref === defaultRef) {
      let target = `class.${item.kind}`;
      for (let suffix = 2; boxStyles[target]; suffix++) target = `class.${item.kind}.${suffix}`;
      boxStyles[target] = structuredClone(boxStyles[ref]!);
      ref = target;
    }
    table = chalkLeeCategoryNumberingWith(table, item.kind, { boxStyleRef: ref });
  }
  const content = blocks.flatMap(block => {
    if (!converted.has(block)) return [block];
    const found = named(block)!;
    const kind = classes.get(found.key)!.kind;
    return [{ ...found.question, attrs: { ...found.question.attrs, category: kind, ...found.kind === null ? { number: { mode: "auto" } } : {} } }];
  });
  return {
    ...document,
    appearance: { ...document.appearance, boxStyles, ...(table ? { styles: table } : {}) },
    content: { ...document.content, content: content as never }
  };
}

const BADGE_LABEL = "[data-chalklee-box] > [data-chalklee-frame-label]";
const hexOf = (value: string | undefined) => {
  const found = /#[0-9a-f]{6}\b/i.exec(value ?? "")?.[0]?.toLowerCase();
  return found ?? null;
};

/**
 * The number look a box style drew as a badge before a class's numbers had looks of their own: a style with no edge
 * whose title stands to the left of the first line, the words on one colour and the number on white (双色) or on a
 * second colour (斜标). Null for a style that frames its question.
 */
export function chalkLeeBoxStyleNumberBadge(style: ChalkLeeBoxStyle | undefined): { badge: ChalkLeeCategoryNumberBadge; words: string | null; number: string | null } | null {
  if (!style?.frame || style.border || style.backgroundColor) return null;
  if (!/^calc\(\s*100%/.test(chalkLeeCssDeclarations(style.css, [BADGE_LABEL]).get("right") ?? "")) return null;
  const words = chalkLeeCssDeclarations(style.css, [`${BADGE_LABEL} > .chalklee-question-frame-label-text`]);
  const number = chalkLeeCssDeclarations(style.css, [`${BADGE_LABEL} > [data-chalklee-frame-number]`]);
  const fill = hexOf(number.get("background") ?? number.get("background-color"));
  const slash = Boolean(number.get("clip-path")) || Boolean(fill && fill !== "#ffffff");
  return {
    badge: slash ? "slash" : "duo",
    words: hexOf(words.get("background") ?? words.get("background-color")) ?? hexOf(style.frame.accentColor),
    number: slash ? fill : hexOf(number.get("color")) ?? hexOf(style.frame.accentColor)
  };
}

/**
 * A class drawn in a badge before its numbers were looks of their own (ChalkLee 0.6, and the badges a template gave
 * 例 and 练习): its numbers take the badge's look and colours, and it has no frame, so the paper reads as before. A
 * colour the badge took from the document's own colours is left to them, so a change of colours still reaches it.
 * Returns the same document when no class is drawn so.
 */
export function chalkLeeClassBadgesAsNumbers(document: ChalkLeeDocument): ChalkLeeDocument {
  let table = document.appearance.styles;
  const boxStyles = document.appearance.boxStyles ?? {};
  const root = chalkLeeCssDeclarations(document.appearance.design?.css, [":root"]);
  const primary = hexOf(root.get("--design-primary")), secondary = hexOf(root.get("--design-secondary"));
  let changed = false;
  for (const [key, set] of Object.entries(table?.categories ?? {})) {
    const kind = chalkLeeCategoryFromText(key);
    const found = kind !== null && isChalkLeeNumberedCategory(kind) && set?.boxStyleRef ? chalkLeeBoxStyleNumberBadge(boxStyles[set.boxStyleRef]) : null;
    if (!found || kind === null) continue;
    // What the look would draw anyway is not written: 双色 in the number's colour, 斜标 in the main and second colours.
    const words = found.badge === "slash" ? found.words !== primary ? found.words : null : found.words !== found.number ? found.words : null;
    const number = found.number !== (found.badge === "slash" ? secondary : primary) ? found.number : null;
    table = chalkLeeCategoryNumberingWith(table, kind, {
      numberLook: found.badge, boxStyleRef: null, brackets: null,
      ...set.labelColor === undefined && words ? { labelColor: words } : {},
      ...set.color === undefined && number ? { color: number } : {}
    });
    changed = true;
  }
  if (!changed) return document;
  return { ...document, appearance: { ...document.appearance, ...(table ? { styles: table } : {}) } };
}
