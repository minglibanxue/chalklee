import { Type } from "typebox";
import type { AssistantSimilarQuestion, AssistantSimilarQuestionSource } from "../../../shared/agent/assistant";
import { AI_SIMILAR_BASKET_PATH, extractDraftQuestionEntry } from "../../../shared/questionBank/search";
import { AGENT_CONTENT_FORMAT, agentContentBlocks } from "../content";
import { ASSISTANT, defineTool, displayName, output, relative, strict, type ChalkLeeTool } from "./toolKit";

const MAX_SIMILAR_QUESTIONS = 10;

const MAX_SLOT = 20;

interface PreparedCandidate {
  direction: string;
  slot?: number;
  note?: string;
  block: Record<string, unknown>;
}

/** Accepts either `{ direction, slot?, note?, question: { type, stem, ... } }` or a flat `{ type, direction, stem, ... }`. */
function unwrapCandidate(raw: unknown, index: number): PreparedCandidate {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`第 ${index + 1} 道候选题必须是对象。`);
  }
  const item = raw as Record<string, unknown>;
  const direction = typeof item.direction === "string" && item.direction.trim() ? item.direction.trim().slice(0, 40) : "相似题";
  const source = item.question && typeof item.question === "object" && !Array.isArray(item.question)
    ? item.question as Record<string, unknown>
    : item;
  const slot = Number.isInteger(item.slot) && (item.slot as number) >= 1 && (item.slot as number) <= MAX_SLOT ? item.slot as number : undefined;
  const note = typeof item.note === "string" && item.note.trim() ? item.note.trim().slice(0, 40) : undefined;
  const { direction: _direction, slot: _slot, note: _note, ...rest } = source;
  const type = typeof rest.type === "string"
    ? rest.type
    : Array.isArray(rest.questions) ? "questionGroup" : "question";
  return { direction, ...(slot ? { slot } : {}), ...(note ? { note } : {}), block: { ...rest, type } };
}

export const SIMILAR_QUESTION_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "similar_questions",
    label: "生成相似题",
    surfaces: ASSISTANT,
    kind: "read",
    description: `在右侧把出好的相似题显示成候选题卡（不改动任何文档），老师在卡上加入选题篮、存入题库或换一道。多道题（尤其带图题）每想好 1 道就立刻调用一次，逐道给出，避免单次输出过长被截断；纯文字短题也可一次传 1–${MAX_SIMILAR_QUESTIONS} 道。每道题都需完整、可解并附答案和分步解析；需要配图时在 stem 或 options 中用简洁的 graphic SVG 画出。questions 中每项写 {"direction":"举一反三|易错专练|提高难度|改变题型|生活情境|降低难度|自定义说明","slot":2,"note":"请核对配图","question":{...}}：slot 是老师看到的第几道，换掉某一道时必填、写那道的序号，原地替换；新出的题省略 slot，依次排在后面；note 是写在这张卡上的一句核对提醒（20 字以内，没有就省略）。question 格式同 content_insert 的 question/questionGroup：${AGENT_CONTENT_FORMAT}`,
    parameters: Type.Object({
      source: Type.Optional(Type.Object({
        path: Type.String({ minLength: 1, description: "母题所在文档的工作区相对路径" }),
        questionId: Type.String({ minLength: 1, description: "母题的 id" }),
        label: Type.Optional(Type.String({ maxLength: 60, description: "母题题号，如“第 3 题”" }))
      }, strict)),
      questions: Type.Array(Type.Record(Type.String(), Type.Unknown()), { minItems: 1, maxItems: MAX_SIMILAR_QUESTIONS })
    }, strict),
    execute: async ({ source, questions }, host) => {
      const prepared = questions.map(unwrapCandidate);
      const nodes = agentContentBlocks(prepared.map(item => item.block));
      const candidates: AssistantSimilarQuestion[] = nodes.map((node, index) => {
        if (node.type !== "question" && node.type !== "questionGroup") {
          throw new Error(`第 ${index + 1} 项必须是题目（question）或题组（questionGroup）。`);
        }
        const id = String(node.attrs.id);
        const direction = prepared[index].direction;
        const shaped = node as unknown as AssistantSimilarQuestion["node"];
        const entry = extractDraftQuestionEntry({ node: shaped, sourceLabel: direction }, AI_SIMILAR_BASKET_PATH, id);
        const hasSolutions = Boolean(
          entry.answer || entry.analysis || entry.solutionState?.ai
          || (entry.kind !== "writing" && entry.solutionState && (!entry.solutionState.missingAnswer || !entry.solutionState.missingAnalysis))
        );
        return {
          id,
          direction,
          node: shaped,
          type: entry.type,
          difficulty: entry.difficulty,
          score: entry.score,
          tags: entry.tags,
          hasSolutions,
          ...(prepared[index].slot ? { slot: prepared[index].slot } : {}),
          ...(prepared[index].note ? { note: prepared[index].note } : {})
        };
      });

      let resolvedSource: AssistantSimilarQuestionSource | undefined;
      if (source) {
        const info = await host.documents.info(source.path).catch(() => null);
        const resolvedPath = info?.path ?? source.path;
        const rel = info ? relative(host.root, info.path) : source.path;
        resolvedSource = {
          path: resolvedPath,
          relativePath: rel,
          documentTitle: displayName(resolvedPath),
          questionId: source.questionId,
          ...(source.label ? { label: source.label } : {})
        };
      }

      return output(
        {
          count: candidates.length,
          directions: candidates.map(item => item.direction),
          ...(candidates.some(item => item.slot) ? { slots: candidates.map(item => item.slot ?? null) } : {}),
          note: "候选题卡已显示在右侧供老师挑选，没有改动任何文档。回复不要复述题干，核对提醒写在 note 里；全部出完后最多用一句话收尾。"
        },
        {
          summary: `已生成 ${candidates.length} 道候选题`,
          similarQuestions: { ...(resolvedSource ? { source: resolvedSource } : {}), questions: candidates }
        }
      );
    }
  })
];
