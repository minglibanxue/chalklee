import { chalkLeeNumberingFrame, chalkLeeQuestionCounter, type ChalkLeeDocument, type ChalkLeeFrameNumber, type ChalkLeeFrameNumberSource, type ChalkLeeQuestionStyle } from "@chalklee/format";

type NumberedNode = { type?: string; attrs?: Record<string, unknown> };

/**
 * True when top-level questions, read in order, print exactly 1, 2, 3… and at
 * least one of them stores that number as a fixed label. An automatic number
 * always prints its position, so it fits the sequence; a missing number reads
 * as automatic, like the editor schema default.
 */
export function chalkLeeFixedNumbersFollowSequence(numbers: readonly unknown[]) {
  const hasFixed = numbers.some(value => (value as { mode?: string } | null | undefined)?.mode === "fixed");
  return hasFixed && numbers.every(chalkLeeNumberShowsPosition);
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
  const document = chalkLeeFrameTitlesAsNumbers(original);
  const blocks = (document.content.content ?? []) as NumberedNode[];
  // Questions their frame numbers (例1, 例2) take no place among the paper's.
  const questions = blocks.filter(block => (block.type === "question" || block.type === "questionGroup") && !chalkLeeNumberingFrame(block, document.appearance));
  if (!chalkLeeFixedNumbersFollowSequence(questions.map(question => question.attrs?.number))) return document;
  return {
    ...document,
    content: {
      ...document.content,
      content: blocks.map(block => questions.includes(block) ? { ...block, attrs: { ...block.attrs, number: { mode: "auto" } } } : block) as ChalkLeeDocument["content"]["content"]
    }
  };
}

type FramedNode = { type?: string; attrs?: Record<string, unknown>; content?: FramedNode[] };

/** The paper's questions and groups, boxes included, in reading order: those the paper's numbers count. */
function paperQuestions(blocks: readonly FramedNode[]): FramedNode[] {
  return blocks.flatMap(block => block.type === "box" ? (block.content ?? []).filter(isQuestionNode)
    : isQuestionNode(block) ? [block] : []);
}

const isQuestionNode = (node: FramedNode) => node.type === "question" || node.type === "questionGroup";

/**
 * A copy of a question style beside the document's, as frames are changed: the ref of an equal style already there,
 * else a new ref after `ref`. Styles are only ever added, so earlier versions still find theirs.
 */
export function chalkLeeQuestionStyleCopy(styles: Readonly<Record<string, ChalkLeeQuestionStyle>>, ref: string, style: ChalkLeeQuestionStyle, name = "numbered") {
  const signature = JSON.stringify(style);
  const existing = Object.entries(styles).find(([, value]) => JSON.stringify(value) === signature);
  if (existing) return { ref: existing[0], added: false };
  let target = `${ref}.${name}`;
  for (let suffix = 2; styles[target]; suffix++) target = `${ref}.${name}.${suffix}`;
  return { ref: target, added: true };
}

const NUMBERED_TITLE = /^(.*?\D)\s*(\d{1,3})$/;

/**
 * Framed questions titled 例1, 例2, 例3… in order, as converted handouts are, are numbered by their frame from here
 * on: the frame takes the title 例 and numbers its questions, so an example added or removed later renumbers the
 * rest, and the examples no longer take places among the paper's numbers. Titles of one word are counted on their
 * own (例 and 变式 apart). A style also used by questions with other titles, or whose numbering the teacher turned
 * off, stays as it is. Returns the same document when nothing changes.
 */
export function chalkLeeFrameTitlesAsNumbers(document: ChalkLeeDocument): ChalkLeeDocument {
  const { questionStyles: styles, defaults } = document.appearance;
  const questions = paperQuestions((document.content.content ?? []) as FramedNode[]);
  const refOf = (node: FramedNode) => String(node.attrs?.styleRef ?? defaults.questionStyleRef ?? "");
  type Entry = { node: FramedNode; ref: string; prefix: string; count: number };
  const entries: Entry[] = [];
  const refPrefixes = new Map<string, Set<string>>();
  for (const node of questions) {
    const ref = refOf(node), frame = styles[ref]?.frame;
    // A frame whose numbering the teacher turned off keeps its titles as written.
    if (!frame || frame.numbered !== undefined) continue;
    const title = typeof node.attrs?.frameLabel === "string" ? node.attrs.frameLabel.trim() : null;
    const match = title === null ? null : NUMBERED_TITLE.exec(title);
    const prefix = match ? match[1].trim() : "";
    // A question of this style without such a title keeps the style as it is.
    if (!refPrefixes.has(ref)) refPrefixes.set(ref, new Set());
    refPrefixes.get(ref)!.add(match && prefix ? prefix : "\u0000");
    if (match && prefix) entries.push({ node, ref, prefix, count: Number(match[2]) });
  }
  const byPrefix = new Map<string, Entry[]>();
  for (const entry of entries) byPrefix.set(entry.prefix, [...(byPrefix.get(entry.prefix) ?? []), entry]);
  const changes = new Map<FramedNode, string>();
  const nextStyles: Record<string, ChalkLeeQuestionStyle> = { ...styles };
  for (const [prefix, group] of byPrefix) {
    if (!group.every((entry, index) => entry.count === index + 1)) continue;
    const refs = new Set(group.map(entry => entry.ref));
    if ([...refs].some(ref => refPrefixes.get(ref)!.size !== 1)) continue;
    const renamed = new Map<string, string>();
    for (const ref of refs) {
      const style = styles[ref];
      const numbered: ChalkLeeQuestionStyle = { ...style, frame: { ...style.frame!, label: prefix, numbered: true } };
      const copy = chalkLeeQuestionStyleCopy(nextStyles, ref, numbered);
      if (copy.added) nextStyles[copy.ref] = numbered;
      renamed.set(ref, copy.ref);
    }
    for (const entry of group) changes.set(entry.node, renamed.get(entry.ref)!);
  }
  if (!changes.size) return document;
  const rewrite = (node: FramedNode): FramedNode => {
    const ref = changes.get(node);
    if (ref !== undefined) {
      const { frameLabel: _title, ...attrs } = node.attrs ?? {};
      return { ...node, attrs: { ...attrs, styleRef: ref } };
    }
    return node.type === "box" && node.content ? { ...node, content: node.content.map(rewrite) } : node;
  };
  return {
    ...document,
    appearance: { ...document.appearance, questionStyles: nextStyles },
    content: { ...document.content, content: (document.content.content as FramedNode[]).map(rewrite) as ChalkLeeDocument["content"]["content"] }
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
  moved: ReadonlySet<string> = new Set()
): Array<{ index: number; label: string }> {
  type Run = { start: number };
  const runOf = new Map<string, Run>();
  let run: Run | null = null;
  let previous = 0;
  for (const question of before) {
    const number = fixedInteger(question.number);
    if (number === null) { run = null; continue; }
    if (!run || number !== previous + 1) run = { start: number };
    runOf.set(question.id, run);
    previous = number;
  }
  const beforeIds = new Set(before.map(question => question.id));
  const afterIds = new Set(after.map(question => question.id));
  const affected = new Set<Run>();
  for (const question of before) {
    const leftRun = afterIds.has(question.id) && !moved.has(question.id) ? undefined : runOf.get(question.id);
    if (leftRun) affected.add(leftRun);
  }
  const member = after.map(question => moved.has(question.id) ? undefined : runOf.get(question.id));
  const joins = (index: number) => {
    const { id, number } = after[index];
    return moved.has(id) ? runOf.has(id) : !beforeIds.has(id) && isAutomatic(number);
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
      for (let index = start; index <= end; index += 1) member[index] = joined;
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
    if (fixedInteger(question.number) !== number) changes.push({ index, label: String(number) });
  });
  return changes;
}

/**
 * chalkLeeFixedNumberRunChanges applied to a document edited outside the editor
 * (ChalkLee AI, external agents): the paper's questions and each group's subquestions.
 */
export function chalkLeeFixedNumberRunsAfterEdit(before: ChalkLeeDocument, after: ChalkLeeDocument): ChalkLeeDocument {
  const previousLists = new Map<string, NumberedBlock[]>();
  const collect = (blocks: NumberedBlock[], key: string) => {
    previousLists.set(key, blocks);
    for (const block of blocks) if (block.type === "questionGroup") for (const child of block.content ?? []) if (child.type === "subQuestionList") collect(child.content ?? [], String(child.attrs?.id ?? ""));
  };
  collect((before.content.content ?? []) as NumberedBlock[], "doc");
  // A blank in a passage shows the number of the question that answers it.
  const blankLabels = new Map<string, string>();
  const relabel = (blocks: NumberedBlock[], key: string): NumberedBlock[] => {
    const paper = key === "doc";
    const changes = chalkLeeFixedNumberRunChanges(chalkLeeRunQuestions(previousLists.get(key) ?? [], paper ? before.appearance : undefined), chalkLeeRunQuestions(blocks, paper ? after.appearance : undefined));
    const questions = blocks.filter(block => isQuestionBlock(block) && !(paper && chalkLeeNumberingFrame(block, after.appearance)));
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

export function chalkLeeRunQuestions(blocks: readonly NumberedBlock[], styles?: ChalkLeeFrameNumberSource): ChalkLeeRunQuestion[] {
  const questions: ChalkLeeRunQuestion[] = [];
  let onlyEmptyLines = true;
  for (const block of blocks) {
    // A question its frame numbers (例1) stands between the paper's numbers without taking one.
    if (isQuestionBlock(block) && !(styles && chalkLeeNumberingFrame(block, styles))) {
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

function fixedInteger(value: unknown) {
  const number = value as { mode?: string; label?: unknown } | null | undefined;
  const label = String(number?.label ?? "").trim();
  return number?.mode === "fixed" && /^\d+$/.test(label) ? Number(label) : null;
}

type PlacedNode = { type?: string; attrs?: { id?: unknown; number?: { mode?: string } | null } | null; content?: PlacedNode[] };

/**
 * The number each question and group takes, by id, counted as the paper prints them (see chalkLeeQuestionCounter):
 * the automatic number it shows, or the place a fixed or hidden number stands in. A group that leaves its numbers
 * to its subquestions has none, nor does a question its frame numbers: `frames` has those (例1, 例2).
 */
export function chalkLeeQuestionNumbers(content: readonly unknown[], styles?: ChalkLeeFrameNumberSource) {
  const counter = chalkLeeQuestionCounter(styles), places = new Map<string, number>(), frames = new Map<string, ChalkLeeFrameNumber>();
  const visit = (nodes: readonly PlacedNode[], next: (node: PlacedNode) => number | null, paper: boolean) => {
    for (const node of nodes) {
      if (node.type === "question" || node.type === "questionGroup") {
        const place = next(node);
        if (place !== null) places.set(String(node.attrs?.id ?? ""), place);
        const framed = paper ? counter.frame(node) : null;
        if (framed) frames.set(String(node.attrs?.id ?? ""), framed);
      }
      if (node.type === "box") visit(node.content ?? [], next, paper);
      if (node.type === "questionGroup") {
        const sub = counter.group(node);
        for (const part of node.content ?? []) if (part.type === "subQuestionList") visit(part.content ?? [], sub, false);
      }
    }
  };
  visit(content as PlacedNode[], node => counter.next(node), true);
  return { places, frames };
}

/** The paper's number of each question and group, by id: see chalkLeeQuestionNumbers. */
export function chalkLeeQuestionPlaces(content: readonly unknown[], styles?: ChalkLeeFrameNumberSource): Map<string, number> {
  return chalkLeeQuestionNumbers(content, styles).places;
}
