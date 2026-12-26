import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

/**
 * 智能清理：把转换留下的、或手打出来的空格与空行去掉。纸上的缩进、段距由模板的样式表管，正文里的空格只是字，
 * 所以删掉它们不改版式，只让样式表真正生效。
 *
 * 留下的空格是有意义的那几种：英文单词之间、数字与单位之间、英文标点之后的，填空括号里和加了下划线的那一串（空格
 * 就是那里的横线），标题里隔开两段话的一个，以及在同一行里把几项排开的——后面跟着（2）、②、图2、班级：，两边都是
 * 公式或图片，或者隔得很开。公式里的字不动，题目、盒子、表格里的空段也不删——那里的空行是老师留的书写位置。
 */

export type ChalkLeeCleanupKind = "leading" | "trailing" | "inner" | "blank";

/** 清单里的顺序，也是清理时的顺序。 */
export const CHALKLEE_CLEANUP_KINDS: readonly ChalkLeeCleanupKind[] = ["leading", "trailing", "inner", "blank"];

const KIND_NAMES: Readonly<Record<ChalkLeeCleanupKind, string>> = {
  leading: "段首空格",
  trailing: "段尾空格",
  inner: "段内多余空格",
  blank: "多余空行"
};

export const chalkLeeCleanupKindName = (kind: ChalkLeeCleanupKind) => KIND_NAMES[kind];

/** 一处要清的地方：一串空格，或者一个多余的空行（整段）。 */
export type ChalkLeeCleanupItem = {
  kind: ChalkLeeCleanupKind;
  /** 文档里的位置，`from` 到 `to`。 */
  from: number;
  to: number;
  /** 这一处留下一个空格（一串空格合成一个）是 1，整段删掉是 0。 */
  keep: number;
  /** 清理前后的样子，给清单看；空格在清单里画成看得见的记号。 */
  before: string;
  after: string;
};

export type ChalkLeeCleanupPlan = {
  items: ChalkLeeCleanupItem[];
  counts: Record<ChalkLeeCleanupKind, number>;
};

/** 老师打的空格，包括输入法打出来的全角空格。 */
const TYPED_SPACE = /[ \t\u3000]/;
const TYPED_RUN = /[ \t\u3000]+/;
/** 有自己意思的空格：不换行空格、窄空格、零宽连接之类，一律不动。 */
const SPECIAL_SPACE = /[\u00A0\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u202F\u205F\u200B\uFEFF]/;
/** 字母与数字：这些字之间留一个空格才对。 */
const LATIN = /[0-9A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF]/;
/** 一段里连着的空格，至少要两个才谈得上「多余」。 */
const INNER_RUN = /[ \t\u3000]{2,}/g;

/**
 * 空格后面是同一行里的下一项：（2）、②、3.、B.、图2、第2题图、班级：。这串空格是把几项排开，去掉就挤在一起了。
 */
const NEXT_ITEM = /^(?:[（(][\dⅠ-Ⅻ一二三四五六七八九十A-Za-z]{1,3}[）)]|[\u2460-\u2473]|\d{1,2}[.．、](?!\d)|[A-Ha-h][.．、]|[图表]\s*[\d（(]|第\s*[\d一二三四五六七八九十]+\s*[题章节讲课]|[^\s:：，,。；;]{1,6}[:：])/;
/** 隔开这么宽（半角算一，全角算二，制表符算四）就是有意排开的。 */
const WIDE_GAP = 6;
const gapWidth = (run: string) => [...run].reduce((width, space) => width + (space === "\u3000" ? 2 : space === "\t" ? 4 : 1), 0);
const CJK_PUNCTUATION = /[\u3001-\u3003\u3008-\u3011\u3014\u3015\uFF01-\uFF0F\uFF1A-\uFF1F“”‘’]/;
const SENTENCE_END = /[。；;！？!?]/;
/** 行内公式、图片在一段文字里占的那个字。 */
const OBJECT = "\ufffc";

/** 一段的文字，连同每个字在文档里的位置：行内公式、图片各算一个字符（U+FFFC），位置对得上。 */
type InlineText = {
  plain: string;
  segments: ReadonlyArray<{ plainFrom: number; length: number; docFrom: number; underlined: boolean; shown?: string }>;
};

const OBJECT_NAMES: Readonly<Record<string, string>> = { mathInline: "〔公式〕", imageInline: "〔图〕", hardBreak: "↵", blank: "____" };

function inlineText(block: ProseMirrorNode, position: number): InlineText {
  const segments: InlineText["segments"][number][] = [];
  let plain = "", docFrom = position + 1;
  block.forEach(child => {
    const text = child.isText ? child.text ?? "" : OBJECT;
    segments.push({
      plainFrom: plain.length, length: text.length, docFrom,
      underlined: child.marks.some(mark => mark.type.name === "underline"),
      ...(child.isText ? {} : { shown: OBJECT_NAMES[child.type.name] ?? "〔对象〕" })
    });
    plain += text;
    docFrom += child.nodeSize;
  });
  return { plain, segments };
}

/** 第 `index` 个字在文档里的位置；走到段末时就是段末的位置。 */
function docPositionOf({ segments }: InlineText, index: number) {
  for (const segment of segments) {
    if (index < segment.plainFrom + segment.length) return segment.docFrom + (index - segment.plainFrom);
  }
  const last = segments[segments.length - 1];
  return last ? last.docFrom + last.length : index;
}

/** 挨着这里的一段话有几个字，到空格、标点或公式为止。 */
const phraseLength = (text: string) => /^[^\s\u3000\ufffc\p{P}]*/u.exec(text)![0].length;

/**
 * 这串空格合成一个还是整串去掉。挨着字母或数字（中文夹英文、数量加单位都算）留一个；标题里隔开两段话的（「八年级　
 * 分式方程」）也留一个，拉开的一个词（「目　录」）不算两段话；其余两边都是中文，整串去掉。
 */
function keepsOneSpace(plain: string, from: number, to: number, title: boolean) {
  const before = plain[from - 1] ?? "", after = plain[to] ?? "";
  if (!before || !after) return false;
  if (LATIN.test(before) || LATIN.test(after)) return true;
  if (!title || CJK_PUNCTUATION.test(before) || CJK_PUNCTUATION.test(after)) return false;
  return phraseLength([...plain.slice(0, from)].reverse().join("")) > 1 && phraseLength(plain.slice(to)) > 1;
}

/** 这串空格是在排版：把同一行里的几项隔开，或者本身就是一条要填的横线。 */
function laidOut(text: InlineText, from: number, to: number) {
  const { plain } = text, run = plain.slice(from, to);
  if (text.segments.some(segment => segment.underlined && segment.plainFrom < to && segment.plainFrom + segment.length > from)) return true;
  if (plain[from - 1] === OBJECT && plain[to] === OBJECT) return true;
  return gapWidth(run) >= WIDE_GAP || NEXT_ITEM.test(plain.slice(to));
}

/** 括号里只有空格，那是填空的地方，空格就是横线。 */
function insideBlankBrackets(plain: string, from: number, to: number) {
  let left = from - 1;
  while (left >= 0 && TYPED_SPACE.test(plain[left])) left -= 1;
  let right = to;
  while (right < plain.length && TYPED_SPACE.test(plain[right])) right += 1;
  const open = plain[left] ?? "", close = plain[right] ?? "";
  return (open === "（" || open === "(") && (close === "）" || close === ")");
}

/** 清掉这一处之后，前后各露一小段，清单上一眼能看出改了什么。 */
function preview(text: InlineText, from: number, to: number, keep: number) {
  const { plain } = text;
  const start = Math.max(0, from - 12), end = Math.min(plain.length, to + 12);
  const head = start > 0 ? "…" : "", tail = end < plain.length ? "…" : "";
  // 公式、图片写成看得懂的字，不留下一个认不出的方块。
  const shown = (left: number, right: number) => text.segments.flatMap(segment => {
    const first = Math.max(left, segment.plainFrom), last = Math.min(right, segment.plainFrom + segment.length);
    return last > first ? [segment.shown ?? plain.slice(first, last)] : [];
  }).join("");
  return {
    before: head + shown(start, end) + tail,
    after: head + shown(start, from) + " ".repeat(keep) + shown(to, end) + tail
  };
}

/** 一段里的三类空格：段首、段尾、段内多余。整段只有空格的不算——那是空行，归第四类。 */
function scanSpaces(block: ProseMirrorNode, position: number, kinds: ReadonlySet<ChalkLeeCleanupKind>, items: ChalkLeeCleanupItem[]) {
  const text = inlineText(block, position);
  const { plain } = text;
  if (!plain || /^[ \t\u3000]*$/.test(plain)) return;
  // 段落设了制表位，制表符就是用来对齐的，不算多余的空格。
  const aligned = Array.isArray(block.attrs.tabStops) && block.attrs.tabStops.length > 0;
  const push = (kind: ChalkLeeCleanupKind, from: number, to: number, keep: number) => {
    if (!kinds.has(kind) || to <= from || aligned && plain.slice(from, to).includes("\t")) return;
    items.push({
      kind,
      from: docPositionOf(text, from),
      to: docPositionOf(text, to),
      keep,
      ...preview(text, from, to, keep)
    });
  };

  const leading = kinds.has("leading") ? TYPED_RUN.exec(plain) : null;
  if (leading && leading.index === 0) push("leading", 0, leading[0].length, 0);
  const trailing = kinds.has("trailing") ? /[ \t\u3000]+$/.exec(plain) : null;
  if (trailing && !laidOut(text, trailing.index, trailing.index + 1) && trailing.index > (leading && leading.index === 0 ? leading[0].length - 1 : -1)) {
    push("trailing", trailing.index, plain.length, 0);
  }

  if (!kinds.has("inner")) return;
  // 段首段尾那两串已经算过，中间这一截里再找连着的空格。
  const start = leading && leading.index === 0 ? leading[0].length : 0;
  const end = trailing ? trailing.index : plain.length;
  // 标题，或者读起来像标题的一行：没有句末标点，也不长。
  const title = block.type.name === "heading" || plain.length <= 32 && !SENTENCE_END.test(plain) && !plain.includes(OBJECT);
  for (const match of plain.slice(start, end).matchAll(INNER_RUN)) {
    const from = start + (match.index ?? 0), to = from + match[0].length;
    if (SPECIAL_SPACE.test(match[0]) || insideBlankBrackets(plain, from, to) || laidOut(text, from, to)) continue;
    push("inner", from, to, keepsOneSpace(plain, from, to, title) ? 1 : 0);
  }
}

/** 空段落：没有字，或者只有空格。 */
function isBlankParagraph(node: ProseMirrorNode) {
  if (node.type.name !== "paragraph") return false;
  let blank = true;
  node.forEach(child => {
    if (!blank) return;
    if (!child.isText || !/^[ \t\u3000]*$/.test(child.text ?? "")) blank = false;
  });
  return blank;
}

/** 顶层连着空的段落，只留第一行：题目、盒子、表格里的空行不在这里，它们是书写位置。 */
function scanBlanks(doc: ProseMirrorNode, items: ChalkLeeCleanupItem[]) {
  let previousBlank = false;
  doc.forEach((node, offset) => {
    const blank = isBlankParagraph(node);
    if (blank && previousBlank) {
      items.push({ kind: "blank", from: offset, to: offset + node.nodeSize, keep: 0, before: "", after: "" });
    }
    previousBlank = blank;
  });
}

/**
 * 这一份里有多少处要清，每一类各多少，清完是什么样子。不改文档，只读一遍，给清单和「清理」按钮用。
 */
export function chalkLeeCleanupScan(doc: ProseMirrorNode, kinds: Iterable<ChalkLeeCleanupKind> = CHALKLEE_CLEANUP_KINDS): ChalkLeeCleanupPlan {
  const chosen = new Set(kinds);
  const items: ChalkLeeCleanupItem[] = [];
  if (chosen.has("leading") || chosen.has("trailing") || chosen.has("inner")) {
    doc.descendants((node, position) => {
      if (node.type.name !== "paragraph" && node.type.name !== "heading") return true;
      scanSpaces(node, position, chosen, items);
      // 段落里不会再有段落，别往下走。
      return false;
    });
  }
  if (chosen.has("blank")) scanBlanks(doc, items);
  const counts = Object.fromEntries(CHALKLEE_CLEANUP_KINDS.map(kind => [kind, 0])) as Record<ChalkLeeCleanupKind, number>;
  for (const item of items) counts[item.kind] += 1;
  return { items, counts };
}
