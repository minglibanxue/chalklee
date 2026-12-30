import { chalkLeeBoxedQuestionsByClass, isChalkLeeNumberedCategory, chalkLeeCategoryFixedName, chalkLeeCategoryNumberText, chalkLeeCategoryNumberWrapper, chalkLeeNumberStart, chalkLeeQuestionNumbering, chalkLeeQuestionCounter, type ChalkLeeStyleTable, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeCategoryCount, type ChalkLeeDocument, type ChalkLeeFrameNumber, type ChalkLeeFrameNumberSource, type ChalkLeeQuestionNumber } from "@chalklee/format";

type NumberedNode = { type?: string; attrs?: Record<string, unknown>; content?: NumberedNode[] };

/** `number` for a question that keeps its place in the paper: where `previous` began the numbers again, so does it. */
export function chalkLeeNumberKeepingStart<T extends object>(number: T, previous: unknown): T & { start?: number } {
  const start = chalkLeeNumberStart(previous);
  return start === null ? number : { ...number, start };
}

/**
 * True when top-level questions, read in order, print exactly 1, 2, 3…, again from where a section's numbers begin
 * again, and at least one of them stores that number as a fixed label. An automatic number
 * always prints its position, so it fits the sequence; a missing number reads
 * as automatic, like the editor schema default.
 */
export function chalkLeeFixedNumbersFollowSequence(numbers: readonly unknown[]) {
  const hasFixed = numbers.some(value => (value as { mode?: string } | null | undefined)?.mode === "fixed");
  let place = 0;
  return hasFixed && numbers.every(value => {
    place = chalkLeeNumberStart(value) ?? place + 1;
    return chalkLeeNumberShowsPosition(value, place - 1);
  });
}

/** True when a question number prints its position (0-based index + 1): automatic, missing, or that fixed label. */
export function chalkLeeNumberShowsPosition(value: unknown, index: number) {
  const number = value as { mode?: string; label?: unknown } | null | undefined;
  if (number == null || number.mode === "auto") return true;
  return number.mode === "fixed" && String(number.label ?? "").trim() === String(index + 1);
}

/**
 * Converted or pasted papers store the numbers they printed. When the paper's
 * questions read exactly 1, 2, 3… in order, those numbers are the paper's own
 * sequence, so they become automatic and follow later insertions, deletions and
 * moves. Anything else (an excerpt starting at 13, gaps, unnumbered questions)
 * stays as written. Returns the same document when nothing changes.
 */
export function chalkLeeSequentialNumbersAsAuto(original: ChalkLeeDocument): ChalkLeeDocument {
  // Boxes titled 例1, 例2 are numbered by their title; one around a single question numbers it by its 题类.
  const document = chalkLeeBoxedQuestionsByClass(chalkLeeBoxTitlesAsNumbers(original));
  const blocks = (document.content.content ?? []) as NumberedNode[];
  // Questions in a box count with the paper, except the one a numbered box names (例1) and those of a class numbered
  // apart (二类 例1).
  const { frames } = chalkLeeQuestionNumbers(blocks, document.appearance);
  const isQuestion = (block: NumberedNode) => (block.type === "question" || block.type === "questionGroup") && !frames.has(String(block.attrs?.id ?? ""))
    && !isChalkLeeNumberedCategory(block.attrs?.category);
  const questions = blocks.flatMap(block => block.type === "box" ? (block.content ?? []).filter(isQuestion) : isQuestion(block) ? [block] : []);
  if (!chalkLeeFixedNumbersFollowSequence(questions.map(question => question.attrs?.number))) return document;
  const automaticQuestions = new Set(questions);
  const automatic = (block: NumberedNode): NumberedNode => automaticQuestions.has(block) ? { ...block, attrs: { ...block.attrs, number: chalkLeeNumberKeepingStart({ mode: "auto" }, block.attrs?.number) } }
    : block.type === "box" && block.content?.some(child => automaticQuestions.has(child)) ? { ...block, content: block.content.map(automatic) } : block;
  return {
    ...document,
    content: { ...document.content, content: blocks.map(automatic) as ChalkLeeDocument["content"]["content"] }
  };
}

type BoxedNode = { type?: string; attrs?: Record<string, unknown>; content?: BoxedNode[] };

/**
 * A copy of a style beside the document's, as a box's numbering is changed: the ref of an equal style already there,
 * else a new ref after `ref`. Styles are only ever added, so earlier versions still find theirs.
 */
export function chalkLeeStyleCopy<T>(styles: Readonly<Record<string, T>>, ref: string, style: T, name = "numbered") {
  const signature = JSON.stringify(style);
  const existing = Object.entries(styles).find(([, value]) => JSON.stringify(value) === signature);
  if (existing) return { ref: existing[0], added: false };
  let target = `${ref}.${name}`;
  for (let suffix = 2; styles[target]; suffix++) target = `${ref}.${name}.${suffix}`;
  return { ref: target, added: true };
}

/** How a frame numbers its boxes: whether by their title, and then how (变式1-1) and whether in 【】. */
export type ChalkLeeFrameNumbering = Pick<ChalkLeeBoxFrame, "numbered" | "numberStyle" | "numberBrackets">;

/** A frame's numbering, as a box keeps it through another look; undefined when the frame never set it. */
export function chalkLeeFrameNumbering(frame: ChalkLeeBoxFrame | undefined): ChalkLeeFrameNumbering | undefined {
  if (frame?.numbered === undefined) return undefined;
  return { numbered: frame.numbered, ...(frame.numbered && frame.numberStyle ? { numberStyle: frame.numberStyle } : {}), ...(frame.numbered && frame.numberBrackets ? { numberBrackets: true } : {}) };
}

/** A frame that numbers its boxes as `numbering` says, and otherwise looks as it did. */
export function chalkLeeFrameWithNumbering(frame: ChalkLeeBoxFrame | undefined, numbering: ChalkLeeFrameNumbering): ChalkLeeBoxFrame {
  const { numbered: _numbered, numberStyle: _style, numberBrackets: _brackets, ...look } = frame ?? { label: "" };
  return { ...look, ...numbering };
}

const NUMBERED_TITLE = /^(.*?\D)\s*(\d{1,3})$/;

/**
 * Boxes titled 例1, 例2, 例3… in order, as converted handouts and framed questions of earlier versions are, are
 * numbered by their title from here on: the style takes the title 例 and numbers its boxes, so an example added or
 * removed later renumbers the rest, and a box's single question no longer takes a place among the paper's numbers.
 * Titles of one word are counted on their own (例 and 变式 apart). A style also used by boxes with other titles, or
 * whose numbering the teacher turned off, stays as it is. Returns the same document when nothing changes.
 */
export function chalkLeeBoxTitlesAsNumbers(document: ChalkLeeDocument): ChalkLeeDocument {
  const { boxStyles: styles = {}, defaults } = document.appearance;
  const boxes = ((document.content.content ?? []) as BoxedNode[]).filter(node => node.type === "box");
  const refOf = (node: BoxedNode) => String(node.attrs?.styleRef ?? defaults.boxStyleRef ?? "");
  type Entry = { node: BoxedNode; ref: string; prefix: string; count: number };
  const entries: Entry[] = [];
  const refPrefixes = new Map<string, Set<string>>();
  for (const node of boxes) {
    const ref = refOf(node), frame = styles[ref]?.frame;
    // A style whose numbering the teacher turned off keeps its titles as written.
    if (!frame || frame.numbered !== undefined) continue;
    const title = typeof node.attrs?.label === "string" ? node.attrs.label.trim() : null;
    const match = title === null ? null : NUMBERED_TITLE.exec(title);
    const prefix = match ? match[1].trim() : "";
    // A box of this style without such a title keeps the style as it is.
    if (!refPrefixes.has(ref)) refPrefixes.set(ref, new Set());
    refPrefixes.get(ref)!.add(match && prefix ? prefix : "\u0000");
    if (match && prefix) entries.push({ node, ref, prefix, count: Number(match[2]) });
  }
  const byPrefix = new Map<string, Entry[]>();
  for (const entry of entries) byPrefix.set(entry.prefix, [...(byPrefix.get(entry.prefix) ?? []), entry]);
  const changes = new Map<BoxedNode, string>();
  const nextStyles: Record<string, ChalkLeeBoxStyle> = { ...styles };
  for (const [prefix, group] of byPrefix) {
    if (!group.every((entry, index) => entry.count === index + 1)) continue;
    const refs = new Set(group.map(entry => entry.ref));
    if ([...refs].some(ref => refPrefixes.get(ref)!.size !== 1)) continue;
    const renamed = new Map<string, string>();
    for (const ref of refs) {
      const style = styles[ref];
      const numbered: ChalkLeeBoxStyle = { ...style, frame: { ...style.frame!, label: prefix, numbered: true } };
      // Only these boxes use the style, so it changes itself and the document keeps listing it once; the default
      // style is copied, or every box added later would be numbered too.
      if (ref !== defaults.boxStyleRef) {
        nextStyles[ref] = numbered;
        renamed.set(ref, ref);
        continue;
      }
      const copy = chalkLeeStyleCopy(nextStyles, ref, numbered);
      if (copy.added) nextStyles[copy.ref] = numbered;
      renamed.set(ref, copy.ref);
    }
    for (const entry of group) changes.set(entry.node, renamed.get(entry.ref)!);
  }
  if (!changes.size) return document;
  const rewrite = (node: BoxedNode): BoxedNode => {
    const ref = changes.get(node);
    if (ref === undefined) return node;
    const { label: _title, ...attrs } = node.attrs ?? {};
    return { ...node, attrs: { ...attrs, styleRef: ref } };
  };
  return {
    ...document,
    appearance: { ...document.appearance, boxStyles: nextStyles },
    content: { ...document.content, content: (document.content.content as BoxedNode[]).map(rewrite) as ChalkLeeDocument["content"]["content"] }
  };
}

type NumberedBlock = { type?: string; attrs?: Record<string, unknown>; content?: NumberedBlock[] };

export interface ChalkLeeRunQuestion {
  id: string;
  number: unknown;
  /** Nothing but empty lines lies between it and the question before it. */
  adjacentToPrevious: boolean;
}

/**
 * Fixed numbers that run on in order, such as an excerpt numbered 4, 5, 6, 7,
 * or homework numbered A1, A2, A3 and examples 例1, 例2 one after another,
 * behave like automatic numbers when questions are added or removed: new
 * automatic questions beside the run join it (preferring the question just
 * above them), and the run is renumbered from its first number. Runs the edit
 * did not touch, other runs (a section restarting at 1) and automatic numbers
 * stay as they are. Returns the questions of `after`, by index, whose label changes.
 */
export function chalkLeeFixedNumberRunChanges(
  before: readonly Pick<ChalkLeeRunQuestion, "id" | "number">[],
  after: readonly ChalkLeeRunQuestion[],
  /** Questions moved by the edit: they leave their run and join the one at their new place. */
  moved: ReadonlySet<string> = new Set(),
  /**
   * Questions in a group that continues the paper's numbers: one put into such a group (合成一道题) still takes the
   * paper's number it had, so it has not left its run.
   */
  continuing: ReadonlySet<string> = new Set(),
  /** The new questions were cut and pasted with their numbers: beside a run numbered alike, they join it too. */
  pasted = false
): Array<{ index: number; label: string }> {
  // A library replacement has a fresh id but takes the old question's
  // number. Treating it as a deletion would close a gap that isn't there.
  if (!moved.size && before.length === after.length && before.every((old, i) => {
    if (old.id === after[i].id) return true;
    const a = old.number as { mode?: string; label?: string } | null;
    const b = after[i].number as typeof a;
    return (a?.mode === "fixed" && b?.mode === "fixed" && a.label === b.label)
      || (isAutomatic(a) && isAutomatic(b));
  })) return [];
  type Run = { start: number; before: string; after: string };
  const runOf = new Map<string, Run>();
  let run: Run | null = null;
  let previous = 0;
  for (const question of before) {
    const found = fixedRunNumber(question.number);
    if (!found) { run = null; continue; }
    if (!run || found.number !== previous + 1 || found.before !== run.before || found.after !== run.after) run = { start: found.number, before: found.before, after: found.after };
    runOf.set(question.id, run);
    previous = found.number;
  }
  const beforeIds = new Set(before.map(question => question.id));
  const afterIds = new Set(after.map(question => question.id));
  const affected = new Set<Run>();
  for (const question of before) {
    const leftRun = (afterIds.has(question.id) || continuing.has(question.id)) && !moved.has(question.id) ? undefined : runOf.get(question.id);
    if (leftRun) affected.add(leftRun);
  }
  const member = after.map(question => moved.has(question.id) ? undefined : runOf.get(question.id));
  const joins = (index: number) => {
    const { id, number } = after[index];
    return moved.has(id) ? runOf.has(id) : !beforeIds.has(id) && (isAutomatic(number) || pasted && fixedRunNumber(number) !== null);
  };
  // 例3 put beside 例1 and 例2 counts on from them; beside 4 and 5 it is still 例3.
  const takes = (index: number, run: Run) => {
    const own = moved.has(after[index].id) ? null : fixedRunNumber(after[index].number);
    return !own || own.before === run.before && own.after === run.after;
  };
  for (let start = 0; start < after.length; start += 1) {
    if (!joins(start)) continue;
    let end = start;
    while (end + 1 < after.length && joins(end + 1)) end += 1;
    const above = start - 1;
    const below = end + 1 < after.length ? end + 1 : -1;
    const anchor = above >= 0 && after[start].adjacentToPrevious ? above
      : below >= 0 && after[below].adjacentToPrevious ? below
      : above >= 0 ? above : below;
    const joined = anchor >= 0 ? member[anchor] : undefined;
    if (joined) {
      for (let index = start; index <= end; index += 1) if (takes(index, joined)) member[index] = joined;
      affected.add(joined);
    }
    start = end;
  }
  const next = new Map<Run, number>();
  const changes: Array<{ index: number; label: string }> = [];
  after.forEach((question, index) => {
    const joined = member[index];
    if (!joined || !affected.has(joined)) return;
    const number = next.get(joined) ?? joined.start;
    next.set(joined, number + 1);
    const label = `${joined.before}${number}${joined.after}`;
    if ((question.number as { mode?: string; label?: unknown } | null)?.mode !== "fixed" || String((question.number as { label?: unknown }).label ?? "").trim() !== label) changes.push({ index, label });
  });
  return changes;
}

/** A question of the paper as chalkLeeNumberStartChanges reads it. */
export interface ChalkLeeStartQuestion extends ChalkLeeRunQuestion {
  /** Its 题类, whose questions are counted apart (例1); anything else counts with the paper. */
  category: unknown;
}

/**
 * Where a section's numbers begin again once an edit has changed the paper's questions. The first question of the
 * section holds the `start`; when it is deleted, moved away or made another 题类, the next question of the section has
 * it, and a question put before it, under the section's heading, takes it over. Beside the question above it, a new
 * question counts on from that one. The paper's first section begins at 1 without saying so, and says so once another
 * is put before it. Returns the questions of `after`, by index, whose start changes, null for one that no longer has
 * it. A start the edit itself took off or set stays so.
 */
export function chalkLeeNumberStartChanges(
  before: readonly Omit<ChalkLeeStartQuestion, "adjacentToPrevious">[],
  after: readonly ChalkLeeStartQuestion[],
  /** Questions moved by the edit, where it says so; others are told by their order. */
  moved: ReadonlySet<string> = new Set()
): Array<{ index: number; start: number | null }> {
  const startOf = (question: { number: unknown }) => chalkLeeNumberStart(question.number);
  if (!before.some(question => startOf(question) !== null) && !after.some(question => startOf(question) !== null)) return [];
  const sequenceOf = (question: { category: unknown }) => isChalkLeeNumberedCategory(question.category) ? question.category : 1;
  if (before.length === after.length && before.every((question, index) => question.id === after[index].id && sequenceOf(question) === sequenceOf(after[index]))) return [];
  const place = new Map(before.map((question, index) => [question.id, index]));
  const stays = after.map(question => {
    const index = moved.has(question.id) ? undefined : place.get(question.id);
    return index !== undefined && sequenceOf(before[index]) === sequenceOf(question);
  });
  // The sections of each sequence as they were: the question that began the numbers again, and those after it.
  const sections: Array<{ sequence: number; start: number; ids: string[] }> = [];
  const open = new Map<number, (typeof sections)[number]>(), firstOnes = new Map<number, Set<string>>();
  for (const question of before) {
    const sequence = sequenceOf(question), start = startOf(question);
    if (start !== null) { const section = { sequence, start, ids: [] as string[] }; sections.push(section); open.set(sequence, section); }
    const section = open.get(sequence);
    if (section) section.ids.push(question.id);
    else firstOnes.set(sequence, (firstOnes.get(sequence) ?? new Set()).add(question.id));
  }
  const at = new Map(after.map((question, index) => [question.id, index]));
  const strays = outOfOrder(after.flatMap((question, index) => stays[index] ? [place.get(question.id)!] : []));
  if (strays.size) {
    // A section moved whole keeps its start; a question moved out of its section leaves the start there.
    for (const ids of [...firstOnes.values(), ...sections.map(section => section.ids)]) {
      const left = [...ids].filter(id => stays[at.get(id) ?? -1]);
      if (left.length > 1 && left.every(id => strays.has(place.get(id)!))) for (const id of left) strays.delete(place.get(id)!);
    }
    after.forEach((question, index) => { if (stays[index] && strays.has(place.get(question.id)!)) stays[index] = false; });
  }
  const starts = after.map(startOf);
  const previousOf = (index: number) => {
    let previous = index - 1;
    while (previous >= 0 && sequenceOf(after[previous]) !== sequenceOf(after[index])) previous--;
    return previous;
  };
  /** Nothing but empty lines and questions counted apart lies between the two. */
  const adjacent = (from: number, to: number) => after.slice(from + 1, to + 1).every(question => question.adjacentToPrevious);
  for (const { start, ids } of sections) {
    const holder = at.get(ids[0]);
    if (holder !== undefined && stays[holder]) continue;
    if (holder !== undefined && starts[holder] === start) starts[holder] = null;
    const next = ids.map(id => at.get(id)).filter((index): index is number => index !== undefined && stays[index]).sort((a, b) => a - b)[0];
    if (next === undefined || starts[next] !== null) continue;
    // What was put in the holder's place, as a question replaced from the library or a group merged from several, has it.
    let taken = false;
    for (let index = previousOf(next); index >= 0 && !stays[index] && !taken; index = previousOf(index)) taken = starts[index] !== null;
    if (!taken) starts[next] = start;
  }
  after.forEach((_question, index) => {
    if (starts[index] === null || !stays[index]) return;
    let first = index;
    for (let previous = previousOf(first); previous >= 0 && !stays[previous] && starts[previous] === null; previous = previousOf(first)) first = previous;
    if (first === index || !adjacent(first, index)) return;
    const above = previousOf(first);
    if (above >= 0 && adjacent(above, first)) return;
    starts[first] = starts[index];
    starts[index] = null;
  });
  for (const ids of firstOnes.values()) {
    const first = after.findIndex((question, index) => stays[index] && ids.has(question.id));
    if (first < 0 || starts[first] !== null) continue;
    const above = previousOf(first);
    let begins = above;
    while (begins >= 0 && starts[begins] === null) begins = previousOf(begins);
    if (begins >= 0 && !adjacent(above, first)) starts[first] = 1;
  }
  return starts.flatMap((start, index) => start === startOf(after[index]) ? [] : [{ index, start }]);
}

/** The values to take out for the rest to rise: all but the longest rising run. */
function outOfOrder(values: readonly number[]): Set<number> {
  const strays = new Set(values);
  if (values.every((value, index) => index === 0 || value > values[index - 1])) return new Set();
  const tails: number[] = [], before = new Array<number>(values.length).fill(-1);
  values.forEach((value, index) => {
    let low = 0, high = tails.length;
    while (low < high) { const middle = (low + high) >> 1; if (values[tails[middle]] < value) low = middle + 1; else high = middle; }
    if (low) before[index] = tails[low - 1];
    tails[low] = index;
  });
  for (let index = tails.at(-1) ?? -1; index >= 0; index = before[index]) strays.delete(values[index]);
  return strays;
}

/** A question's number with its start as given, null taking it off. */
export function chalkLeeNumberWithStart(number: unknown, start: number | null): ChalkLeeQuestionNumber {
  const { start: _start, ...rest } = (number && typeof number === "object" ? number : { mode: "auto" }) as ChalkLeeQuestionNumber;
  return (start === null ? rest : { ...rest, start }) as ChalkLeeQuestionNumber;
}

/** chalkLeeNumberStartChanges on a stored document: its questions, those in boxes with the rest. */
function withNumberStarts(before: ChalkLeeDocument, edited: ChalkLeeDocument): ChalkLeeDocument {
  const questions = startQuestions(edited);
  const changes = new Map(chalkLeeNumberStartChanges(startQuestions(before), questions).map(({ index, start }) => [questions[index].block, start]));
  if (!changes.size) return edited;
  const written = (block: NumberedBlock): NumberedBlock => {
    const start = changes.get(block);
    if (start !== undefined) return { ...block, attrs: { ...block.attrs, number: chalkLeeNumberWithStart(block.attrs?.number, start) } };
    return block.type === "box" && block.content?.some(child => changes.has(child)) ? { ...block, content: block.content.map(written) } : block;
  };
  return { ...edited, content: { ...edited.content, content: ((edited.content.content ?? []) as NumberedBlock[]).map(written) as ChalkLeeDocument["content"]["content"] } };
}

function startQuestions(document: ChalkLeeDocument) {
  const blocks = (document.content.content ?? []) as NumberedBlock[];
  // The question a numbered box names (例1) stands between the paper's numbers without taking one.
  const { frames } = chalkLeeQuestionNumbers(blocks as PlacedNode[], document.appearance);
  const questions: Array<ChalkLeeStartQuestion & { block: NumberedBlock }> = [];
  let onlyEmptyLines = true;
  const walk = (nodes: readonly NumberedBlock[]) => {
    for (const block of nodes) {
      if (frames.has(String(block.attrs?.id ?? ""))) onlyEmptyLines = false;
      else if (isQuestionBlock(block)) {
        questions.push({ id: String(block.attrs?.id ?? ""), number: block.attrs?.number, category: block.attrs?.category, adjacentToPrevious: questions.length > 0 && onlyEmptyLines, block });
        onlyEmptyLines = true;
      } else if (block.type === "box") {
        onlyEmptyLines = false;
        walk(block.content ?? []);
        onlyEmptyLines = false;
      } else if (!(block.type === "paragraph" && !block.content?.length)) onlyEmptyLines = false;
    }
  };
  walk(blocks);
  return questions;
}

/**
 * chalkLeeFixedNumberRunChanges applied to a document edited outside the editor
 * (ChalkLee AI, external agents): the paper's questions and each group's subquestions. Sections whose numbers begin
 * again go on doing so (chalkLeeNumberStartChanges).
 */
export function chalkLeeFixedNumberRunsAfterEdit(before: ChalkLeeDocument, edited: ChalkLeeDocument): ChalkLeeDocument {
  const after = withNumberStarts(before, edited);
  const previousLists = new Map<string, NumberedBlock[]>();
  const collect = (blocks: NumberedBlock[], key: string) => {
    previousLists.set(key, blocks);
    for (const block of blocks) if (block.type === "questionGroup") for (const child of block.content ?? []) if (child.type === "subQuestionList") collect(child.content ?? [], String(child.attrs?.id ?? ""));
  };
  collect((before.content.content ?? []) as NumberedBlock[], "doc");
  const continuing = chalkLeeContinuingQuestionIds((after.content.content ?? []) as NumberedBlock[]);
  // A blank in a passage shows the number of the question that answers it.
  const blankLabels = new Map<string, string>();
  const relabel = (blocks: NumberedBlock[], key: string): NumberedBlock[] => {
    const changes = chalkLeeFixedNumberRunChanges(chalkLeeRunQuestions(previousLists.get(key) ?? []), chalkLeeRunQuestions(blocks), undefined, continuing);
    const questions = blocks.filter(isQuestionBlock);
    const labels = new Map(changes.map(({ index, label }) => [questions[index], label]));
    const result = blocks.map(block => {
      let next = block;
      const label = labels.get(block);
      if (label !== undefined) {
        if (typeof block.attrs?.sourceBlankId === "string" && block.attrs.sourceBlankId) blankLabels.set(block.attrs.sourceBlankId, label);
        next = { ...block, attrs: { ...block.attrs, number: { ...(block.attrs?.number as object | undefined), mode: "fixed", label } } };
      }
      if (block.type !== "questionGroup" || !next.content) return next;
      const content = next.content.map(child => {
        if (child.type !== "subQuestionList") return child;
        const list = relabel(child.content ?? [], String(child.attrs?.id ?? ""));
        return list === child.content ? child : { ...child, content: list };
      });
      return content.every((child, index) => child === next.content![index]) ? next : { ...next, content };
    });
    return result.every((block, index) => block === blocks[index]) ? blocks : result;
  };
  const blocks = (after.content.content ?? []) as NumberedBlock[];
  const relabeled = relabel(blocks, "doc");
  if (relabeled === blocks) return after;
  const withBlankLabels = (block: NumberedBlock): NumberedBlock => block.type === "blank" && blankLabels.has(String(block.attrs?.id))
    ? { ...block, attrs: { ...block.attrs, label: blankLabels.get(String(block.attrs?.id)) } }
    : block.content ? { ...block, content: block.content.map(withBlankLabels) } : block;
  return {
    ...after,
    content: { ...after.content, content: (blankLabels.size ? relabeled.map(withBlankLabels) : relabeled) as ChalkLeeDocument["content"]["content"] }
  };
}

/** The subquestions of groups that continue the paper's numbers, in the body or a box. */
function chalkLeeContinuingQuestionIds(blocks: readonly NumberedBlock[]): Set<string> {
  const ids = new Set<string>();
  const visit = (nodes: readonly NumberedBlock[]) => {
    for (const block of nodes) {
      if (block.type === "box") visit(block.content ?? []);
      if (block.type !== "questionGroup" || (block.attrs?.number as { mode?: string } | undefined)?.mode !== "continue") continue;
      for (const part of block.content ?? []) if (part.type === "subQuestionList") for (const question of part.content ?? []) ids.add(String(question.attrs?.id ?? ""));
    }
  };
  visit(blocks);
  return ids;
}

export function chalkLeeRunQuestions(blocks: readonly NumberedBlock[]): ChalkLeeRunQuestion[] {
  const questions: ChalkLeeRunQuestion[] = [];
  let onlyEmptyLines = true;
  for (const block of blocks) {
    if (isQuestionBlock(block)) {
      questions.push({ id: String(block.attrs?.id ?? ""), number: block.attrs?.number, adjacentToPrevious: questions.length > 0 && onlyEmptyLines });
      onlyEmptyLines = true;
    } else if (!(block.type === "paragraph" && !block.content?.length)) {
      onlyEmptyLines = false;
    }
  }
  return questions;
}

function isQuestionBlock(block: NumberedBlock) {
  return block.type === "question" || block.type === "questionGroup";
}

function isAutomatic(value: unknown) {
  const number = value as { mode?: string } | null | undefined;
  return number == null || number.mode === "auto";
}

/** Keep the printed wrapper when continuing fixed numbers such as (4), （4）, A4, 例4 and 【例4】. */
function fixedRunNumber(value: unknown): { before: string; number: number; after: string } | null {
  const number = value as { mode?: string; label?: unknown } | null | undefined;
  if (number?.mode !== "fixed") return null;
  const label = String(number.label ?? "").trim();
  const part = label.match(/^([（(]\s*)(\d{1,4})(\s*[）)])$/);
  if (part) return { before: part[1], number: Number(part[2]), after: part[3] };
  const found = label.match(/^(【?[A-Za-z\p{Script=Han}]*)(\d{1,4})(】?)$/u);
  if (!found || found[1].startsWith("【") !== Boolean(found[3])) return null;
  return { before: found[1], number: Number(found[2]), after: found[3] };
}

type PlacedNode = { type?: string; attrs?: { id?: unknown; number?: { mode?: string } | null; styleRef?: unknown; label?: unknown; category?: unknown } | null; content?: PlacedNode[] };

/**
 * The number each question and group takes, by id, counted as the paper prints them (see chalkLeeQuestionCounter):
 * the automatic number it shows, or the place a fixed or hidden number stands in. A group that leaves its numbers
 * to its subquestions has none, nor does the question a numbered box names: `frames` has those (例1, 例2), and
 * `boxes` the numbered boxes themselves. `categories` gives the place of each question among the questions of its
 * own 题类, as 例1 and 练习1 are counted, with the count a 变式2-1 follows. `names` is the number a question prints in
 * words rather than as the paper's count: the title of the box naming it, or its 题类's, as 例1.
 */
export function chalkLeeQuestionNumbers(content: readonly unknown[], styles?: ChalkLeeFrameNumberSource) {
  const counter = chalkLeeQuestionCounter(styles), places = new Map<string, number>(), frames = new Map<string, ChalkLeeFrameNumber>();
  const boxes = new Map<string, ChalkLeeFrameNumber>(), categories = new Map<string, ChalkLeeCategoryCount>(), names = new Map<string, string>();
  const table = styles?.styles as ChalkLeeStyleTable | undefined;
  const visit = (nodes: readonly PlacedNode[], next: (node: PlacedNode) => number | null, paper: boolean) => {
    for (const node of nodes) {
      if (node.type === "question" || node.type === "questionGroup") {
        const place = next(node);
        if (place !== null) places.set(String(node.attrs?.id ?? ""), place);
        const id = String(node.attrs?.id ?? ""), category = counter.category(node);
        if (category !== null) {
          categories.set(id, category);
          const number = node.attrs?.number as { mode?: string; label?: unknown } | undefined, look = chalkLeeQuestionNumbering(table, node.attrs);
          const written = number?.mode === "fixed" ? String(number.label ?? "").trim() : "";
          // A number of its own is written as its class writes its numbers, as on the paper (5 as 例5).
          if (look && written) {
            const { open, close } = chalkLeeCategoryNumberWrapper(look);
            names.set(id, `${open}${chalkLeeCategoryFixedName(look, written, category.lead)}${close}`);
          } else if (look && number?.mode !== "fixed" && number?.mode !== "none") names.set(id, chalkLeeCategoryNumberText(look, category.count, category.lead));
        }
        const framed = paper ? counter.frame(node) : null;
        if (framed) { frames.set(id, framed); names.set(id, framed.name); }
      }
      if (node.type === "box") {
        const numbered = counter.box(node, node.content ?? []);
        if (numbered) boxes.set(String(node.attrs?.id ?? ""), numbered);
        visit(node.content ?? [], next, paper);
      }
      if (node.type === "questionGroup") {
        const sub = counter.group(node);
        for (const part of node.content ?? []) if (part.type === "subQuestionList") visit(part.content ?? [], sub, false);
      }
    }
  };
  visit(content as PlacedNode[], node => counter.next(node), true);
  return { places, frames, boxes, categories, names };
}

/** The paper's number of each question and group, by id: see chalkLeeQuestionNumbers. */
export function chalkLeeQuestionPlaces(content: readonly unknown[], styles?: ChalkLeeFrameNumberSource): Map<string, number> {
  return chalkLeeQuestionNumbers(content, styles).places;
}
