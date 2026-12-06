import { createHash } from "node:crypto";
import { Type } from "typebox";
import guide from "../externalAgentGuide.md?raw";
import documentFormat from "../../../../../../docs/chalklee-format.md?raw";
import documentSchema from "../../../../../../packages/format/schema/document.schema.json?raw";
import { AGENT_DIFFICULTY } from "../content";
import { MCP, defineTool, output, requireExternal, strict, type ChalkLeeTool } from "./toolKit";

export const EXTERNAL_AGENT_GUIDE = guide;
// Content-derived version changes whenever the bundled instructions change.
export const EXTERNAL_AGENT_GUIDE_VERSION = `sha256:${createHash("sha256").update(EXTERNAL_AGENT_GUIDE).digest("hex")}`;

const SessionId = Type.String({ pattern: "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" });
const withGuide = (value: object) => ({ ...value, guideTool: "conversion_guide", authoringGuideVersion: EXTERNAL_AGENT_GUIDE_VERSION });

/** External conversion sessions: the external AI reads the original on disk, builds a .chalklee file and delivers it here. */
export const CONVERSION_SESSION_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "conversion_guide", label: "转换指南", surfaces: MCP, kind: "read",
    description: "用户要求将 PDF、DOC、DOCX、LaTeX 或 Markdown 转为 ChalkLee 时，先调用此工具读取转换流程与核对要求，仅用于转换；日常文档管理直接使用对应工具。part:\"document\" 读取 .chalklee 文件格式说明，part:\"schema\" 读取 document.json 的 JSON Schema。",
    parameters: Type.Object({ part: Type.Optional(Type.Union([Type.Literal("document"), Type.Literal("schema")])) }, strict),
    execute: async ({ part }) => output(part === "document" ? { part, format: documentFormat }
      : part === "schema" ? { part, schema: documentSchema }
      : { guideVersion: EXTERNAL_AGENT_GUIDE_VERSION, instructions: EXTERNAL_AGENT_GUIDE })
  }),
  defineTool({
    name: "conversion_open", label: "建立转换会话", surfaces: MCP, kind: "write",
    description: "建立原稿转换会话，先读 conversion_guide。返回 sessionId、原稿在磁盘上的绝对路径 source、页数或部分数及指南版本；原稿旁已有它的 ChalkLee 时另返回 convertsInto，交付结果会写回那一份。建立后老师会在 ChalkLee 中看到外部 AI 正在转换并可随时停止；你用自己的工具和代码直接读取 source 生成完整 .chalklee，再用 preview_document 检查、finish 交付。普通打开用 document_open。",
    parameters: Type.Object({ path: Type.String({ minLength: 1 }) }, strict),
    execute: async ({ path }, host) => { const { service, agent } = requireExternal(host); return output(withGuide(await service.openDocument(path, agent))); }
  }),
  defineTool({
    name: "list_import_sessions", label: "转换会话列表", surfaces: MCP, kind: "read",
    description: "列出当前工作区的外部转换会话；stopped 表示用户已在 ChalkLee 中停止，不能继续写入。",
    parameters: Type.Object({}, strict),
    execute: async (_args, host) => output(await requireExternal(host).service.listSessions())
  }),
  defineTool({
    name: "preview_document", label: "预览转换结果", surfaces: MCP, kind: "read",
    description: "用真实 ChalkLee 编辑器和打印链路渲染自己生成的 .chalklee（传本机绝对路径 document），每次最多返回三页截图，同时返回总页数、audit、全部页面的分页报告 layout，以及原稿中在文档里找不到的文字 missing；格式或结构有误时返回与 finish 相同的原因；html:true 另返回实际卷面 HTML，便于写文档 CSS。",
    parameters: Type.Object({
      sessionId: SessionId,
      document: Type.String({ minLength: 1, description: "自己生成的 .chalklee 文件的本机绝对路径，放在工作区外；格式见 conversion_guide({part:\"document\"})。" }),
      pages: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 3 })),
      html: Type.Optional(Type.Boolean({ default: false }))
    }, strict),
    execute: async ({ sessionId, document, pages, html }, host) => output(await requireExternal(host).service.previewOwn(sessionId, document, pages, html ?? false))
  }),
  defineTool({
    name: "finish", label: "完成转换", surfaces: MCP, kind: "write",
    description: "交付自己生成的完整 .chalklee（传工作区外的本机绝对路径 document）。程序检查格式、结构、图片引用、真实排版，并核对原稿文字是否都在文档中（找不到的带 chk_ id 返回，补进文档或在 keep 中写 id 和原因）；通过后有题目时先返回 tagging，按其中说明标好题型、难度和知识点后再带 tags 交一次（都不标传 tags:{tags:{}}）。保存至原稿所在目录，原稿旁已有它的 ChalkLee 时写回那一份并保留老师改过的内容；checks 写自己没把握、要老师核对的地方。直接交付，不追加独立校对；用户另行要求校对时可再次 finish 同一会话。draft:true 保存未完成的结果，原稿不隐藏。",
    parameters: Type.Object({
      sessionId: SessionId,
      agentName: Type.String({ minLength: 1, maxLength: 100 }),
      document: Type.String({ minLength: 1, description: "自己生成的 .chalklee 文件的本机绝对路径，放在工作区外；格式见 conversion_guide({part:\"document\"})。" }),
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
        tags: Type.Record(Type.String(), Type.Array(Type.String({ maxLength: 100 }), { maxItems: 3 })),
        groups: Type.Optional(Type.Record(Type.String(), Type.Array(Type.String({ maxLength: 100 }), { maxItems: 12 }))),
        types: Type.Optional(Type.Record(Type.String(), Type.String({ maxLength: 20 }))),
        difficulty: Type.Optional(Type.Record(Type.String(), AGENT_DIFFICULTY)),
        course: Type.Optional(Type.String({ maxLength: 20, description: "tagging.course 为 null 时，从 tagging.courses 中选出的学段学科" }))
      }, strict))
    }, strict),
    execute: async ({ sessionId, agentName, document, draft, tags, keep, checks }, host) =>
      output(await requireExternal(host).service.finishOwn(sessionId, agentName, { document, ...(checks ? { checks } : {}) }, draft ?? false, tags, keep))
  })
];
