import { Type } from "typebox";
import { isQuestionRegion } from "../../../shared/questionBank/regions";
import { agentQuestionInventory } from "../../../shared/agent/editing";
import { reuseExistingSolutions, type QuestionContentNode } from "../../../shared/questionBank/contentEdit";
import {
  QUESTION_SOLUTION_FILTERS,
  questionPaperName,
  agentQuestionTypeFilter,
  type QuestionBankSearchRequest,
  type QuestionDifficultyFilter,
  type QuestionSolutionFilter
} from "../../../shared/questionBank/search";
import { AGENT_DIFFICULTY_FILTER } from "../content";
import { fillAnswers, unansweredQuestions, type AnswerFillMode } from "../../conversion/answerFilling";
import type { ImportCredentials } from "../../conversion/model";
import { ASSISTANT, PathParam, defineTool, documentRef, displayName, output, relative, requireApp, strict, type ChalkLeeTool, type ToolConfirmation, type ToolHost } from "./toolKit";

const MAX_FILL_QUESTIONS = 100;
const CONFIRM_QUESTION_THRESHOLD = 10;
const CONFIRM_MAX_LINES = 12;

type FillPart = AnswerFillMode;
const PART_LABELS: Record<FillPart, string> = {
  both: "补答案与解析",
  answer: "补答案",
  analysis: "补解析"
};

interface PlannedFile {
  path: string;
  /** Undefined means every unanswered question in the document; otherwise restricted to these ids. */
  questionIds?: Set<string>;
  /** Number of target question items (including subquestions) that actually need filling. */
  targets: number;
  /** Number of top-level questions targeted. */
  questions: number;
}

interface FillPlan {
  part: FillPart;
  files: PlannedFile[];
  totalTargets: number;
  totalQuestions: number;
  more: number;
}

const QuestionRef = Type.Object({ path: PathParam, questionId: Type.String({ minLength: 1 }) }, strict);

const FillAnswersParams = Type.Object({
  path: Type.Optional(PathParam),
  questions: Type.Optional(Type.Array(QuestionRef, { minItems: 1, maxItems: MAX_FILL_QUESTIONS, description: "指定要补的题目列表（path 与 questionId）" })),
  query: Type.Optional(Type.String({ description: "按题库关键词筛选" })),
  year: Type.Optional(Type.Integer()),
  grade: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
  region: Type.Optional(Type.String({ maxLength: 32, description: "省份或省份/城市，如浙江、浙江/杭州、上海" })),
  type: Type.Optional(Type.String()),
  difficulty: Type.Optional(AGENT_DIFFICULTY_FILTER),
  solution: Type.Optional(Type.Union([Type.Literal("complete"), Type.Literal("missing-answer"), Type.Literal("missing-analysis"), Type.Literal("ai")])),
  untagged: Type.Optional(Type.Boolean()),
  tags: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 10 })),
  folders: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 20 })),
  part: Type.Optional(Type.Union([Type.Literal("both"), Type.Literal("answer"), Type.Literal("analysis")], {
    default: "both",
    description: "both 补答案与解析（默认），answer 只补答案，analysis 只补解析"
  }))
}, strict);

type FillAnswersArgs = {
  path?: string;
  questions?: Array<{ path: string; questionId: string }>;
  query?: string;
  year?: number;
  grade?: number;
  region?: string;
  type?: string;
  difficulty?: QuestionDifficultyFilter;
  solution?: QuestionSolutionFilter;
  untagged?: boolean;
  tags?: string[];
  folders?: string[];
  part?: FillPart;
};

async function resolveCredentials(host: ToolHost): Promise<ImportCredentials> {
  let credentials = await host.fillCredentials?.().catch(() => null) ?? null;
  // A conversation's command-line tool runs a whole conversation; the conversion model, which may be one too, answers requests.
  if (!credentials?.apiKey) {
    try {
      const { getAiCredentials } = await import("../../settings/ai");
      credentials = await getAiCredentials("conversion").catch(() => null);
    } catch { credentials = null; }
  }
  if (!credentials?.apiKey) {
    throw new Error("批量补答案用设置中转换原稿的模型。请在设置的“ChalkLee AI”中选择转换模型后再试，或对少量题目直接逐题补写。");
  }
  return credentials;
}

async function searchTargets(args: FillAnswersArgs, host: ToolHost, part: FillPart): Promise<{ refs: Array<{ path: string; questionId: string }>; more: number }> {
  const app = requireApp(host);
  const base: Omit<QuestionBankSearchRequest, "solution"> = {
    query: args.query ?? "",
    year: args.year ?? null,
    grade: args.grade ?? null,
    ...(args.region ? { region: args.region } : {}),
    type: agentQuestionTypeFilter(args.type),
    difficulty: args.difficulty ?? null,
    tags: args.tags ?? null,
    folders: args.folders ?? null,
    untagged: args.untagged === true,
    limit: MAX_FILL_QUESTIONS
  };
  if (args.solution) {
    const found = await app.searchQuestions({ ...base, solution: args.solution });
    return {
      refs: found.items.map(item => ({ path: item.path, questionId: item.questionId })),
      more: Math.max(0, found.total - found.items.length)
    };
  }
  if (part === "answer" || part === "analysis") {
    const solution: QuestionSolutionFilter = part === "answer" ? "missing-answer" : "missing-analysis";
    const found = await app.searchQuestions({ ...base, solution });
    return {
      refs: found.items.map(item => ({ path: item.path, questionId: item.questionId })),
      more: Math.max(0, found.total - found.items.length)
    };
  }
  // part === "both" without an explicit solution filter: gather questions missing answers first, then those missing analysis.
  const missingAnswer = await app.searchQuestions({ ...base, solution: "missing-answer" });
  const seen = new Set<string>();
  const refs: Array<{ path: string; questionId: string }> = [];
  for (const item of missingAnswer.items) {
    const key = `${item.path}\u0000${item.questionId}`;
    if (!seen.has(key)) { seen.add(key); refs.push({ path: item.path, questionId: item.questionId }); }
  }
  let more = Math.max(0, missingAnswer.total - missingAnswer.items.length);
  if (refs.length < MAX_FILL_QUESTIONS) {
    const missingAnalysis = await app.searchQuestions({ ...base, solution: "missing-analysis", limit: MAX_FILL_QUESTIONS });
    let extraUnseen = 0;
    for (const item of missingAnalysis.items) {
      const key = `${item.path}\u0000${item.questionId}`;
      if (seen.has(key)) continue;
      if (refs.length < MAX_FILL_QUESTIONS) { seen.add(key); refs.push({ path: item.path, questionId: item.questionId }); }
      else extraUnseen++;
    }
    more += extraUnseen + Math.max(0, missingAnalysis.total - missingAnalysis.items.length);
  }
  return { refs, more };
}

export async function planFillAnswers(args: FillAnswersArgs, host: ToolHost): Promise<FillPlan> {
  if (args.region !== undefined) {
    if (!isQuestionRegion(args.region)) throw new Error("地区无效，请填写省份或省份/城市，如浙江/杭州。");
    if (args.path || args.questions?.length) throw new Error("地区筛选用于题库选题，请勿同时指定文档或题目。");
  }
  const part: FillPart = args.part ?? "both";
  const byFile = new Map<string, Set<string> | undefined>();
  let more = 0;

  if (args.path && !args.questions?.length) {
    const info = await host.documents.info(args.path);
    if (!info.path.toLowerCase().endsWith(".chalklee")) throw new Error("只能给 ChalkLee 文档中的题目补答案和解析。");
    byFile.set(info.path, undefined);
  } else {
    let refs: Array<{ path: string; questionId: string }>;
    if (args.questions?.length) {
      refs = await Promise.all(args.questions.map(async ref => ({ path: (await host.documents.info(ref.path)).path, questionId: ref.questionId })));
    } else {
      const searched = await searchTargets(args, host, part);
      refs = searched.refs;
      more = searched.more;
    }
    for (const ref of refs) {
      if (!ref.path.toLowerCase().endsWith(".chalklee")) continue;
      let ids = byFile.get(ref.path);
      if (!ids) { ids = new Set<string>(); byFile.set(ref.path, ids); }
      ids.add(ref.questionId);
    }
  }

  const files: PlannedFile[] = [];
  let totalTargets = 0, totalQuestions = 0;
  for (const [filePath, questionIds] of byFile) {
    const current = await host.documents.readCurrent(filePath);
    const units = unansweredQuestions(current.document, part, questionIds);
    const targets = units.reduce((sum, unit) => sum + unit.targets.length, 0);
    if (!targets) continue;
    const questions = new Set(units.flatMap(unit => unit.targets.map(item => item.topId))).size;
    files.push({ path: current.path, questionIds, targets, questions });
    totalTargets += targets;
    totalQuestions += questions;
  }
  return { part, files, totalTargets, totalQuestions, more };
}

export function fillAnswersConfirmation(plan: FillPlan): ToolConfirmation | null {
  if (!plan.totalTargets) return null;
  if (plan.totalQuestions <= CONFIRM_QUESTION_THRESHOLD && plan.files.length < 2) return null;
  const label = PART_LABELS[plan.part];
  const lines = plan.files.slice(0, CONFIRM_MAX_LINES).map(file => `《${displayName(file.path)}》：${file.questions} 题`);
  if (plan.files.length > CONFIRM_MAX_LINES) lines.push(`…另 ${plan.files.length - CONFIRM_MAX_LINES} 份文档`);
  return {
    title: `给 ${plan.totalQuestions} 道题${label}`,
    detail: `涉及 ${plan.files.length} 份文档。已有答案和解析不动；工作区其他文档中题面完全一致且已有原卷答案的会优先直接沿用，其余由 ChalkLee AI 补写并标为“答案（AI）”，完成后可在题库“AI 写的”中逐题核对，整批可撤销。${plan.more ? `（本次先处理前 ${plan.totalQuestions} 题，另有 ${plan.more} 题可稍后继续。）` : ""}`,
    action: "开始补全",
    lines,
    tone: "primary"
  };
}

function topQuestionMap(document: { content: { content?: unknown[] } }): Map<string, QuestionContentNode> {
  const map = new Map<string, QuestionContentNode>();
  for (const item of agentQuestionInventory(document as never)) {
    if (!item.parentId) map.set(item.id, item.node as QuestionContentNode);
  }
  return map;
}

export const FILL_ANSWER_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "question_fill_answers",
    label: "补答案与解析",
    surfaces: ASSISTANT,
    kind: "write",
    description: `批量给缺少答案或解析的题目补写答案和解析：若工作区其他文档的同题副本中已有题面完全一致的非 AI 现成答案或解析，优先直接沿用（不标 AI）；其余复用转换时的并发带图补答案程序（每次 3 题、并发 3 批、附带原题配图和题组材料、校验公式、没把握不猜、作文不补）并标为“答案（AI）”“解析（AI）”。已有答案和解析不动，补写或沿用的结果会同步到题库中原本为空的副本；写入前保存已打开的文档并保留版本，整批可撤销。可传 path 补整份文档，或传 questions 指定题目，或按题库筛选条件（query、folders、year、grade、region、type、difficulty、solution、untagged、tags）批量补全；一次最多 ${MAX_FILL_QUESTIONS} 题，超过 ${CONFIRM_QUESTION_THRESHOLD} 题或跨多份文档时会先请老师确认。题型写老师看到的名称（如“实验探究题”“单词拼写”，question_search 的 facets.types 列出工作区已有的题型）；答案解析状态可选：${QUESTION_SOLUTION_FILTERS.map(item => `${item.value}=${item.label}`).join("、")}。`,
    parameters: FillAnswersParams,
    confirm: async (args, host) => fillAnswersConfirmation(await planFillAnswers(args, host)),
    execute: async (args, host, signal) => {
      const plan = await planFillAnswers(args, host);
      if (!plan.totalTargets) {
        return output({ answered: 0, reused: 0, skipped: 0, papers: 0, note: "没有需要补答案或解析的题目。" }, { summary: "没有需要补全的题目" });
      }
      const runSignal = signal ?? new AbortController().signal;
      const label = PART_LABELS[plan.part];
      let credentials: ImportCredentials | null = null;
      let answered = 0, reused = 0, skipped = 0, syncedCopies = 0, doneBeforeFile = 0, stopped = false;
      const touchedPaths = new Set<string>();
      const reusedFrom = new Set<string>();
      const failedPapers: Array<{ path: string; reason: string }> = [];
      const handledQuestions = new Set<string>();

      host.progress?.(`正在${label}（0/${plan.totalTargets} 题）…`);
      try {
        for (const file of plan.files) {
          if (runSignal.aborted) { stopped = true; break; }
          const current = await host.documents.readCurrent(file.path);
          const beforeTop = topQuestionMap(current.document);
          const draft = structuredClone(current.document);
          const draftTop = topQuestionMap(draft);
          const reusedTopIds = new Set<string>();

          // 1. Prefer reusing existing non-AI answers/analyses from exact-face copies in the workspace.
          if (host.app?.questionCopies) {
            const targetHashes = await host.documents.readAssetHashes(current.path);
            const missingTopIds = [...new Set(unansweredQuestions(draft, plan.part, file.questionIds).flatMap(unit => unit.targets.map(item => item.topId)))];
            for (const topId of missingTopIds) {
              if (runSignal.aborted) { stopped = true; break; }
              const targetNode = draftTop.get(topId);
              if (!targetNode) continue;
              let copies: Array<{ path: string; questionId: string }>;
              try { copies = await host.app.questionCopies(current.path, topId); } catch { continue; }
              for (const copy of copies) {
                if (copy.path === current.path && copy.questionId === topId) continue;
                try {
                  const donor = await host.documents.readQuestionWithHashes(copy.path, copy.questionId);
                  if (!donor) continue;
                  const merged = reuseExistingSolutions(targetNode, donor.node, targetHashes, donor.hashes, plan.part);
                  if (!merged) continue;
                  targetNode.attrs = merged.node.attrs;
                  targetNode.content = merged.node.content;
                  reusedTopIds.add(topId);
                  reused += merged.reusedItems;
                  reusedFrom.add(questionPaperName(copy.path));
                  if (!unansweredQuestions(draft, plan.part, new Set([topId])).length) break;
                } catch { /* An unreadable copy is skipped; AI can still fill the question. */ }
              }
            }
          }

          // 2. Send only what is still missing to ChalkLee AI.
          const remainingUnits = stopped ? [] : unansweredQuestions(draft, plan.part, file.questionIds);
          const remainingTargets = remainingUnits.reduce((sum, unit) => sum + unit.targets.length, 0);
          const reusedInFile = file.targets - remainingTargets;
          if (reusedInFile > 0 && !stopped) {
            host.progress?.(`正在${label}（${Math.min(plan.totalTargets, doneBeforeFile + reusedInFile)}/${plan.totalTargets} 题）…`);
          }
          let filled: Awaited<ReturnType<typeof fillAnswers>> = { answered: 0, skipped: 0, calls: [], updatedQuestionIds: [], updatedTopQuestionIds: [] };
          if (remainingTargets > 0 && !stopped) {
            credentials ??= await resolveCredentials(host);
            filled = await fillAnswers(draft, plan.part, credentials, runSignal,
              id => { const dataUrl = current.picture(id); return dataUrl ? { id, dataUrl, widthPt: 0, heightPt: 0 } : undefined; },
              {
                questionIds: file.questionIds,
                keepPartialOnAbort: true,
                onProgress: ({ processed }) => {
                  host.progress?.(`正在${label}（${Math.min(plan.totalTargets, doneBeforeFile + reusedInFile + processed)}/${plan.totalTargets} 题）…`);
                }
              }
            );
          }
          doneBeforeFile += file.targets;

          const updatedTopIds = [...new Set([...reusedTopIds, ...filled.updatedTopQuestionIds])];
          if (updatedTopIds.length > 0) {
            try {
              await host.documents.tidyDocument(current.path, current.revision, document => {
                document.content = draft.content;
                if (draft.provenance) document.provenance = draft.provenance;
                return { answered: filled.answered, reused: reusedTopIds.size };
              });
              touchedPaths.add(current.path);
              answered += filled.answered;
              skipped += filled.skipped;
              const afterTop = topQuestionMap(draft);
              for (const topId of updatedTopIds) {
                handledQuestions.add(`${current.path}\u0000${topId}`);
                if (!host.app?.questionCopies) continue;
                const beforeNode = beforeTop.get(topId), afterNode = afterTop.get(topId);
                if (!beforeNode || !afterNode) continue;
                try {
                  const copies = (await host.app.questionCopies(current.path, topId))
                    .filter(copy => !handledQuestions.has(`${copy.path}\u0000${copy.questionId}`));
                  if (!copies.length) continue;
                  const synced = await host.documents.syncQuestionCopies(current.path, topId, structuredClone(beforeNode), structuredClone(afterNode), copies);
                  for (const change of synced.changes) {
                    handledQuestions.add(`${change.path}\u0000${change.questionId}`);
                    touchedPaths.add(change.path);
                    syncedCopies++;
                  }
                } catch { /* Copy sync failures do not discard the saved paper. */ }
              }
            } catch (reason) {
              failedPapers.push({ path: relative(host.root, current.path), reason: reason instanceof Error ? reason.message : String(reason) });
            }
          } else {
            skipped += filled.skipped;
          }
          if (filled.aborted || runSignal.aborted) { stopped = true; break; }
        }
      } finally {
        host.progress?.(null);
      }

      const documents = [...touchedPaths].map(file => documentRef(file));
      const parts = [
        reused ? `沿用已有答案 ${reused} 处` : "",
        answered ? `ChalkLee AI 给 ${answered} 道题${label}（标为 AI）` : "",
        !reused && !answered ? `未能补出新的${plan.part === "analysis" ? "解析" : "答案"}` : "",
        syncedCopies ? `同步到 ${syncedCopies} 处副本` : "",
        skipped ? `${skipped} 题跳过` : "",
        stopped ? "已停止，已补好的内容已保留" : ""
      ].filter(Boolean);
      return output({
        answered, ...(reused ? { reused, reusedFrom: [...reusedFrom] } : {}), skipped, papers: touchedPaths.size,
        ...(syncedCopies ? { syncedCopies } : {}),
        ...(stopped ? { stopped: true } : {}),
        ...(plan.more ? { more: plan.more } : {}),
        ...(failedPapers.length ? { failedPapers } : {}),
        documents: [...touchedPaths].map(file => ({ path: relative(host.root, file), name: questionPaperName(file) })),
        nextStep: answered ? "AI 补写的内容已标为“答案（AI）”，可在题库“答案解析：AI 写的”中逐题核对。" : undefined
      }, { summary: parts.join("，"), documents });
    }
  })
];
