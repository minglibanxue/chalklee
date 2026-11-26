import { Type } from "typebox";
import { parseRequirementPlan, REQUIREMENTS_MAX_LENGTH, requirementParagraphs, type RequirementEdit, type RequirementPlan } from "../../../shared/conversion/requirements";
import { applyRequirementPlan, REQUIREMENT_EDIT_PROMPT, REQUIREMENT_PLAN_PROMPT, suggestRequirementEdits } from "../../conversion/requirements";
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
    description: "老师的“转换要求”：多是平时让 AI 把文档转成 LaTeX 时用的提示词，写在设置的“ChalkLee AI”→“转换原稿”中。每次转换完成后 ChalkLee 会按它整理文档，只改写法（标点、空格、公式边界和公式写法），或删去要求去掉的括号内容和整段；汉字、字母、数字和公式内容不变，程序逐处检查，不符合的修改不采用，补答案、调版式等做不到的会说明原因。不传参数读取当前转换要求。requirements 保存新的转换要求并替换原有的，老师说“以后转换都这样”时先读出原有要求再合并后保存，空字符串清除。path 按转换要求整理一份 ChalkLee：老师要求整理已有文档、或刚改了转换要求时用；整理前的文档保留为版本，可撤销。",
    notes: {
      mcp: "没有配置转换模型时，传 path 会返回转换要求、整理说明（guide）和段落（paragraphs），请按说明给出 plan 和 edits 再调用一次；段落较多时用 paragraphOffset 分批读取，edits 可分几次提交。"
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
      paragraphOffset: Type.Optional(Type.Integer({ minimum: 0, description: "从第几个段落开始返回 paragraphs" }))
    }, strict),
    execute: async ({ path: candidate, requirements: replacement, expectedRevision, plan: given, edits: givenEdits, paragraphOffset }, host, signal) => {
      const { conversionRequirements, setConversionRequirements } = await settings();
      if (replacement !== undefined) await setConversionRequirements(replacement);
      const requirements = await conversionRequirements();
      if (!candidate) return output({ requirements, ...(replacement !== undefined ? { saved: true } : {}) },
        { summary: replacement === undefined ? "读取转换要求" : requirements ? "保存了转换要求" : "清除了转换要求" });
      if (!requirements) throw new Error("还没有转换要求。老师可以在设置的“ChalkLee AI”→“转换原稿”中填写，或把要求告诉 ChalkLee AI 后用 requirements 保存。");
      let plan: RequirementPlan, edits: RequirementEdit[], revision = expectedRevision;
      if (given || givenEdits) {
        plan = parseRequirementPlan(given ?? {});
        edits = givenEdits ?? [];
      } else {
        const current = await host.documents.readCurrent(candidate);
        const credentials = await conversionModel();
        if (!credentials?.apiKey) {
          // Without a model ChalkLee can call, the agent reads the requirements and paragraphs itself; the checks stay the same.
          const paragraphs = requirementParagraphs(current.document).slice(paragraphOffset ?? 0);
          let size = 0, count = 0;
          while (count < paragraphs.length && (count === 0 || size + paragraphs[count].text.length <= PARAGRAPH_CHARS)) size += paragraphs[count++].text.length;
          return output({
            path: relative(host.root, current.path), revision: current.revision, requirements,
            guide: `${REQUIREMENT_PLAN_PROMPT}\n\n给出 plan 后，若有 instructions，再对 paragraphs 逐段给出 edits：\n${REQUIREMENT_EDIT_PROMPT}\n\n然后带 path、expectedRevision、plan 和 edits 再调用一次本工具。`,
            paragraphs: paragraphs.slice(0, count),
            ...(count < paragraphs.length ? { truncated: true, nextParagraphOffset: (paragraphOffset ?? 0) + count } : {})
          }, { documents: [documentRef(current.path)] });
        }
        // ChalkLee reads the requirements and paragraphs with the conversion model, as at the end of a conversion; the
        // edits then apply to the content they were read from, or not at all.
        ({ plan, edits } = await suggestRequirementEdits(current.document, requirements, credentials, signal ?? new AbortController().signal));
        revision = current.revision;
      }
      const updated = await host.documents.tidyDocument(candidate, revision, document => applyRequirementPlan(document, plan, edits));
      const { changed, notDone, rejected } = updated.outcome;
      return output(written(host, updated, { changed, ...(notDone.length ? { notDone } : {}), ...(rejected ? { rejected } : {}) }),
        { documents: [documentRef(updated.path)], summary: changed ? `按转换要求改了 ${changed} 处，可撤销` : "按转换要求检查过，没有需要改的地方" });
    }
  })
];
