import { validateChalkLeeSemantics, type ChalkLeeDocument } from "@chalklee/format";
import { importSchemaErrors } from "../../shared/conversion/importDocument";
import type { PreparedImport } from "../../shared/conversion/types";
import { wordSourceEntries } from "../../shared/conversion/wordSource";
import { compileAutonomousDraft, STRUCTURE_DOUBT, type AutonomousDraft, type AutonomousFragment } from "./autonomous/state";
import { takeInvalidApart } from "./draft";

export function referenceSourceEntries(input: PreparedImport) {
  return input.units.flatMap(unit => wordSourceEntries(unit.blocks, unit.sourceRoles, unit.sourceQuestionNumbers)
    .filter(entry => entry.text.trim()).map(entry => ({ ...entry, unitId: unit.id })));
}

export const collectSourceRefs = (value: any, refs: string[] = []): string[] => {
  if (!value || typeof value !== "object") return refs;
  if (typeof value.ref === "string") refs.push(value.ref);
  Object.values(value).forEach(child => collectSourceRefs(child, refs));
  return refs;
};

const ALIGN_LABELS: Record<string, string> = { center: "居中", right: "右对齐" };

/** Layout hints shown beside a source paragraph, which the shared assembly rules refer to. */
export function sourceLayoutLabels(block: any, text: string): string[] {
  const paragraph = block?.type === "paragraph" || block?.type === "heading" ? block : undefined;
  const runs = paragraph?.content?.filter((node: any) => node.type === "text" && node.text.trim());
  const boldShortLine = text.trim().replace(/\s*\n\s*/g, "↵").length <= 60 && runs?.length && runs.every((node: any) => node.marks?.some((mark: any) => mark.type === "bold"));
  return [block?.type === "table" ? "表格" : "", ALIGN_LABELS[paragraph?.attrs?.textAlign ?? ""], (paragraph?.attrs?.firstLineIndentPt ?? 0) > 0 ? "首行缩进" : "", boldShortLine ? "加粗短行" : ""].filter(Boolean);
}

/** Content lost or changed on the way, or a document that is no longer valid: the only findings that stop a delivery. */
const DAMAGED_CONTENT = /未通过格式校验|素材或引用不完整|转录内容 .*在组装后|原稿原生公式被改写或遗漏|公式转义或语法无效/;
export const damagedContentIssues = (issues: string[]) => issues.filter(issue => DAMAGED_CONTENT.test(issue));

/** Structure the program doubts: the agent gets one more look, and what remains is shown to the teacher to check. */
export const structureConcerns = (issues: string[], notices: { message: string }[]) => [
  ...issues.filter(issue => (/未通过/.test(issue) || issue.startsWith(STRUCTURE_DOUBT)) && !DAMAGED_CONTENT.test(issue)),
  ...notices.filter(notice => /答案(?:章节不一致|已有答案或解析)/.test(notice.message)).map(notice => notice.message)
];

/** Of the findings kept with a reason, those the teacher is pointed to: doubted structure and content left outside questions. */
export const keptConcerns = (kept: string[]) => kept.filter(issue => issue.startsWith(STRUCTURE_DOUBT) || /留在了题外|已保留在原答案位置待核对|不在任何题目中/.test(issue));

/**
 * The fragments that keep a draft from being saved, each with why, from one compile: those the compiler cannot take,
 * then those holding a block the saved file's check refuses. Undefined where what fails is not a fragment's own.
 */
export function unsavedFragments(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft, incompleteSource = true): Map<string, string> | undefined {
  const failing = new Map<string, string>();
  let compiled: ReturnType<typeof compileAutonomousDraft>;
  try { compiled = compileAutonomousDraft(input, template, draft, incompleteSource, failing); } catch { return undefined; }
  if (failing.size) return failing;
  const blocks = compiled.document.content.content as any[];
  const owner = (index: number | undefined) => {
    let key: string | undefined;
    const walk = (node: any) => { key ??= compiled.fragmentOf.get(node?.attrs?.id); if (!key) node?.content?.forEach?.(walk); };
    if (index !== undefined) walk(blocks[index]);
    return key;
  };
  const found = [...importSchemaErrors(compiled.document).map(error => ({ error, at: error.match(/^\/content\/content\/(\d+)/)?.[1] })),
    ...validateChalkLeeSemantics(compiled.document).map(issue => ({ error: issue.message, at: issue.path.match(/^content\.content\[(\d+)\]/)?.[1] }))];
  for (const { error, at } of found) {
    const key = owner(at === undefined ? undefined : Number(at));
    if (!key) return undefined;
    failing.set(key, [failing.get(key), error].filter(Boolean).join("；"));
  }
  return failing;
}

/**
 * Of `items`, those a draft takes. `refusal` says why a draft of some of them is refused, or nothing; `named`, the keys
 * (by `keyOf`) it fails for, each with why, from one compile. An item named alone is refused; where several share a key,
 * as several changes to one fragment, which of them fails is found among them. The rest are tried again, as one left out
 * changes what the next continues; halving settles what that does not, in a few compiles where trying them one by one
 * compiles a long paper again for each.
 */
export function takenItems<T>(items: T[], keyOf: (item: T) => string, refusal: (items: T[]) => string | undefined,
  named: (items: T[]) => Map<string, string> | undefined, refused: (item: T, error: string) => void = () => {}, deadline = Infinity): T[] {
  if (!refusal(items)) return items;
  const accepted: T[] = [], suspects = new Set<T>();
  let left = items, settled = false;
  for (let round = 0; round < 3 && !settled && Date.now() <= deadline; round++) {
    const failing = named(left);
    const own = failing && [...failing].map(([key, error]) => ({ error, items: left.filter(item => keyOf(item) === key) }));
    // What fails is not one of these, as a fragment that took from another: found by halving.
    if (!own?.length || own.some(entry => !entry.items.length)) break;
    for (const entry of own) entry.items.length === 1 ? refused(entry.items[0], entry.error) : entry.items.forEach(item => suspects.add(item));
    left = left.filter(item => !failing!.has(keyOf(item)));
    if (!refusal(left)) { accepted.push(...left); settled = true; }
  }
  const take = (group: T[]) => {
    if (!group.length || Date.now() > deadline) return;
    const error = refusal([...accepted, ...group]);
    if (!error) { accepted.push(...group); return; }
    if (group.length === 1) { refused(group[0], error); return; }
    const middle = Math.ceil(group.length / 2);
    take(group.slice(0, middle)); take(group.slice(middle));
  };
  const remaining = new Set(left);
  take(items.filter(item => suspects.has(item) || !settled && remaining.has(item)));
  const taken = new Set(accepted);
  return items.filter(item => taken.has(item));
}

/** Paragraphs the agent has not placed yet stay where they were printed, so an unfinished run still delivers the whole paper. */
export function withOriginalParagraphs(input: PreparedImport, draft: AutonomousDraft): AutonomousDraft {
  const used = new Set(draft.fragments.flatMap(fragment => collectSourceRefs(fragment.blocks)));
  const entries = referenceSourceEntries(input), rest: AutonomousFragment[] = [];
  entries.forEach((entry, index) => {
    if (used.has(entry.ref)) return;
    // Keep the explanation immediately following a labelled key with the
    // answer it explains, so the two can be assigned in one operation.
    const previous = rest.at(-1);
    if (input.splitRules && entry.role === "analysis" && entry.questionNumber && /\p{L}/u.test(entry.questionNumber)
      && previous && previous.order + previous.blocks.length === index && previous.unitIds[0] === entry.unitId
      && entries[previous.order].role === "answer" && entries[previous.order].questionNumber === entry.questionNumber) {
      previous.blocks.push({ ref: entry.ref });
      return;
    }
    rest.push({ key: `original_${index + 1}`, order: index, unitIds: [entry.unitId], blocks: [{ ref: entry.ref }], continuesPrevious: false, warnings: [] });
  });
  return { ...draft, fragments: [...draft.fragments, ...rest] };
}

/** The unfinished paper: the agent's structure where it compiles and is valid, the original paragraphs everywhere else. */
export function compileUnfinishedReferenceDraft(input: PreparedImport, template: ChalkLeeDocument, draft: AutonomousDraft) {
  let compiled: ReturnType<typeof compileAutonomousDraft>;
  const used = new Set(draft.fragments.flatMap(fragment => collectSourceRefs(fragment.blocks)));
  // With every paragraph placed, answers and reprinted questions can be matched across the whole paper.
  const whole = referenceSourceEntries(input).every(entry => used.has(entry.ref));
  try { compiled = compileAutonomousDraft(input, template, withOriginalParagraphs(input, draft), !whole); }
  catch { compiled = compileAutonomousDraft(input, template, withOriginalParagraphs(input, { ...draft, fragments: [] }), true); }
  takeInvalidApart(compiled.document);
  return compiled;
}
