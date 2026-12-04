/** Counts the questions actually stored in a ChalkLee document, and whether they carry answers/analyses. */

export interface ChalkLeeQuestionStats {
  total: number;
  withAnswer: number;
  withAnalysis: number;
  withoutAnswer: number;
  withoutAnalysis: number;
  /** The questions counted, in the document's order, and those without each region: for going to them one by one. */
  ids: string[];
  withoutAnswerIds: string[];
  withoutAnalysisIds: string[];
}

type StatsNode = {
  type?: unknown;
  text?: unknown;
  attrs?: unknown;
  content?: unknown;
};

const CONTENT_ONLY_NODES = new Set([
  "mathInline", "blockMath", "image", "imageInline", "blank", "answerLines", "graphic", "table", "hardBreak"
]);

/**
 * The stats panel reads the live editor document (`editor.state.doc`), a ProseMirror
 * Node where `type` is a NodeType object and `content` is a Fragment. The same
 * helper is also fed plain JSON (tests, archives). Normalise both shapes so the
 * counts are identical no matter which representation is passed in.
 */
function nodeType(node: StatsNode): string {
  if (typeof node.type === "string") return node.type;
  if (node.type && typeof node.type === "object") {
    const name = (node.type as { name?: unknown }).name;
    if (typeof name === "string") return name;
  }
  return "";
}

function nodeChildren(node: StatsNode): StatsNode[] {
  if (Array.isArray(node.content)) return node.content;
  // ProseMirror Fragment: children live in `fragment.content`.
  const content = node.content as { content?: unknown } | undefined;
  if (content && Array.isArray(content.content)) return content.content;
  return [];
}

function nodeId(node: StatsNode): string {
  const id = (node.attrs as { id?: unknown } | undefined)?.id;
  return typeof id === "string" ? id : "";
}

/** A region printed only by an empty placeholder does not count as written content. */
function hasContent(node: unknown): boolean {
  if (!node || typeof node !== "object") return false;
  const value = node as StatsNode;
  if (typeof value.text === "string" && value.text.trim()) return true;
  const children = nodeChildren(value);
  const type = nodeType(value);
  if (!children.length && CONTENT_ONLY_NODES.has(type)) return type !== "hardBreak";
  return children.some(hasContent);
}

function hasRegion(question: StatsNode, type: string): boolean {
  return nodeChildren(question).some(child => !!child && typeof child === "object" && nodeType(child) === type && hasContent(child));
}

/**
 * The questions of a group with a written answer (or analysis). In the editor a group's answers and analyses, its own
 * and its subquestions', stand together after the subquestions, each wrapped with the id of the one it belongs to; a
 * stored document keeps them in place.
 */
function groupRegionOwners(group: StatsNode, subquestions: StatsNode[], type: string): Set<string> {
  const owners = new Set<string>();
  for (const node of [group, ...subquestions]) if (hasRegion(node, type)) owners.add(nodeId(node));
  for (const child of nodeChildren(group)) {
    if (nodeType(child) === "questionSolution" && hasRegion(child, type)) owners.add(String((child.attrs as { questionId?: unknown } | undefined)?.questionId ?? ""));
  }
  return owners;
}

/** A question group whose subquestions take the paper's numbers, as a reading passage's 21–25 do. */
function continuesNumbers(node: StatsNode): boolean {
  const number = (node.attrs as { number?: { mode?: unknown } | null } | undefined)?.number;
  return number?.mode === "continue";
}

/**
 * Questions are counted as the paper numbers them: a question, and a group with its subquestions (1), (2), … as one,
 * since answers are often written for the whole question rather than under each part; an answer or analysis anywhere
 * in the group counts for it. A group whose subquestions take the paper's numbers counts each of them, its own answer
 * or analysis covering them all. A question's own content is not searched further.
 */
export function chalkLeeQuestionStats(root: unknown): ChalkLeeQuestionStats {
  const stats: ChalkLeeQuestionStats = { total: 0, withAnswer: 0, withAnalysis: 0, withoutAnswer: 0, withoutAnalysis: 0, ids: [], withoutAnswerIds: [], withoutAnalysisIds: [] };
  const count = (id: string, answer: boolean, analysis: boolean) => {
    stats.total++;
    stats.ids.push(id);
    if (answer) stats.withAnswer++;
    else { stats.withoutAnswer++; stats.withoutAnswerIds.push(id); }
    if (analysis) stats.withAnalysis++;
    else { stats.withoutAnalysis++; stats.withoutAnalysisIds.push(id); }
  };
  const visit = (node: StatsNode) => {
    if (!node || typeof node !== "object") return;
    const type = nodeType(node);
    if (type === "question") return count(nodeId(node), hasRegion(node, "questionAnswer"), hasRegion(node, "questionAnalysis"));
    if (type === "questionGroup") {
      const subquestions = nodeChildren(node).filter(child => nodeType(child) === "subQuestionList").flatMap(nodeChildren).filter(child => nodeType(child) === "question");
      const answers = groupRegionOwners(node, subquestions, "questionAnswer");
      const analyses = groupRegionOwners(node, subquestions, "questionAnalysis");
      const id = nodeId(node);
      if (!subquestions.length || !continuesNumbers(node)) return count(id, answers.size > 0, analyses.size > 0);
      return subquestions.forEach(subquestion => {
        const own = nodeId(subquestion);
        count(own, answers.has(id) || answers.has(own), analyses.has(id) || analyses.has(own));
      });
    }
    nodeChildren(node).forEach(visit);
  };
  visit(root as StatsNode);
  return stats;
}

/** Whether two counts would show the same, so a panel showing one need not change for the other. */
export function sameQuestionStats(a: ChalkLeeQuestionStats | undefined, b: ChalkLeeQuestionStats | undefined) {
  return a === b || (!!a && !!b && a.ids.join() === b.ids.join() && a.withoutAnswerIds.join() === b.withoutAnswerIds.join() && a.withoutAnalysisIds.join() === b.withoutAnalysisIds.join());
}

/**
 * The next of `among` after the question `from` in the document's order, back to the first after the last: going
 * through the questions without an answer from wherever the teacher is.
 */
export function nextQuestionAmong(stats: ChalkLeeQuestionStats, among: readonly string[], from: string | null | undefined): string | undefined {
  if (!among.length) return undefined;
  const at = from ? stats.ids.indexOf(from) : -1;
  const order = new Map(stats.ids.map((id, index) => [id, index]));
  return among.find(id => (order.get(id) ?? -1) > at) ?? among[0];
}
