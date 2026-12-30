import type { JSONContent } from "@tiptap/core";
import { chalkLeeQuestionLabelValue } from "@chalklee/format";
import { chalkLeeSolutionWritesNumber } from "../../../shared/document/solutionNumbers";

export const isSolutionRegion = (type?: string) => type === "questionAnswer" || type === "questionAnalysis";

/** The editing order follows the paper. Archives retain each subquestion's
 * original answer/analysis, IDs, marks, assets and appearance attributes. */
export function restoreChalkLeeGroupSolutions(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const children = node.content.map(restoreChalkLeeGroupSolutions);
  if (node.type !== "questionGroup") return { ...node, content: children };
  const solutions = new Map<string, JSONContent[]>();
  const summaries = children.filter(child => child.type === "questionSolution");
  // A marker typed in an answer may temporarily create analysis in that same
  // wrapper. Merge it after the existing analysis, without losing either text.
  for (const child of summaries) {
    const id = String(child.attrs?.questionId);
    const type = child.attrs?.regionType || child.content?.[0]?.type;
    solutions.set(id, [...(solutions.get(id) ?? []), ...(child.content?.filter(region => region.type === type) ?? [])]);
  }
  for (const child of summaries) {
    const id = String(child.attrs?.questionId), regions = solutions.get(id)!;
    const type = child.attrs?.regionType || child.content?.[0]?.type;
    for (const region of child.content?.filter(region => region.type !== type) ?? []) {
      const index = regions.findIndex(existing => existing.type === region.type);
      if (index < 0) regions.push(region);
      else regions[index] = {...regions[index], content:[...(regions[index].content ?? []), ...(region.content ?? [])]};
    }
  }
  const restoreRegions = (question: JSONContent): JSONContent => {
    const regions = solutions.get(String(question.attrs?.id));
    if (!regions) return question;
    const existing = question.content ?? [];
    return { ...question, content: [
      ...existing.filter(part => !isSolutionRegion(part.type)),
      ...["questionAnswer", "questionAnalysis"].flatMap(type => {
        const authored = existing.find(part => part.type === type), saved = regions.find(part => part.type === type);
        // Authoring a region marker can create a fresh region in the stem
        // before the layout transaction. Append it without discarding an
        // existing answer. A matching ID is an intentional edit of that region.
        const region = authored && saved && authored.attrs?.id !== saved.attrs?.id
          ? {...saved, content:[...(saved.content ?? []), ...(authored.content ?? [])]} : authored ?? saved;
        return region ? [region] : [];
      })
    ] };
  };
  return restoreRegions({ ...node, content: children.filter(child => child.type !== "questionSolution").map(child => child.type !== "subQuestionList" ? child : {
    ...child, content: child.content?.map(restoreRegions)
  }) });
}

function authoredIds(node: JSONContent, ids = new Set<string>()): Set<string> {
  if (node.type !== "questionSolution" && typeof node.attrs?.id === "string") ids.add(node.attrs.id);
  node.content?.forEach(child => authoredIds(child, ids));
  return ids;
}

/**
 * The number a subquestion prints, for its answer and analysis to open with: `label` as it is written, empty when it
 * prints none, and its `value` when it is only a number, which the paper writes in the style of its subquestions.
 */
function subquestionNumber(question: JSONContent, index: number): { label: string; value: number | null } {
  const number = question.attrs?.number as { mode?: string; label?: unknown } | null | undefined;
  if (number?.mode === "none") return { label: "", value: null };
  if (number?.mode !== "fixed") return { label: `(${index + 1})`, value: index + 1 };
  const label = String(number.label ?? "").trim();
  return { label, value: chalkLeeQuestionLabelValue(label) };
}

/** Whether a paper prints its subquestions' answers and analyses under each of them, as its layout says. */
export const chalkLeeSolutionsUnderEach = (layout: unknown): boolean => (layout as { subquestionSolutions?: unknown } | null | undefined)?.subquestionSolutions === "each";

/** A group's answers and analyses in the order the paper prints them: after the group, or `each` under its own subquestion. */
export function projectChalkLeeGroupSolutions(node: JSONContent, usedIds = authoredIds(node), each = node.type === "doc" && chalkLeeSolutionsUnderEach(node.attrs?.runtimeLayout)): JSONContent {
  if (!node.content) return node;
  const previousIds = new Map(node.content.filter(child => child.type === "questionSolution")
    .map(child => [`${child.attrs?.questionId}:${child.attrs?.regionType || child.content?.[0]?.type}`, child.attrs?.id as string | undefined]));
  const canonical = node.type === "questionGroup" ? restoreChalkLeeGroupSolutions(node) : node;
  const children = canonical.content!.map(child => projectChalkLeeGroupSolutions(child, usedIds, each));
  if (node.type !== "questionGroup") return { ...node, content: children };
  const solutions: JSONContent[] = [];
  // Subquestions that go on with the paper's numbers are written as the paper's questions are.
  const continues = (node.attrs?.number as { mode?: string } | null | undefined)?.mode === "continue";
  const projectRegions = (question: JSONContent, index?: number): JSONContent => {
    const regions = question.content?.filter(part => isSolutionRegion(part.type)) ?? [];
    if (!regions.length) return question;
    const number = index === undefined ? { label: "", value: null } : subquestionNumber(question, index);
    // An automatic number of the paper's is known only where the whole paper is counted.
    const counted = continues && (question.attrs?.number as { mode?: string } | null | undefined)?.mode !== "fixed";
    for (const region of regions) {
      const shown = counted || !chalkLeeSolutionWritesNumber(region, number.label) ? number : { label: "", value: null };
      const baseId = previousIds.get(`${question.attrs?.id}:${region.type}`)
        ?? `solution_${question.attrs?.id}${region.type === "questionAnalysis" ? "_analysis" : ""}`;
      let id = baseId, suffix = 2;
      while (usedIds.has(id)) id = `${baseId}_${suffix++}`;
      usedIds.add(id);
      solutions.push({ type: "questionSolution", attrs: {id, questionId: question.attrs?.id, label: shown.label, numberValue: shown.value, continues, heading: "", regionType: region.type}, content: [region] });
    }
    return { ...question, content: question.content?.filter(part => !isSolutionRegion(part.type)) };
  };
  // Common explanations and each child's detail share a single heading per
  // region. Ownership remains separate when editing or restoring the archive.
  const group = projectRegions({ ...node, content: children });
  let ordinal = 0;
  const content = group.content!.map(child => each || child.type !== "subQuestionList" ? child : {
    ...child, content: child.content?.map(question => question.type === "question" ? projectRegions(question, ordinal++) : question)
  });
  const sections = ["questionAnswer", "questionAnalysis"].flatMap(type => {
    const items = solutions.filter(solution => solution.content?.[0]?.type === type);
    // The heading stands for every item of its kind, so it says AI only when ChalkLee AI wrote them all.
    const ai = items.length > 0 && items.every(solution => solution.content?.[0]?.attrs?.origin === "ai");
    return items.map((solution, index) => ({...solution, attrs: {...solution.attrs,
      heading: index === 0 ? solution.content?.[0]?.attrs?.runtimeLabel ?? (type === "questionAnswer" ? "答案" : "解析") : "",
      aiHeading: index === 0 && ai}}));
  });
  return { ...node, content: [...content, ...sections] };
}
