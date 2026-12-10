import { Type } from "typebox";
import type { ChalkLeeDocument } from "@chalklee/format";
import { parseRequirementPlan, REQUIREMENTS_MAX_LENGTH, requirementParagraphs, type RequirementOutcome } from "../../../shared/conversion/requirements";
import { applyRequirementPlan, REQUIREMENT_EDIT_PROMPT, REQUIREMENT_PLAN_PROMPT, tidyByRequirements } from "../../conversion/requirements";
import { ANSWER_PROMPT, applyAnswers, unansweredQuestions } from "../../conversion/answerFilling";
import { BOTH, PathParam, RevisionParam, defineTool, documentRef, output, relative, strict, written, type ChalkLeeTool } from "./toolKit";

/** Enough paragraphs for one reply to work through; a longer paper is read in parts. */
const PARAGRAPH_CHARS = 40_000;

/** Settings and the conversion model live in the main process; read them only when the tool runs. */
const settings = () => import("../../settings/ai");

async function conversionModel() {
  const { getAiCredentials } = await settings();
  return getAiCredentials("conversion").catch(() => null);
}

export const REQUIREMENT_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "conversion_requirements", label: "转换要求", surfaces: BOTH, kind: "write",
    description: "老师的“转换要求”：多是平时让 AI 把文档转成 LaTeX 时用的提示词，写在设置的“ChalkLee AI”→“转换原稿”或“外部 AI 连接”中（两边共用同一份）。每次转换完成后 ChalkLee 会按它整理文档，只改写法（标点、空格、公式边界和公式写法），或删去要求去掉的括号内容和整段；汉字、字母、数字和公式内容不变，程序逐处检查，不符合的修改不采用；老师要求时也设置纸张、字号、行距和选项排列，并给原稿没有答案的题补答案（标为“答案（AI）”，原稿的答案不动）；做不到的会说明原因。不传参数读取当前转换要求。requirements 保存新的转换要求并替换原有的，老师说“以后转换都这样”时先读出原有要求再合并后保存，空字符串清除。path 按转换要求整理一份 ChalkLee：老师要求整理已有文档、或刚改了转换要求时用；整理前的文档保留为版本，可撤销。",
    notes: {
      mcp: "没有配置转换模型时，传 path 会返回转换要求、整理说明（guide）、段落（paragraphs）和没有答案的题（unanswered），请按说明给出 plan、edits 和 answers 再调用一次；段落较多时用 paragraphOffset 分批读取，edits 可分几次提交。"
    },
    parameters: Type.Object({
      path: Type.Optional(PathParam),
      requirements: Type.Optional(Type.String({ maxLength: REQUIREMENTS_MAX_LENGTH, description: "新的转换要求全文，保存到设置并替换原有的；空字符串清除" })),
      expectedRevision: RevisionParam,
      plan: Type.Optional(Type.Record(Type.String(), Type.Unknown(), { description: "按 guide 读出的整理规则：replacements、fullWidthPunctuation、formulaCommands、unitSpacing、notDone" })),
      edits: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ minLength: 1, description: "paragraphs 中的段落 id" }),
        before: Type.String({ minLength: 1, maxLength: 2000 }), after: Type.String({ maxLength: 2000 })
      }, strict), { maxItems: 500 })),
      answers: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ minLength: 1, description: "unanswered 中的题目 id" }),
        answer: Type.Optional(Type.String({ maxLength: 6000 })), analysis: Type.Optional(Type.String({ maxLength: 6000 }))
      }, strict), { maxItems: 300 })),
      paragraphOffset: Type.Optional(Type.Integer({ minimum: 0, description: "从第几个段落开始返回 paragraphs" }))
    }, strict),
    execute: async ({ path: candidate, requirements: replacement, expectedRevision, plan: given, edits: givenEdits, answers: givenAnswers, paragraphOffset }, host, signal) => {
      const { conversionRequirements, setConversionRequirements } = await settings();
      if (replacement !== undefined) await setConversionRequirements(replacement);
      const requirements = await conversionRequirements();
      if (!candidate) return output({ requirements, ...(replacement !== undefined ? { saved: true } : {}) },
        { summary: replacement === undefined ? "读取转换要求" : requirements ? "保存了转换要求" : "清除了转换要求" });
      if (!requirements) throw new Error("还没有转换要求。老师可以在设置的“ChalkLee AI”或“外部 AI 连接”中填写，或把要求告诉 ChalkLee AI 后用 requirements 保存。");
      let tidy: (document: ChalkLeeDocument) => RequirementOutcome, revision = expectedRevision;
      if (given || givenEdits || givenAnswers) {
        // An external agent's reading: the same checks, and its answers only where the paper has none.
        const plan = parseRequirementPlan(given ?? {});
        tidy = document => {
          const outcome = applyRequirementPlan(document, plan, givenEdits ?? []);
          if (!plan.fillAnswers || !givenAnswers?.length) return outcome;
          const { answered } = applyAnswers(document, plan.fillAnswers.analysis, givenAnswers.map(item => ({ key: item.id, answer: item.answer, analysis: item.analysis })));
          return answered ? { ...outcome, answered } : outcome;
        };
      } else {
        const current = await host.documents.readCurrent(candidate);
        const credentials = await conversionModel();
        if (!credentials?.apiKey) {
          // Without a model ChalkLee can call, the agent reads the requirements and paragraphs itself; the checks stay the same.
          const paragraphs = requirementParagraphs(current.document).slice(paragraphOffset ?? 0);
          let size = 0, count = 0;
          while (count < paragraphs.length && (count === 0 || size + paragraphs[count].text.length <= PARAGRAPH_CHARS)) size += paragraphs[count++].text.length;
          const unanswered = unansweredQuestions(current.document, true).map(unit => ({ ...(unit.material ? { material: unit.material.slice(0, 2000) } : {}),
            items: unit.targets.map(item => ({ id: item.key, number: item.number, type: item.type, needs: item.needs, text: item.text.slice(0, 1500) })) }));
          return output({
            path: relative(host.root, current.path), revision: current.revision, requirements,
            guide: `${REQUIREMENT_PLAN_PROMPT}\n\n给出 plan 后，若有 instructions，再对 paragraphs 逐段给出 edits：\n${REQUIREMENT_EDIT_PROMPT}\n\n若 plan 有 fillAnswers，再给 unanswered 中的题写 answers：\n${ANSWER_PROMPT}\n题目中的 [图 id] 可用 document_preview 查看。\n\n然后带 path、expectedRevision、plan、edits 和 answers 再调用一次本工具。`,
            paragraphs: paragraphs.slice(0, count),
            ...(count < paragraphs.length ? { truncated: true, nextParagraphOffset: (paragraphOffset ?? 0) + count } : {}),
            ...(unanswered.length ? { unanswered: unanswered.slice(0, 40) } : {})
          }, { documents: [documentRef(current.path)] });
        }
        // ChalkLee reads the requirements and paragraphs with the conversion model, as at the end of a conversion, on a
        // copy of what it read; the result is written only if the paper has not changed since.
        const draft = structuredClone(current.document);
        const outcome = await tidyByRequirements(draft, requirements, credentials, signal ?? new AbortController().signal, {
          picture: id => { const dataUrl = current.picture(id); return dataUrl ? { id, dataUrl, widthPt: 0, heightPt: 0 } : undefined; }
        });
        revision = current.revision;
        tidy = document => {
          document.content = draft.content;
          document.appearance = draft.appearance;
          if (draft.provenance) document.provenance = draft.provenance;
          const { calls: _calls, ...rest } = outcome;
          return rest;
        };
      }
      const updated = await host.documents.tidyDocument(candidate, revision, tidy);
      const { changed, answered, notDone, rejected } = updated.outcome;
      const summary = [changed ? `改了 ${changed} 处` : "", answered ? `补了 ${answered} 道题的答案（标为 AI）` : ""].filter(Boolean).join("，");
      return output(written(host, updated, { changed, ...(answered ? { answered } : {}), ...(notDone.length ? { notDone } : {}), ...(rejected ? { rejected } : {}) }),
        { documents: [documentRef(updated.path)], summary: summary ? `按转换要求${summary}，可撤销` : "按转换要求检查过，没有需要改的地方" });
    }
  })
];
