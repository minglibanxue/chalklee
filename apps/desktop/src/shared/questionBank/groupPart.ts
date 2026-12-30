/**
 * One subquestion of a group taken by itself into the basket, as a primary paper's 1. 选一选 holds several questions
 * that each stand alone under one instruction: the group's material and type go with it, so it still reads as it did
 * in its paper, and it becomes a group of its own holding only that subquestion. Its share of a summary answer the
 * group writes for all its subquestions, as （1）B（2）C, goes with it as its own answer.
 */

export type PartNode = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: PartNode[] };

const partOf = (node: PartNode, type: string) => node.content?.find(child => child.type === type);
const subquestionsOf = (group: PartNode) => partOf(group, "subQuestionList")?.content?.filter(child => child.type === "question") ?? [];
const continuesNumbers = (group: PartNode) => (group.attrs?.number as { mode?: string } | undefined)?.mode === "continue";

/** The group holding subquestion `subId` and the subquestion; null for an id that names no subquestion. */
export function findSubquestion(nodes: readonly PartNode[], subId: string): { group: PartNode; sub: PartNode } | null {
  for (const node of nodes) {
    if (node.type === "questionGroup") {
      const sub = subquestionsOf(node).find(child => child.attrs?.id === subId);
      if (sub) return { group: node, sub };
      continue;
    }
    if (node.type === "question" || !node.content) continue;
    const found = findSubquestion(node.content, subId);
    if (found) return found;
  }
  return null;
}

/**
 * Whether a subquestion means something without its group's other subquestions. One answered in a blank of the
 * material (完形填空, 七选五, 语法填空) does not, and options shared by all of them (信息匹配) belong to every one.
 */
export function subquestionStandsAlone(group: PartNode, sub: PartNode) {
  return !partOf(group, "optionGroup")?.content?.length && !(typeof sub.attrs?.sourceBlankId === "string" && sub.attrs.sourceBlankId);
}

const CIRCLED = 0x2474; // ⑴
const ENCLOSED = 0x2460; // ①

/** The ordinal a subquestion's label says, as 2 for (2), （2）, ⑵ or 2.; null for a label not counting so. */
function labelOrdinal(label: string): number | null {
  const written = label.trim();
  const plain = /^([（(]?)\s*(\d{1,3})\s*([)）]?)[.．、]?$/.exec(written);
  if (plain && Boolean(plain[1]) === Boolean(plain[3])) return Number(plain[2]);
  const code = written.length === 1 ? written.codePointAt(0)! : -1;
  if (code >= CIRCLED && code < CIRCLED + 20) return code - CIRCLED + 1;
  if (code >= ENCLOSED && code < ENCLOSED + 20) return code - ENCLOSED + 1;
  return null;
}

/** The label written the same way for another ordinal: (2) → (1), ⑵ → ⑴; the label itself when it does not count. */
function relabeled(label: string, ordinal: number): string {
  const written = label.trim();
  const plain = /^([（(]?)\s*(\d{1,3})\s*([)）]?)([.．、]?)$/.exec(written);
  if (plain && Boolean(plain[1]) === Boolean(plain[3])) return `${plain[1]}${ordinal}${plain[3]}${plain[4]}`;
  const code = written.length === 1 ? written.codePointAt(0)! : -1;
  if (ordinal <= 20 && code >= CIRCLED && code < CIRCLED + 20) return String.fromCodePoint(CIRCLED + ordinal - 1);
  if (ordinal <= 20 && code >= ENCLOSED && code < ENCLOSED + 20) return String.fromCodePoint(ENCLOSED + ordinal - 1);
  return label;
}

/** How each subquestion of a group counts, as its paper numbers it: its own label's ordinal, else its place. */
function ordinals(group: PartNode): number[] {
  return subquestionsOf(group).map((sub, index) => {
    const number = sub.attrs?.number as { mode?: string; label?: string } | undefined;
    return number?.mode === "fixed" && typeof number.label === "string" ? labelOrdinal(number.label) ?? index + 1 : index + 1;
  });
}

/** How the paper names subquestion `subId` after its group's number: 1(2), or 43 for one numbered on from the paper. */
export function subquestionNumber(group: PartNode, subId: string, groupNumber: string): string {
  const subs = subquestionsOf(group);
  const index = subs.findIndex(sub => sub.attrs?.id === subId);
  if (index < 0) return groupNumber;
  const number = subs[index].attrs?.number as { mode?: string; label?: string } | undefined;
  const label = number?.mode === "fixed" && typeof number.label === "string" && number.label.trim() ? number.label.trim() : `(${index + 1})`;
  return continuesNumbers(group) || !groupNumber ? label : `${groupNumber}${label}`;
}

/* ---------- a summary answer cut by subquestion ---------- */

type Place = { block: number; inline: number; start: number; end: number };

/** The region's text with each picture, formula or other block standing for one character, and where each piece lies. */
function regionText(region: PartNode) {
  let text = "";
  const places: Place[] = [];
  (region.content ?? []).forEach((block, blockIndex) => {
    if (block.type === "paragraph") {
      (block.content ?? []).forEach((inline, inlineIndex) => {
        const piece = inline.type === "text" && typeof inline.text === "string" ? inline.text : "￼";
        places.push({ block: blockIndex, inline: inlineIndex, start: text.length, end: text.length + piece.length });
        text += piece;
      });
    } else {
      places.push({ block: blockIndex, inline: -1, start: text.length, end: text.length + 1 });
      text += "￼";
    }
    text += "\n";
  });
  return { text, places };
}

const markerPattern = (ordinal: number) => new RegExp(`[（(]\\s*${ordinal}\\s*[)）]${ordinal <= 20 ? `|${String.fromCodePoint(CIRCLED + ordinal - 1)}` : ""}`, "g");

/**
 * Where a summary answer's part for each subquestion starts and ends, when it marks every subquestion in order, from
 * its very start, as （1）B（2）C or one paragraph each; null when it does not, as an analysis of the whole passage.
 */
function summaryParts(text: string, counts: readonly number[]): Array<{ from: number; to: number }> | null {
  if (counts.length < 2) return null;
  const marks: Array<{ start: number; end: number }> = [];
  let from = 0;
  for (const ordinal of counts) {
    const pattern = markerPattern(ordinal);
    pattern.lastIndex = from;
    const found = pattern.exec(text);
    if (!found) return null;
    marks.push({ start: found.index, end: found.index + found[0].length });
    from = found.index + found[0].length;
  }
  if (text.slice(0, marks[0].start).trim()) return null;
  return marks.map((mark, index) => ({ from: mark.end, to: marks[index + 1]?.start ?? text.length }));
}

const LEADING = /^[\s　:：.．、]+/;
const TRAILING = /[\s　;；,，、]+$/;

/** The region's blocks between two places of its text, each kept block given an id of its own for `subId`. */
function cutBlocks(region: PartNode, from: number, to: number, subId: string): PartNode[] {
  const { places } = regionText(region);
  const blocks = region.content ?? [];
  const result: PartNode[] = [];
  blocks.forEach((block, blockIndex) => {
    const own = places.filter(place => place.block === blockIndex);
    const ownId = typeof block.attrs?.id === "string" ? { ...block.attrs, id: `${block.attrs.id}~${subId}` } : block.attrs;
    if (block.type !== "paragraph") {
      if (own.some(place => place.start >= from && place.end <= to)) result.push({ ...structuredClone(block), ...(ownId ? { attrs: ownId } : {}) });
      return;
    }
    const content: PartNode[] = [];
    for (const place of own) {
      const inline = block.content![place.inline];
      if (inline.type === "text" && typeof inline.text === "string") {
        const start = Math.max(from, place.start), end = Math.min(to, place.end);
        if (start < end) content.push({ ...structuredClone(inline), text: inline.text.slice(start - place.start, end - place.start) });
      } else if (place.start >= from && place.end <= to) content.push(structuredClone(inline));
    }
    if (content.length) result.push({ ...block, ...(ownId ? { attrs: ownId } : {}), content });
  });
  // The marker's punctuation and the separator before the next one belong to neither part.
  const trim = (paragraph: PartNode | undefined, pattern: RegExp, first: boolean) => {
    const pieces = paragraph?.type === "paragraph" ? paragraph.content ?? [] : [];
    const piece = first ? pieces[0] : pieces[pieces.length - 1];
    if (piece?.type !== "text" || typeof piece.text !== "string") return;
    piece.text = piece.text.replace(pattern, "");
    if (!piece.text) pieces.splice(first ? 0 : pieces.length - 1, 1);
  };
  trim(result[0], LEADING, true);
  trim(result[result.length - 1], TRAILING, false);
  return result.filter(block => block.type !== "paragraph" || block.content?.length);
}

/* ---------- the part ---------- */

/** A copy of subquestion `sub` numbered as the `ordinal`th of a part; one numbered on from the paper keeps its number. */
function numberedSub(group: PartNode, sub: PartNode, ordinal: number): PartNode {
  const copy = structuredClone(sub);
  const number = copy.attrs?.number as { mode?: string; label?: string } | undefined;
  if (!continuesNumbers(group) && number?.mode === "fixed" && typeof number.label === "string") {
    copy.attrs = { ...copy.attrs, number: { ...number, label: relabeled(number.label, ordinal) } };
  }
  return copy;
}

/**
 * Subquestion `subId` of `group` as a group of its own: the group's material, type and look with only that
 * subquestion, numbered as the group's first. Its share of the group's summary answer or analysis becomes its own
 * when it has none; a summary that does not mark each subquestion stays with the group, as it speaks of all of them.
 * The group's score and note stay behind, as they were for all its subquestions. Null when `subId` is not one of
 * its subquestions or does not stand alone.
 */
export function questionGroupPart(group: PartNode, subId: string): PartNode | null {
  const subs = subquestionsOf(group);
  const index = subs.findIndex(sub => sub.attrs?.id === subId);
  if (index < 0 || !subquestionStandsAlone(group, subs[index])) return null;
  const sub = numberedSub(group, subs[index], 1);
  const counts = ordinals(group);
  const kept: PartNode[] = [];
  for (const type of ["questionAnswer", "questionAnalysis"] as const) {
    const region = partOf(group, type);
    if (!region?.content?.length) continue;
    const parts = summaryParts(regionText(region).text, counts);
    if (!parts) { kept.push(structuredClone(region)); continue; }
    const content = sub.content ?? (sub.content = []);
    if (content.some(child => child.type === type)) continue;
    const blocks = cutBlocks(region, parts[index].from, parts[index].to, subId);
    if (!blocks.length) continue;
    const own = { ...structuredClone(region), attrs: { ...region.attrs, id: `${String(region.attrs?.id ?? type)}~${subId}` }, content: blocks };
    // An answer comes before an analysis, both after the stem and options.
    const analysis = content.findIndex(child => child.type === "questionAnalysis");
    if (type === "questionAnswer" && analysis >= 0) content.splice(analysis, 0, own);
    else content.push(own);
  }
  const { note: _note, score: _score, ...attrs } = group.attrs ?? {};
  const list = partOf(group, "subQuestionList")!;
  return {
    ...group,
    attrs: { ...attrs, id: `${String(group.attrs?.id ?? "group")}~${subId}` },
    content: (group.content ?? []).flatMap(child => {
      if (child.type === "subQuestionList") {
        const preceding = (list.content ?? []).slice(0, list.content!.indexOf(subs[index])).filter(item => item.type === "questionMaterial");
        return [{ ...list, content: [...structuredClone(preceding), sub] }];
      }
      if (child.type === "questionAnswer" || child.type === "questionAnalysis") return kept.filter(region => region.type === child.type);
      return [structuredClone(child)];
    })
  };
}

/**
 * Parts of one group put in one after another become one group again, the subquestions in the order given and
 * numbered (1)(2)… among themselves, as a teacher taking 1(2) and 1(4) of 选一选 wants one 选一选 with both.
 */
export function mergeQuestionGroupParts(parts: readonly PartNode[]): PartNode {
  const [first, ...rest] = parts;
  if (!rest.length) return first;
  const list = partOf(first, "subQuestionList")!;
  const seen = new Set<string>();
  let number = 0;
  const items: PartNode[] = [];
  for (const part of parts) for (const item of partOf(part, "subQuestionList")?.content ?? []) {
    if (item.type === "question") items.push(numberedSub(first, item, ++number));
    else if (!seen.has(String(item.attrs?.id))) { seen.add(String(item.attrs?.id)); items.push(item); }
  }
  return {
    ...first,
    content: (first.content ?? []).map(child => child.type === "subQuestionList"
      ? { ...list, content: items }
      : child)
  };
}
