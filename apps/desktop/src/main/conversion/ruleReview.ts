import type { AutonomousFragment } from "./autonomous/state";
import { importQuestionAnchors, placedByCaption } from "../../shared/conversion/questionAnchors";
import { collectSourceRefs } from "./referenceDraft";
import type { RuleDoubt } from "./referenceFallback";
import type { PlannedFragment } from "./referencePlan";

/**
 * Rules first, ChalkLee AI second. The program organizes the whole original by its printed numbers and labels and the
 * teacher's markers, and the model only writes what the rules got wrong. Writing every question out took most of a
 * conversion's time, though the rules had most of them right; a correction names the rules' questions and runs of
 * paragraphs in a few words, so a reading passage with its questions is one line instead of every paragraph again.
 */

/**
 * What each paragraph is in the rules' reading, for the model to check: "R5题干", "R5选项A", "R3标题", with what the
 * rules were not sure of. Items are numbered from R1 in printed order.
 */
export function ruleLabels(items: readonly AutonomousFragment[], doubts: readonly RuleDoubt[] = []): Map<string, string> {
  const labels = new Map<string, string>();
  items.forEach((item, index) => {
    const id = `R${index + 1}`;
    const mark = (list: unknown, name: string) => collectSourceRefs(Array.isArray(list) ? list : []).forEach(ref => labels.set(ref, `${id}${name}`));
    const visit = (block: any, inner = "") => {
      if (typeof block?.ref === "string") { labels.set(block.ref, `${id}${block.as === "heading" ? "标题" : "正文"}`); return; }
      if (block?.type === "answerEntry") { mark(block.answer, `${inner}第${block.number ?? ""}题答案`); mark(block.analysis, `${inner}第${block.number ?? ""}题解析`); return; }
      if (!["question", "questionGroup"].includes(block?.type)) { mark([block], `${inner}内容`); return; }
      mark(block.material, `${inner}材料`); mark(block.stem, `${inner}题干`);
      (Array.isArray(block.options) ? block.options : []).forEach((option: any) => mark(option?.content, `${inner}选项${option?.label ?? ""}`));
      mark(block.answer, `${inner}答案`); mark(block.analysis, `${inner}解析`);
      (Array.isArray(block.questions) ? block.questions : []).forEach((child: any) => visit(child, `${inner}第${child?.number ?? ""}小题`));
    };
    item.blocks.forEach(block => visit(block));
  });
  for (const doubt of doubts) labels.set(doubt.ref, `${labels.get(doubt.ref) ?? ""} 规则存疑：${doubt.reason}`.trim());
  return labels;
}

/** "source_40~source_46", "R21~R25", "41~50": a first and a last, or one alone. */
const span = (text: string) => {
  const [from, to = from, ...rest] = text.split(/\s*[~～]\s*/).map(part => part.trim());
  if (!from || rest.length) throw new Error(`“${text}”应写成“起始~结束”`);
  return [from, to] as const;
};
const shorthand = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)
  && (value as any).type === undefined && (value as any).ref === undefined && ["refs", "rules", "rule", "blanks"].some(key => typeof (value as any)[key] === "string");

/** Fields the model makes up for a question's figures; a figure is a paragraph of its material or stem like any other. */
const FIGURE_FIELDS = ["images", "image", "figures", "figure"];

/**
 * Slips with one right reading are put right rather than sent back: a question with no number keeps its printed label,
 * figures given a field of their own go to the end of the group's material or the question's stem, and lines printed as a
 * solution (【解答】) written into the answer go to the front of the solution, as the checks would require. Printed parts
 * that skip a number are sent back: where the one left out belongs is the model's to say.
 */
function settleQuestion(block: Record<string, unknown>, roles: ReadonlyMap<string, string>) {
  if (block.type !== "question" && block.type !== "questionGroup") return block;
  // A question with no number keeps the label it is printed with ("练1"), as the rules keep it.
  const first = Array.isArray(block.stem) ? block.stem[0] as Record<string, unknown> | undefined : undefined;
  if (block.type === "question" && !String(block.number ?? "").trim() && first && typeof first === "object" && "stripPrefix" in first) delete first.stripPrefix;
  const region = block.type === "questionGroup" ? "material" : "stem";
  for (const field of FIGURE_FIELDS) {
    const figures = block[field];
    if (figures === undefined) continue;
    delete block[field];
    const list = (Array.isArray(figures) ? figures : [figures]).filter(entry => typeof (entry as any)?.ref === "string");
    block[region] = [...Array.isArray(block[region]) ? block[region] as unknown[] : [], ...list];
  }
  // Parts printed (1), (2), (3) run on without a gap: one left out was put somewhere else.
  const parts = Array.isArray(block.questions) ? (block.questions as any[]).map(child => String(child?.number ?? "").match(/^\s*[（(]\s*(\d{1,2})\s*[)）]\s*$/)?.[1]) : [];
  if (parts.length >= 2 && parts.every(Boolean) && parts.some((number, index) => Number(number) !== index + 1))
    throw new Error(`第${block.number ?? ""}题的小问写成了 ${parts.map(number => `(${number})`).join("")}，原稿的小问是连续的，漏掉的小问要写成小问，不能放进材料或别的小问`);
  if (Array.isArray(block.answer)) {
    const at = block.answer.findIndex(entry => roles.get((entry as any)?.ref) === "analysis");
    if (at >= 0) block.analysis = [...block.answer.splice(at), ...Array.isArray(block.analysis) ? block.analysis : []];
  }
  return block;
}

/**
 * A group with no number of its own and nothing its questions share, no material and no options, as a hundred numbered
 * questions written into one "grammar-fill" group: what it holds are questions of their own, in the order written. Parts
 * printed (1), (2) are a question's, and stay where they are to be sent back.
 */
const unshared = (block: any): block is { questions: unknown[] } => block?.type === "questionGroup" && !String(block.number ?? "").trim()
  && Array.isArray(block.questions) && block.questions.length > 0 && !(Array.isArray(block.material) && block.material.length) && !(Array.isArray(block.options) && block.options.length)
  && !block.questions.some((child: any) => /^\s*(?:[（(]\s*\d{1,2}\s*[)）]|[①-⑳])\s*$/.test(String(child?.number ?? "")));

/**
 * The model's corrections written out in full: `{"rules":"R21~R25"}` is the rules' items as they are, `{"refs":"source_40~source_46"}`
 * every paragraph from one to the other, `{"blanks":"41~50"}` questions with no stem for a passage's numbered blanks.
 * A fragment whose shorthand names nothing that exists comes back with the reason, as a fragment the checks refuse.
 */
export function expandReview<F extends PlannedFragment>(fragments: readonly F[], items: readonly AutonomousFragment[], order: readonly string[], roles: ReadonlyMap<string, string> = new Map(), texts?: ReadonlyMap<string, string>) {
  const position = new Map(order.map((ref, index) => [ref, index]));
  // "s61" written after the way examples are written can only be source_61.
  const known = (ref: string) => position.has(ref) || !/^s\d+$/.test(ref) || !position.has(`source_${ref.slice(1)}`) ? ref : `source_${ref.slice(1)}`;
  const item = (name: string) => {
    const index = Number(name.replace(/^R/i, "")) - 1;
    if (!Number.isInteger(index) || !items[index]) throw new Error(`没有程序整理的 ${name}`);
    return index;
  };
  const expand = (value: unknown): unknown => {
    if (shorthand(value)) return expand([value]);
    if (Array.isArray(value)) return value.flatMap(entry => {
      if (!shorthand(entry)) { const written = expand(entry); return unshared(written) ? written.questions : [written]; }
      if (typeof entry.refs === "string") {
        const [from, to] = span(entry.refs).map(known), first = position.get(from), last = position.get(to);
        if (first === undefined || last === undefined || last < first) throw new Error(`段落范围 ${entry.refs} 不对：两头要是原稿中先后出现的 ref`);
        return order.slice(first, last + 1).map(ref => ({ ref }));
      }
      if (typeof entry.blanks === "string") {
        const [from, to] = span(entry.blanks).map(Number);
        if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to - from > 60) throw new Error(`填空题号 ${entry.blanks} 不对`);
        return Array.from({ length: to - from + 1 }, (_, index) => ({ type: "question", number: String(from + index), kind: "fill-blank", stem: [] }));
      }
      const [from, to] = span(String(entry.rules ?? entry.rule)), first = item(from), last = item(to);
      if (last < first) throw new Error(`${entry.rules ?? entry.rule} 不对：前一项要在后一项之前`);
      return items.slice(first, last + 1).flatMap(rule => structuredClone(rule.blocks));
    });
    if (value && typeof value === "object") return settleQuestion(Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, key === "ref" && typeof inner === "string" ? known(inner) : expand(inner)])), roles);
    return value;
  };
  const written: F[] = [], refused: { fragment: F; error: string }[] = [];
  for (const fragment of fragments) {
    try {
      const blocks = expand(fragment.blocks) as unknown[], skipped = skippedLines(blocks, order, position, texts);
      if (skipped.length) throw new Error(`这一段从原稿前面写到后面，中间跳过了 ${skipped.map(run => run.length > 1 ? `${run[0]}~${run[run.length - 1]}` : run[0]).join("、")}：成品按片段第一段的位置排列，跳过的段落会排到整个片段之后，打乱原稿顺序。把它们按原稿顺序写进这一段，或从跳过处分成前后两段`);
      written.push({ ...fragment, blocks });
    } catch (error) { refused.push({ fragment, error: error instanceof Error ? error.message : String(error) }); }
  }
  return { fragments: written, refused };
}

/**
 * Runs of lines a correction passes over between the first and last of its own ("source_235", then "source_285" on). It
 * is laid out where it begins, so the lines it skips, organized by the rules, would all come after it. Answers and
 * analyses are left out, as they may come from a key at the end.
 */
function skippedLines(blocks: unknown, order: readonly string[], position: ReadonlyMap<string, number>, texts?: ReadonlyMap<string, string>): string[][] {
  // Pictures and rows of captions go to the questions their captions name: they neither stretch a fragment nor are skipped by it.
  const loose = (ref: string) => !!texts && placedByCaption(texts.get(ref));
  const own = new Set<string>(), printed: number[] = [];
  const visit = (value: any, solution: boolean) => {
    if (Array.isArray(value)) { value.forEach(item => visit(item, solution)); return; }
    if (!value || typeof value !== "object") return;
    if (typeof value.ref === "string") {
      own.add(value.ref);
      if (!solution && position.has(value.ref) && !loose(value.ref)) printed.push(position.get(value.ref)!);
    }
    for (const [key, child] of Object.entries(value)) if (key !== "ref") visit(child, solution || value.type === "answerEntry" || key === "answer" || key === "analysis");
  };
  visit(blocks, false);
  const runs: string[][] = [];
  if (!printed.length) return runs;
  let run: string[] = [];
  for (let at = Math.min(...printed); at <= Math.max(...printed); at++) {
    if (!own.has(order[at]) && loose(order[at])) continue;
    if (!own.has(order[at])) { run.push(order[at]); continue; }
    if (run.length) runs.push(run);
    run = [];
  }
  return runs;
}

const printedParts = (block: any): string[] => (Array.isArray(block?.questions) ? block.questions : [])
  .map((child: any) => String(child?.number ?? "").match(/^\s*[（(]\s*(\d{1,2})\s*[)）]\s*$/)?.[1] ?? "");
/** A group of printed parts with neither a number nor material: compiled, its parts would be questions of their own. */
const bareGroup = (block: any) => block?.type === "questionGroup" && !String(block.number ?? "").trim()
  && !collectSourceRefs(Array.isArray(block.material) ? block.material : []).length && printedParts(block).length > 0 && printedParts(block).every(Boolean);
export const BARE_GROUP_REASON = "小问所在的题组没有题号也没有材料：把印着大题题号的那一行和它的材料放进这个题组的 material，number 写大题题号";

/**
 * A group of printed parts written with neither a number nor material, its question's own line and material left just
 * before it as text, perhaps in other corrections ("17. 根据材料……" as a heading, then 材料一, a table): from the line
 * printing the question's number to the parts, every line is its material, as printed, and that number is its number.
 * Groups whose lines before them are not all text up to such a line stay as they are; `bare` names their corrections.
 */
export function gatherBareGroups<F extends { key: string; blocks: unknown[] }>(fragments: readonly F[], order: readonly string[], texts: ReadonlyMap<string, string>) {
  const position = new Map(order.map((ref, index) => [ref, index]));
  let out: F[] = fragments.map(fragment => ({ ...fragment, blocks: [...fragment.blocks] }));
  const bare = new Set<string>();
  for (;;) {
    const fragment = out.find(item => !bare.has(item.key) && item.blocks.some(bareGroup));
    if (!fragment) break;
    const group = fragment.blocks.find(bareGroup);
    // Each line set out as text, and the block it is in.
    const owner = new Map<number, unknown>();
    for (const other of out) for (const block of other.blocks as any[])
      if (!["question", "questionGroup", "answerEntry"].includes(block?.type)) for (const ref of collectSourceRefs([block])) owner.set(position.get(ref) ?? -1, block);
    const first = Math.min(...collectSourceRefs([group]).map(ref => position.get(ref) ?? Infinity));
    const taken: any[] = [];
    let number = "", prefix = "";
    for (let at = first - 1; at >= 0 && first - at <= 80 && !number; at--) {
      const block = owner.get(at) as any;
      if (!block) break;
      if (!taken.includes(block)) taken.unshift(block);
      const head = collectSourceRefs([block])[0];
      const anchor = position.get(head) === at ? importQuestionAnchors(texts.get(head) ?? "").find(match => match.index === 0) : undefined;
      if (anchor && !/^\s*[（(]/.test(anchor[0])) { number = anchor[1]; const line = texts.get(head) ?? ""; prefix = line.slice(0, anchor[0].length) + (line.slice(anchor[0].length).match(/^\s*/)?.[0] ?? ""); }
    }
    if (!number) { bare.add(fragment.key); continue; }
    const material = taken.map((block, index) => index || typeof block.ref !== "string" || block.stripPrefix ? block : { ...block, stripPrefix: prefix });
    out = out.map(other => ({ ...other, blocks: other.blocks.filter(block => !taken.includes(block)).map(block => block === group ? { ...(group as object), number, material } : block) }));
  }
  return { fragments: out.filter(fragment => fragment.blocks.length), bare: [...bare] };
}
