import { createHash } from "node:crypto";
import { Type } from "typebox";
import guide from "../externalAgentGuide.md?raw";
import documentFormat from "../../../../../../docs/chalklee-format.md?raw";
import documentSchema from "../../../../../../packages/format/schema/document.schema.json?raw";
import { AGENT_DIFFICULTY } from "../content";
import { MCP, defineTool, output, requireExternal, strict, type ChalkLeeTool } from "./toolKit";
import { chosenOcrService } from "../../conversion/sourceOcr";
import { PLAN_GUIDE } from "../../conversion/externalPlan";

export const EXTERNAL_AGENT_GUIDE = guide;
// Content-derived version changes whenever the bundled instructions change.
export const EXTERNAL_AGENT_GUIDE_VERSION = `sha256:${createHash("sha256").update(EXTERNAL_AGENT_GUIDE).digest("hex")}`;

const SessionId = Type.String({ pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" });
const withGuide = (value: object) => ({ ...value, guideTool: "conversion_guide", authoringGuideVersion: EXTERNAL_AGENT_GUIDE_VERSION });

/** External conversion sessions: the external AI reads the original on disk, builds a .chalklee file and delivers it here. */
export const CONVERSION_SESSION_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "conversion_guide", label: "转换指南", surfaces: MCP, kind: "read",
    description: "用户要求将 PDF、DOC、DOCX、EE、LaTeX 或 Markdown 转为 ChalkLee 时，先调用此工具读取转换流程、推荐做法与核对要求，仅用于转换；日常文档管理直接使用对应工具。part:\"document\" 读取文档格式说明（document.json 的写法），part:\"schema\" 读取 document.json 的 JSON Schema，part:\"plan\" 读取 plan.json 的写法（底稿返回 start.plan 时，只写结构交付）。",
    parameters: Type.Object({ part: Type.Optional(Type.Union([Type.Literal("document"), Type.Literal("schema"), Type.Literal("plan")])) }, strict),
    execute: async ({ part }) => output(part === "document" ? { part, format: documentFormat }
      : part === "schema" ? { part, schema: documentSchema }
      : part === "plan" ? { part, format: PLAN_GUIDE }
      : { guideVersion: EXTERNAL_AGENT_GUIDE_VERSION, instructions: EXTERNAL_AGENT_GUIDE })
  }),
  defineTool({
    name: "conversion_open", label: "建立转换会话", surfaces: MCP, kind: "write", long: true,
    description: "建立原稿转换会话，先读 conversion_guide。返回 sessionId、原稿在磁盘上的绝对路径 source、页数或部分数及指南版本；原稿的文字能直接读取时，或扫描件而老师给外部 AI 选用了文字识别时（扫描页先逐页识别，页数多时要几分钟），另返回 start：ChalkLee 按规则整理好的底稿文件夹（document.json 和 assets/，没有经过 AI），可以对照原稿改它再交付，也可以不用；每页都读出了文字时另有 start.plan 和 start.source：只写结构的 plan.json 和它依据的原稿清单，改 plan.json 交付比改整份 document.json 快；ChalkLee AI 转了一部分就停下（如模型余额不足）时，start 是它没转完的那份文档，只需接着转 imagePages 和核对 unsure；没有底稿时返回 startNote。原稿旁已有它的 ChalkLee 时另返回 convertsInto，交付结果会写回那一份；PDF 原稿且老师设置了文字识别时另返回 ocr（识别服务名称），扫描页可用 document_ocr 识别。建立后老师会在 ChalkLee 中看到外部 AI 正在转换并可随时停止；做好整份文档后用 conversion_deliver（加 preview:true 预览、不加则交付）。普通打开用 document_show。",
    parameters: Type.Object({
      path: Type.String({ minLength: 1 }),
      startIn: Type.Optional(Type.String({ minLength: 1, description: "底稿写在哪个文件夹（本机绝对路径）：你的工具只能读写某个文件夹（如任务文件夹）时传它，ChalkLee 在其中新建底稿文件夹，在工作区中时是隐藏文件夹。省略时写在系统临时文件夹。" }))
    }, strict),
    execute: async ({ path, startIn }, host) => {
      const { service, agent } = requireExternal(host);
      const opened = await service.openDocument(path, agent, startIn);
      // Told at the start, the OCR the teacher chose is there for a scan's pages.
      const ocr = opened.sourceKind === "pdf" ? await chosenOcrService() : undefined;
      return output(withGuide({ ...opened, ...(ocr ? { ocr } : {}) }));
    }
  }),
  defineTool({
    name: "conversion_deliver", label: "预览或交付转换结果", surfaces: MCP, kind: "write", long: true,
    description: "预览或交付自己做好的整份文档：document 传文件夹（含 document.json 和 assets/，如 conversion_open 返回的 start.folder）或工作区外 .chalklee 文件的本机绝对路径；底稿返回 start.plan 时也可以传改好的 plan.json，由 ChalkLee 像 ChalkLee AI 转换时一样按结构组装、修补和检查（写法见 conversion_guide({part:\"plan\"})）。PDF 原稿的题图可在 document.json 中写 {\"type\":\"image\",\"page\":页码,\"crop\":[x,y,宽,高]}（整页 0–1000），由 ChalkLee 从原稿裁出：贴合图形边缘、按原稿大小、保存时按打印分辨率重画。preview:true 时只用真实编辑器和打印链路渲染检查（每次最多三页截图、总页数、audit、分页报告 layout、交付时会问到的问题 problems、裁图范围 cuts、还没改动的没把握处 unsure；html:true 另返回卷面 HTML），不保存。不传 preview 时正式交付：程序先像 ChalkLee AI 转换时一样修补（合并解析版中重复的题、补题号等），再检查格式、图片引用、真实排版、原稿漏字、题号顺序与题目结构；发现的问题（problems，带 chk_ id）和底稿中规则没把握、原样未改的题（unsure）一起退回一次，改好或在 keep 中写 id 和原因后再交，再交时没有处理的逐处列给老师核对；通过后有题目时先返回 tagging，按说明标好题型、难度和标签后再带 tags 交一次（都不标传 tags:{questions:{}}）。保存至原稿所在目录，原稿旁已有它的 ChalkLee 时写回那一份并保留老师改过的内容；checks 写要老师核对的地方；draft:true 保存未完成结果且不隐藏原稿。交付后不追加独立校对；用户另行要求校对时可再次交付同一会话。",
    parameters: Type.Object({
      sessionId: SessionId,
      document: Type.String({ minLength: 1, description: "文件夹（含 document.json 和 assets/，图片文件名去掉扩展名就是 assetId）、.chalklee 文件或底稿的 plan.json（start.plan）的本机绝对路径；document.json 的写法见 conversion_guide({part:\"document\"})，plan.json 的写法见 conversion_guide({part:\"plan\"})。" }),
      preview: Type.Optional(Type.Boolean({ default: false, description: "true 时仅渲染预览和检查漏字，不保存" })),
      pages: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 3, description: "preview:true 时查看的页码，每次最多 3 页" })),
      html: Type.Optional(Type.Boolean({ default: false, description: "preview:true 时另返回所看几页的实际卷面 HTML" })),
      agentName: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
      draft: Type.Optional(Type.Boolean({ default: false })),
      checks: Type.Optional(Type.Array(Type.Object({
        nodeId: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
        question: Type.Optional(Type.String({ minLength: 1, maxLength: 20 })),
        page: Type.Optional(Type.Integer({ minimum: 1 })),
        reason: Type.String({ minLength: 4, maxLength: 300 })
      }, strict), { maxItems: 200 })),
      keep: Type.Optional(Type.Array(Type.Object({
        id: Type.String({ pattern: "^chk_[0-9a-f]{8}$" }),
        reason: Type.String({ minLength: 6, maxLength: 300 })
      }, strict), { maxItems: 200 })),
      tags: Type.Optional(Type.Object({
        questions: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String({ maxLength: 100 }), { maxItems: 7 }), { description: '每题一项：{"q1":["题型","medium","标签1","标签2"]}，键是 tagging.questions 中的 id，依次写题型、难度和 0–5 个标签；已经定下的题型和难度写空字符串' })),
        tags: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String({ maxLength: 100 }), { maxItems: 5 }), { description: "旧写法，和 types、difficulty 一起用；新写法只用 questions" })),
        groups: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String({ maxLength: 100 }), { maxItems: 12 }))),
        types: Type.Optional(Type.Record(Type.String(), Type.String({ maxLength: 20 }))),
        difficulty: Type.Optional(Type.Record(Type.String(), AGENT_DIFFICULTY)),
        course: Type.Optional(Type.String({ maxLength: 20, description: "tagging.course 为 null 时，从 tagging.courses 中选出的学段学科" }))
      }, strict))
    }, strict),
    execute: async ({ sessionId, document, preview, pages, html, agentName, draft, tags, keep, checks }, host) => {
      const { service, agent } = requireExternal(host);
      if (preview) return output(await service.previewOwn(sessionId, document, pages, html ?? false));
      return output(await service.finishOwn(sessionId, agentName ?? agent, { document, ...(checks ? { checks } : {}) }, draft ?? false, tags, keep));
    }
  })
];
