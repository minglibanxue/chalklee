import { tagChoices, TagCourse } from "./automaticTags";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { Type } from "typebox";
import type { DocumentVersions } from "../../../shared/document/versions";
import { type TrashRevision, agentQuestionTypeFilter, isQuestionCollectionPath, QUESTION_DIFFICULTY_LABELS, QUESTION_FILTER_CHOICE, QUESTION_FILTER_UNSET, QUESTION_SOLUTION_FILTERS, questionSolutionStateOf } from "../../../shared/questionBank/search";
import { isQuestionRegion } from "../../../shared/questionBank/regions";
import { knowledgeGrades } from "../../../shared/questionBank/knowledge";
import { AGENT_DIFFICULTY_FILTER } from "../content";
import { MAX_MEMORY_LENGTH } from "../assistant/memory";
import { ORGANIZE_GUIDE } from "../guides";
import { ASSISTANT, BOTH, PathParam, WITH_PLUGINS, defineTool, documentRef, output, relative, requireApp, strict, type BankInsertResult, type ChalkLeeTool, type ToolHost } from "./toolKit";
import { organizeConfirmation, organizePreview, planOrganize, runOrganize, undoOrganize } from "./workspaceOrganize";
import { planTagEdit, runTagEdit, tagEditConfirmation, tagTreeListing, undoTagEdit } from "./questionTags";
import { conversionActionConfirmation, conversionConfirmation, markOriginals, MAX_CONVERSIONS, planConversionAction, planConversions, runConversionAction, startConversions } from "./conversionPlan";
import { conversionFollowUp, conversionFollowUpText, conversionUnfinished, type ConversionTask } from "../../../shared/conversion/tasks";
import type { ChalkLeeDocument } from "@chalklee/format";
import type { WorkspaceSplitPart } from "../../../shared/contracts";
import { mergedName } from "../../../shared/document/combine";
import { splitBlocks, splitParts } from "../../../shared/document/splitPlan";

const conversionDetail = (task: ConversionTask) => {
  const followUp = conversionFollowUp(task);
  return followUp ? conversionFollowUpText(followUp) : task.status === "draft" ? conversionUnfinished(task).detail : task.error;
};

const QuestionRef = Type.Object({ path: PathParam, questionId: Type.String({ minLength: 1 }) }, strict);
const KnowledgeRef = Type.Object({ path: PathParam, knowledgeId: Type.String({ minLength: 1 }) }, strict);

/** Pages written as a teacher would: "1-4", "5,7-9", "3–6". */
function pageList(text: string): number[] {
  const pages: number[] = [];
  for (const piece of text.split(/[,，、\s]+/).filter(Boolean)) {
    const range = piece.match(/^(\d+)(?:[-–—~～至到](\d+))?$/);
    if (!range) throw new Error(`看不懂页码“${piece}”，请写成“1-4”或“5,7-9”。`);
    const from = Number(range[1]), to = Number(range[2] ?? range[1]);
    if (!from || to < from) throw new Error(`页码“${piece}”不对。`);
    for (let page = from; page <= to; page++) pages.push(page);
  }
  return pages;
}

/** Every node's top-level block, so a question inside a box splits at the box. */
function topLevelIds(document: ChalkLeeDocument): Map<string, string> {
  const ids = new Map<string, string>();
  const visit = (node: { attrs?: Record<string, unknown>; content?: unknown[] }, top: string) => {
    if (typeof node.attrs?.id === "string") ids.set(node.attrs.id, top);
    for (const child of node.content ?? []) visit(child as typeof node, top);
  };
  for (const block of document.content.content as Array<{ attrs?: Record<string, unknown>; content?: unknown[] }>) {
    if (typeof block.attrs?.id === "string") visit(block, block.attrs.id);
  }
  return ids;
}
const trashName = () => process.platform === "darwin" ? "废纸篓" : "回收站";

// External clients ask for approval in their own conversation. Bind each preview to one operation,
// including the workspace, deletion policy and current impact, without retaining question text.
const trashPreviews = new Map<string, { scope: string; expires: number }>();
const previewLifetime = 10 * 60_000;

function rememberTrashPreview(scope: string) {
  const now = Date.now();
  for (const [id, entry] of trashPreviews) if (entry.expires <= now) trashPreviews.delete(id);
  if (trashPreviews.size >= 256) trashPreviews.delete(trashPreviews.keys().next().value!);
  const id = randomUUID();
  trashPreviews.set(id, { scope, expires: now + previewLifetime });
  return id;
}

async function trashPlan(host: ToolHost, candidate: string, keepQuestions?: boolean) {
  const info = await host.documents.info(candidate);
  const name = relative(host.root, info.path);
  const archive = isQuestionCollectionPath(name);
  const directory = info.kind === "directory";
  const papers = directory || info.kind === "chalklee";
  if (archive && keepQuestions) throw new Error("不能将归档文档中的题目再次归档到自身。");
  const protect = papers && !archive && keepQuestions !== false;
  const plan = papers ? await host.app?.orphanQuestions?.([info.path]).catch(() => null) : null;
  const ready = !papers || Boolean(plan?.ready && !plan.mixed);
  const count = plan?.count ?? 0, total = plan?.total ?? 0;
  const different = plan?.items?.filter(q => q.different).length ?? 0;
  const detail = [
    directory ? "文件夹中的全部内容都会一起移走。" : "",
    archive ? "这是归档" + (directory ? "目录" : "文件") + "，删除后不会再次归档。" : "",
    !ready ? (plan?.unavailable ? "有文档无法读取，不能确认题目是否留存。" : "暂时无法确认哪些题会受影响。")
      : total ? "共 " + total + " 道题。" + (count
        ? (total - count ? (total - count) + " 道在其他文档中也有。" : "") + count + " 道的完整内容只在这里。"
        : "其他文档中都有完整留存，删除后仍可搜到。") : "",
    different ? "其中 " + different + " 道在别处有相同题面，但答案、解析或属性有差异。" : "",
    ready && count ? (protect ? "将先归档这 " + count + " 道题，再移到" + trashName() + "。" : "直接删除将失去这 " + count + " 道题的独有内容。") : "",
    !ready && host.surface === "assistant" ? (protect ? "归档失败不会删除。" : "直接删除可能丢失题目。") : ""
  ].join("");
  const revision = plan?.selectionRevision && plan.impactRevision
    ? { selectionRevision: plan.selectionRevision, impactRevision: plan.impactRevision } : undefined;
  const scope = JSON.stringify([host.root, host.external?.agent, info.path, info.kind, info.size, info.modifiedAt, protect, archive,
    revision, total, count, different]);
  return { info, name, archive, protect, plan, total, count, different, detail, revision, scope, ready, papers };
}
async function trashFile(host: ToolHost, file: string, protect: boolean, trashPreview?: TrashRevision) {
  const result = await requireApp(host).ui<{ keptQuestions?: number; keptIn?: string | string[] }>({
    action: "file", operation: "trash", path: file, ...(protect ? { keepQuestions: true } : {}), ...(trashPreview ? { trashPreview } : {})
  });
  return output({ trashed: relative(host.root, file), ...(result?.keptQuestions ? { keptQuestions: result.keptQuestions, keptIn: result.keptIn } : {}) });
}

const absolute = async (host: ToolHost, candidate: string) => (await host.documents.info(candidate)).path;
const versionTime = (time: number) => new Date(time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
const resolveQuestions = (host: ToolHost, questions: Array<{ path: string; questionId: string }>) =>
  Promise.all(questions.map(async question => ({ path: await absolute(host, question.path), questionId: question.questionId })));

/** question_search with knowledge: the library's knowledge cards, by words, tags, folders and grade. */
async function searchKnowledgeOutput(host: ToolHost, filters: { query?: string; tags?: string[]; folders?: string[]; grade?: number }, limit: number) {
  const app = requireApp(host);
  if (!app.searchKnowledge) throw new Error("这里不能搜索知识。");
  const response = await app.searchKnowledge({ query: filters.query ?? "", ...(filters.tags?.length ? { tagUnits: filters.tags.map(tag => [tag]), tagMatch: "all" } : {}),
    ...(filters.folders?.length ? { folders: filters.folders } : {}), ...(filters.grade ? { grade: filters.grade } : {}), limit });
  const clip = (text: string, size: number) => text.length > size ? `${text.slice(0, size)}…` : text;
  return output({
    total: response.total, index: response.status.state === "ready" ? undefined : `题库索引中（${response.status.indexedDocuments}/${response.status.totalDocuments}）`,
    knowledge: response.items.map(item => ({
      path: item.relativePath, knowledgeId: item.knowledgeId, document: item.documentTitle, title: item.title,
      section: item.trail.length ? item.trail.join(" › ") : undefined, tags: item.tags.length ? item.tags : undefined,
      grades: knowledgeGrades(item).length ? knowledgeGrades(item) : undefined, text: clip(item.text, 200), copies: item.copies || undefined
    })),
    ...(response.pending ? { note: `${response.pending} 份文档的知识还没整理，其中的知识按标题找出，可能不全` } : {})
  }, { summary: `找到 ${response.total} 条知识` });
}

export const APP_TOOLS: ChalkLeeTool[] = [
  defineTool({
    name: "file_move", label: "移动或改名", surfaces: BOTH, kind: "write",
    description: "移动一个文件或文件夹，或改名，或两者同时进行；目标文件夹不存在会自动新建，不覆盖同名项目，不能放入自身。已打开的文档、未保存内容和撤销记录都会保留。整理多个项目（3 个以上）用 file_organize。",
    parameters: Type.Object({
      path: PathParam, directory: Type.Optional(Type.String({ description: "目标文件夹，\".\" 为工作区根目录；省略表示留在原处" })),
      name: Type.Optional(Type.String({ minLength: 1, maxLength: 180, description: "新名称，扩展名自动保留；省略表示不改名" }))
    }, strict),
    execute: async ({ path: candidate, directory, name }, host) => {
      if (directory === undefined && name === undefined) throw new Error("请提供目标文件夹 directory 或新名称 name。");
      const plan = await planOrganize(host, { moves: [{ path: candidate, to: directory ?? path.dirname(relative(host.root, await absolute(host, candidate))), name }] });
      if (!plan.moves.length) return output({ unchanged: relative(host.root, await absolute(host, candidate)) });
      const result = await runOrganize(host, plan, { single: true });
      return output({ moved: relative(host.root, path.join(plan.moves[0].directory, plan.moves[0].name)), ...(result.createdFolders.length ? { createdFolders: result.createdFolders } : {}) });
    }
  }),
  defineTool({
    name: "file_copy", label: "复制", surfaces: BOTH, kind: "write",
    description: "复制文件或文件夹到目标文件夹（省略为原位置），重名时自动生成“副本”。",
    parameters: Type.Object({ path: PathParam, directory: Type.Optional(Type.String()) }, strict),
    execute: async ({ path: candidate, directory }, host) => {
      const source = await absolute(host, candidate);
      const copied = await requireApp(host).ui<{ targetPath?: string }>({ action: "file", operation: "copy", path: source, directory: directory ? await absolute(host, directory) : path.dirname(source) });
      return output({ copy: copied.targetPath ? relative(host.root, copied.targetPath) : undefined });
    }
  }),
  defineTool({
    name: "file_merge", label: "合并文件", surfaces: BOTH, kind: "write",
    description: "把几份 PDF，或几份 ChalkLee，按给出的先后合并为一份新文件，存在第一份所在的文件夹，原文件不变，与目录中多选后“合并为一份”相同。PDF 逐页原样合并，每份在新 PDF 中有一个书签；ChalkLee 沿用第一份的排版，后面的每份从新的一页开始，题号保持各自原来的样子。不能把 PDF 和 ChalkLee 混在一起合并，Word 原稿请先转换。",
    notes: {
      assistant: "试卷和答案分成两个原稿时，直接转换会把答案归到各题（conversion_start），比合并文件更好。",
      mcp: "试卷和答案分成两个原稿时，转换试卷（conversion_open）时对照答案原稿把答案写进各题，比合并文件更好。"
    },
    parameters: Type.Object({
      paths: Type.Array(PathParam, { minItems: 2, maxItems: 100, description: "要合并的文件，按合并后的先后排列" }),
      name: Type.Optional(Type.String({ minLength: 1, maxLength: 180, description: "新文件名称，扩展名自动加上；省略时自动取名（试卷和答案取“某某（含答案）”）" }))
    }, strict),
    execute: async ({ paths, name }, host) => {
      const files = await Promise.all(paths.map(candidate => absolute(host, candidate)));
      const merged = await requireApp(host).ui<{ created: string[] }>({ action: "combine", operation: "merge", paths: files, name: name ?? mergedName(files.map(file => path.basename(file))) });
      return output({ created: relative(host.root, merged.created[0]) }, { documents: [documentRef(merged.created[0])] });
    }
  }),
  defineTool({
    name: "file_split", label: "拆分文件", surfaces: BOTH, kind: "write",
    description: "把一份 PDF 或 ChalkLee 拆成几份新文件，存在原文件旁边，原文件不变，与目录右键“拆分”相同。PDF 用 pages 写每份的页码（如 \"1-4\"、\"5,7-9\"，从 1 起）；ChalkLee 用 from 写每份从哪一块开始（document_outline 返回的标题、分割线或题目的 id），每份到下一份开始前为止，第一份不从开头开始时，前面的内容不要。只写想要的那几份。ChalkLee 拆出的每份沿用原排版，题号保持原来的样子。",
    parameters: Type.Object({
      path: PathParam,
      parts: Type.Array(Type.Object({
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 180, description: "这一份的名称；省略时用它开头的标题，PDF 用“原名 第几页”" })),
        pages: Type.Optional(Type.String({ minLength: 1, description: "PDF：这一份的页码" })),
        from: Type.Optional(Type.String({ minLength: 1, description: "ChalkLee：这一份开头那一块的 id" }))
      }, strict), { minItems: 1, maxItems: 200 })
    }, strict),
    execute: async ({ path: candidate, parts }, host) => {
      const info = await host.documents.info(candidate);
      const stem = path.basename(info.path).replace(/\.[^.]+$/, "");
      let split: WorkspaceSplitPart[];
      if (info.kind === "pdf") {
        split = parts.map(part => {
          if (!part.pages) throw new Error("PDF 的每一份都要写 pages。");
          const pages = pageList(part.pages);
          return { name: part.name ?? `${stem} 第${part.pages.replace(/\s+/g, "").replace(/[-—~～至到]/g, "–").replace(/,/g, "、")}页`, pages };
        });
      } else if (info.kind === "chalklee") {
        const { document } = await host.documents.readDocument(info.path);
        const blocks = splitBlocks(document);
        const top = topLevelIds(document);
        const starts = parts.map(part => {
          if (!part.from) throw new Error("ChalkLee 的每一份都要写 from。");
          const id = top.get(part.from);
          if (!id) throw new Error(`文档中没有 id 为 ${part.from} 的内容，请先用 document_outline 读取。`);
          return id;
        });
        // Each part runs up to the next one, as the document is when split: unsaved changes are saved first.
        const plans = splitParts(blocks, new Set(starts), stem);
        split = starts.map((start, index) => ({ name: parts[index].name ?? plans.find(item => item.firstId === start)?.name ?? `${stem} ${index + 1}`, firstId: start }));
      } else throw new Error("只能拆分 PDF 或 ChalkLee。Word 原稿请先转换。");
      const result = await requireApp(host).ui<{ created: string[] }>({ action: "combine", operation: "split", path: info.path, parts: split });
      return output({ created: result.created.map(file => relative(host.root, file)) }, { documents: result.created.map(file => documentRef(file)) });
    }
  }),
  defineTool({
    name: "file_trash", label: "移到废纸篓", surfaces: BOTH, kind: "destructive",
    description: "移到系统废纸篓或回收站。普通文档默认先归档删除后无法完整保留的题目。仅在老师明确不要题目时传 keepQuestions:false。要归档全部题目请先用 question_insert 的 archive:true。",
    notes: { assistant: "会先请用户确认。", mcp: "先用 preview:true 检查影响，向用户说明目标及会保留或失去的题数。用户同意后再调用，传相同的 path、保留选项和返回的 previewId。省略 previewId 只预览。删除归档须明确同意。不可绕过 ChalkLee 用系统命令删除。" },
    parameters: Type.Object({
      path: PathParam,
      keepQuestions: Type.Optional(Type.Boolean({ description: "默认保护仅存的完整题目。false 表示明确放弃保留。" })),
      preview: Type.Optional(Type.Boolean({ description: "只检查影响，不写文件、不删除。" })),
      previewId: Type.Optional(Type.String({ minLength: 1, maxLength: 100, description: "用户同意后的单次执行凭据，预览返回，10 分钟内有效。" }))
    }, strict),
    confirm: async ({ path: candidate, keepQuestions, preview }, host) => {
      if (preview) return null;
      const { info, detail, protect, count, ready } = await trashPlan(host, candidate, keepQuestions);
      return { title: "将“" + path.basename(info.path) + "”移到" + trashName(), detail: detail || undefined,
        action: protect && (!ready || count) ? "归档并删除" : "移到" + trashName() };
    },
    execute: async ({ path: candidate, keepQuestions, preview, previewId }, host) => {
      requireApp(host);
      if (preview && previewId) throw new Error("预览时请勿传入 previewId。");
      // Consume the ID before asynchronous reads. An interrupted or failed operation must be previewed again.
      const planned = previewId ? trashPreviews.get(previewId) : undefined;
      if (previewId) trashPreviews.delete(previewId);
      const { info, name, archive, protect, plan, total, count, different, detail, revision, scope, ready, papers } =
        await trashPlan(host, candidate, keepQuestions);
      if (host.surface === "assistant" && !preview && !previewId) return trashFile(host, info.path, protect);
      if (!ready || (papers && !revision)) {
        throw new Error(detail + "没有删除任何文件。请等待题库就绪或恢复文件读取后重新预览，不要直接操作磁盘。");
      }
      if (!previewId) {
        return output({ preview: true, previewId: rememberTrashPreview(scope), path: name,
          summary: "将《" + name + "》移到" + trashName() + "。" + detail,
          archive, total, elsewhere: total - count, affected: count, different,
          willArchive: protect ? count : 0, willLose: protect ? 0 : count,
          ...(plan?.items?.length ? { questions: plan.items.slice(0, 30).map(q => ({
            path: relative(host.root, q.path), number: q.number, ...(q.different ? { different: true } : {})
          })), truncated: plan.items.length > 30 } : {}),
          next: "尚未删除。请先向老师说明影响，得到明确同意后再用相同路径、保留选项和 previewId 执行。" });
      }
      if (!planned || planned.expires <= Date.now() || planned.scope !== scope) {
        throw new Error("预览已失效或删除影响有变化，没有删除。请重新预览并征得老师同意。");
      }
      return trashFile(host, info.path, protect, revision);
    }
  }),
  defineTool({
    // Moves change the tree, so external clients ask before running it, as the assistant's card does.
    name: "file_organize", label: "整理目录", surfaces: BOTH, kind: "destructive",
    description: "按一份完整方案整理工作区目录：把文件或文件夹移到目标文件夹（可同时改名，目标文件夹不存在会自动新建）、另建空文件夹、删除整理后变空的文件夹。与 ChalkLee 在同一文件夹的原稿（PDF/DOC/DOCX/LaTeX/Markdown）自动随它移动并保持原名，方案中只需列出 ChalkLee。先整体检查（来源存在、不覆盖同名、不把文件夹放入自身），确认后依次执行，与手动操作一样同步已打开的标签和路径；只移动和改名，不删除文件、不改内容，因此每次整理都能完整撤销。preview:true 只检查方案并返回去向，不移动任何文件。结果中的 organizeId 用于撤销：undo 传 organizeId 或 \"last\"，把那次整理移回原位并删除新建的空文件夹。",
    notes: {
      assistant: "内置助手会在一张卡片上请用户确认整个方案，不需要先 preview；撤销不需要确认。",
      mcp: `执行前先用 preview:true 取得方案，在对话中给用户看，用户同意后再用相同参数执行；整理和撤销后 ChalkLee 目录顶部会提示用户可以撤销。整理工作区文件请用本工具，不要用命令直接移动或改名：直接移动会让 ChalkLee 中已打开的文档不可用，也无法撤销。${ORGANIZE_GUIDE}`
    },
    parameters: Type.Object({
      moves: Type.Optional(Type.Array(Type.Object({
        path: PathParam, to: Type.String({ minLength: 1, description: "目标文件夹（工作区相对路径，\".\" 为根目录）" }),
        name: Type.Optional(Type.String({ minLength: 1, maxLength: 180, description: "新名称，扩展名自动保留；省略保持原名" }))
      }, strict), { maxItems: 500 })),
      folders: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 200, description: "另外要新建的空文件夹" })),
      removeEmpty: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 200, description: "整理后为空就删除的文件夹；仍有内容的会保留" })),
      preview: Type.Optional(Type.Boolean({ description: "只检查方案并返回去向，不做任何改动" })),
      undo: Type.Optional(Type.String({ minLength: 1, description: "撤销一次整理：organizeId 或 \"last\"；不与其他参数同用" }))
    }, strict),
    confirm: async ({ undo, preview, ...request }, host) => undo || preview ? null : organizeConfirmation(host, await planOrganize(host, request)),
    execute: async ({ undo, preview, ...request }, host) => {
      if (undo) {
        if (request.moves?.length || request.folders?.length || request.removeEmpty?.length || preview) throw new Error("undo 不与 moves、folders、removeEmpty、preview 同用。");
        const result = await undoOrganize(host, undo);
        return output(result, { summary: `已撤销整理，移回 ${result.restored} 项` });
      }
      const plan = await planOrganize(host, request);
      if (preview) return output(organizePreview(host, plan), { summary: "已检查整理方案" });
      const { lines, ...result } = await runOrganize(host, plan);
      return output(result, { summary: `已整理 ${result.moved} 项`, organize: { id: result.organizeId, moved: result.moved, folders: result.createdFolders.length, lines } });
    }
  }),
  defineTool({
    name: "question_search", label: "搜索题库", surfaces: WITH_PLUGINS, kind: "read",
    description: `archive 可筛选 saved（已归档）或 unsaved（未归档），返回的 archivedIn 列出当前版本的归档位置。搜索当前工作区全部已保存 ChalkLee 中的题目（关键词与公式片段），knowledge:true 时改为搜知识（讲义中可以拿到别处用的考点讲解、方法、定义等，只按 query、tags、folders、grade 筛选；知识的年级是老师给它设的，没设时取文档的），返回知识位置（path、knowledgeId）、名称、所在章节、标签、年级和开头文字，用 question_insert 的 knowledge 插入；可按文件夹、年份、年级（1–12）、地区、题型、难度、答案解析状态、未打标签、标签筛选；folders 传工作区相对文件夹路径（含子文件夹），多个时命中任一文件夹即算；tags 传多个时题目须同时带有这些标签；单独打在小题上的标签也算题组的，结果中列在 subQuestionTags。年份和年级取自题目上的“初三”“2024”这类标签，其次是文档属性中的设置，再次从试卷标题、文件名、文件夹识别。题型是老师看到的名称（如“单选题”“多选题”“实验探究题”“单词拼写”；传“选择题”时单选题、多选题都算），取自题目上设置的题型，其次是所在大题的标题，再次按题目结构；返回的 facets.types 列出工作区已有的题型，facets.folders 列出包含题目的文件夹及题数。type 传 unset 只看没标题型的题（题上没设、大题标题也没写，只按结构推断，或选择题没分清单选还是多选），difficulty 传 unset 只看没标难度的题。答案解析状态（solution）可选：${QUESTION_SOLUTION_FILTERS.map(item => `${item.value}=${item.label}`).join("、")}。老师移出题库的题不在结果中（文档里仍保留），removed:true 只看这些题。返回题目位置（path、questionId）、题干摘要与属性，以及各筛选维度的题数。`,
    parameters: Type.Object({
      query: Type.Optional(Type.String()), year: Type.Optional(Type.Integer()), grade: Type.Optional(Type.Integer({ minimum: 1, maximum: 12 })),
      region: Type.Optional(Type.String({ maxLength: 32, description: "省份或省份/城市，如浙江（含各市）、浙江/杭州、上海" })),
      type: Type.Optional(Type.String()), difficulty: Type.Optional(AGENT_DIFFICULTY_FILTER),
      solution: Type.Optional(Type.Union([Type.Literal("complete"), Type.Literal("missing-answer"), Type.Literal("missing-analysis"), Type.Literal("ai")])),
      archive: Type.Optional(Type.Union([Type.Literal("saved"), Type.Literal("unsaved")])),
      untagged: Type.Optional(Type.Boolean({ description: "只看未打标签的题目" })),
      removed: Type.Optional(Type.Boolean({ description: "只看老师移出题库的题" })),
      tags: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 10 })),
      folders: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 20, description: "只看这些文件夹（含子文件夹）中的题，填工作区相对路径，如[\"初三/数学\"]" })),
      knowledge: Type.Optional(Type.Boolean({ description: "搜知识而不是题目" })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50, default: 20 }))
    }, strict),
    execute: async ({ limit, knowledge, ...filters }, host) => {
      if (!host.app) throw new Error("搜索题库需要打开 ChalkLee 窗口。");
      if (filters.region !== undefined && !isQuestionRegion(filters.region)) throw new Error("地区无效，请填写省份或省份/城市，如浙江/杭州。");
      if (knowledge) return searchKnowledgeOutput(host, filters, limit ?? 20);
      const response = await host.app.searchQuestions({ query: filters.query ?? "", ...filters, type: agentQuestionTypeFilter(filters.type), limit: limit ?? 20 });
      const clip = (text: string, size: number) => text.length > size ? `${text.slice(0, size)}…` : text;
      return output({
        total: response.total, index: response.status.state === "ready" ? undefined : `题库索引中（${response.status.indexedDocuments}/${response.status.totalDocuments}）`,
        questions: response.items.map(item => {
          const state = questionSolutionStateOf(item);
          const archivedIn = [item, ...item.duplicates].filter(copy => isQuestionCollectionPath(copy.relativePath)
            && (copy === item || item.archiveKey && copy.archiveKey === item.archiveKey))
            .map(copy => ({ path: copy.relativePath, number: copy.number, questionId: copy.questionId }));
          return {
            archived: !!archivedIn.length, archivedIn,
            ...(isQuestionCollectionPath(item.relativePath) && item.copiedFrom ? { archivedFrom: item.copiedFrom } : {}),
            path: item.relativePath, questionId: item.questionId, document: item.documentTitle, number: item.number, type: item.type,
            stem: clip(item.stem, 200), options: item.options.length ? item.options.map(option => `${option.label}. ${clip(option.text, 40)}`).join(" ") : undefined,
            subQuestions: item.subQuestionCount || undefined, answer: item.answer ? clip(item.answer, 60) : undefined, images: item.imageCount || undefined,
            ...(state.missingAnswer ? { missingAnswer: true } : {}), ...(state.missingAnalysis ? { missingAnalysis: true } : {}), ...(state.ai ? { aiSolution: true } : {}),
            score: item.score ?? undefined, difficulty: item.difficulty ? QUESTION_DIFFICULTY_LABELS[item.difficulty] : undefined, tags: item.tags.length ? item.tags : undefined,
            ...(item.subQuestions.some(sub => sub.tags) ? { subQuestionTags: item.subQuestions.flatMap(sub => sub.tags ? [{ number: sub.number, tags: sub.tags }] : []) } : {}),
            note: item.note ? clip(item.note, 60) : undefined, citation: item.citation, region: item.region,
            years: item.years.length ? item.years : undefined, grades: item.grades.length ? item.grades : undefined, copies: item.duplicates.length || undefined
          };
        }),
        facets: {
          types: response.facets.types.filter(entry => entry.value !== QUESTION_FILTER_CHOICE).map(entry => `${entry.value === QUESTION_FILTER_UNSET ? "unset（未标题型）" : entry.value} ${entry.count}`),
          ...(response.facets.rated ? { difficulties: response.facets.difficulties.map(entry => `${entry.value === QUESTION_FILTER_UNSET ? "unset（未标难度）" : QUESTION_DIFFICULTY_LABELS[entry.value]} ${entry.count}`) } : {}),
          regions: response.facets.regions?.filter(entry => !entry.value.includes("/") || entry.value.startsWith(filters.region + "/"))
            .map(entry => entry.value + " " + entry.count),
          years: response.facets.years.slice(0, 12).map(entry => `${entry.value} ${entry.count}`),
          ...(response.facets?.showSolutions && response.facets?.solutions ? { solutions: response.facets.solutions.map(entry => `${QUESTION_SOLUTION_FILTERS.find(item => item.value === entry.value)!.label} ${entry.count}`) } : {}),
          ...(response.facets?.folders?.length ? { folders: response.facets.folders.slice(0, 30).map(entry => `${entry.value} ${entry.count}`) } : {}),
          tags: response.facets.tags.slice(0, 20).map(entry => `${entry.value} ${entry.count}`)
        }
      }, { summary: `找到 ${response.total} 道题`, questionSearch: { ...filters, type: agentQuestionTypeFilter(filters.type) ?? undefined, total: response.total } });
    }
  }),
  defineTool({
    name: "question_basket", label: "选题篮", surfaces: WITH_PLUGINS, kind: "write",
    description: "管理选题篮（组卷、组讲义用的暂存题目和知识，随工作区保存，与界面右侧的选题篮相同）：list 查看，add/remove 按位置加入或移出题目（questions，来自 question_search 或 document_questions）和知识（knowledge，来自 question_search 的 knowledge:true），order 调整顺序（knowledge 和 questions 中的项按给出的顺序排到最前，知识在前，其余保持原顺序），clear 清空。组成新文档用 document_create 新建后再用 question_insert 插入篮中的题和知识。",
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("remove"), Type.Literal("order"), Type.Literal("clear")]),
      questions: Type.Optional(Type.Array(QuestionRef, { maxItems: 100 })),
      knowledge: Type.Optional(Type.Array(KnowledgeRef, { maxItems: 50 }))
    }, strict),
    execute: async ({ action, questions, knowledge }, host) => output(await requireApp(host).ui({
      action: "basket", operation: action, questions: await resolveQuestions(host, questions ?? []),
      ...(knowledge?.length ? { knowledge: await Promise.all(knowledge.map(async piece => ({ path: await absolute(host, piece.path), knowledgeId: piece.knowledgeId }))) } : {})
    }))
  }),
  defineTool({
    name: "question_tags", label: "整理标签", surfaces: BOTH, kind: "destructive",
    description: "整理题库的标签树（与题库左侧标签树相同：分组像文件夹，可多层嵌套，一个标签只在一个位置；题目上只存标签名）。老师希望标签显示公式时，用 $...$ 包住标签名中的 LaTeX 公式，如“幂 $a^0$ 的应用”。选择已有标签时保留原名。给题目或知识打标签时 list 加 course（如“初中数学”），只返回老师选定的标签范围。整理标签树时 list 不传 course，查看全部分组（path 如 \"知识点/函数\"，后附每个标签的题数）和未归组的标签。edit 一次提交完整方案，按顺序执行：rename 给标签改名或合并，tags 中的标签在所有文档的题目上改为 to，to 已存在即合并，改名后的标签沿用原来在树中的位置；groups 新建分组（parent 省略为最外层，已有同名分组则沿用）；renameGroups 给分组改名；place 把标签（tags）或分组（groups）归入 into 分组，into 为 null 移到最外层，标签不存在时新建；removeGroups 删除分组，其中题目用到的标签移到最外层，没用到的随分组删除，不改动题目。分组可用 list 返回的 id、路径或唯一的名称指定。改名、合并会跨多份文档写入，先请用户在卡片上确认；写入前保存未保存的修改并保留版本，已打开的文档可撤销。只改分组不需要确认。结果中的 tagEditId 用于撤销：undo 传 tagEditId 或 \"last\"，把那次整理改过的题目标签和标签分组恢复原样（之后又改过的保持不动）。只给个别题目加减标签用 question_update。",
    notes: { mcp: "改名或合并前先用 edit 加 preview:true 取得方案，在对话中给用户看，用户同意后再用相同参数执行。" },
    parameters: Type.Object({
      course: TagCourse,
      action: Type.Optional(Type.Union([Type.Literal("list"), Type.Literal("edit"), Type.Literal("undo")], { default: "list" })),
      rename: Type.Optional(Type.Array(Type.Object({
        tags: Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { minItems: 1, maxItems: 50, description: "要改名或并入的标签" }),
        to: Type.String({ minLength: 1, maxLength: 200, description: "新名称，或要并入的已有标签" })
      }, strict), { maxItems: 50 })),
      groups: Type.Optional(Type.Array(Type.Object({ name: Type.String({ minLength: 1, maxLength: 50 }), parent: Type.Optional(Type.String({ minLength: 1, description: "上级分组" })) }, strict), { maxItems: 50 })),
      renameGroups: Type.Optional(Type.Array(Type.Object({ group: Type.String({ minLength: 1 }), name: Type.String({ minLength: 1, maxLength: 50 }) }, strict), { maxItems: 50 })),
      place: Type.Optional(Type.Array(Type.Object({
        tags: Type.Optional(Type.Array(Type.String({ minLength: 1, maxLength: 200 }), { maxItems: 200 })),
        groups: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 50 })),
        into: Type.Union([Type.String({ minLength: 1 }), Type.Null()], { description: "目标分组；null 为最外层" })
      }, strict), { maxItems: 100 })),
      removeGroups: Type.Optional(Type.Array(Type.String({ minLength: 1 }), { maxItems: 50 })),
      preview: Type.Optional(Type.Boolean({ description: "edit 时只检查方案并返回要改的内容，不做任何改动" })),
      undo: Type.Optional(Type.String({ minLength: 1, description: "action 为 undo 时：tagEditId 或 \"last\"" }))
    }, strict),
    confirm: async ({ action, undo: _undo, preview, ...request }, host) => action === "edit" && !preview ? tagEditConfirmation(await planTagEdit(host, request)) : null,
    execute: async ({ action, undo, preview, course, ...request }, host) => {
      if (action === "undo") {
        const result = await undoTagEdit(host, undo ?? "last");
        return output(result, { summary: `已撤销标签整理，恢复 ${result.restored} 道题` });
      }
      if (action !== "edit") {
        if (course) return output(await tagChoices(host, course));
        const listing = await tagTreeListing(host);
        return output(listing, { summary: `${listing.groups.length} 个分组` });
      }
      const plan = await planTagEdit(host, request);
      if (!plan.lines.length) return output({ done: [], note: "方案没有需要改动的内容" }, { summary: "标签无需改动" });
      if (preview) {
        const card = tagEditConfirmation(plan);
        return output({ preview: true, lines: plan.lines, ...(card ? { title: card.title, detail: card.detail } : {}) }, { summary: "已检查标签整理方案" });
      }
      const result = await runTagEdit(host, plan);
      return output(result, { summary: result.questions !== undefined ? `已整理标签，修改 ${result.questions} 道题` : `已整理标签分组 ${plan.lines.length} 项` });
    }
  }),
  defineTool({
    name: "question_insert", label: "插入题库题目", surfaces: BOTH, kind: "write",
    description: "老师说归档或长期保留已有题目时传 archive:true 和 questions，整卷或整个文件夹归档则只传 archive:true 与来源 path。原文档不变，已归档的版本不再重复保存。普通插题时，把题库中已保存的题目（含图片、公式、表格）复制插入到目标 ChalkLee：生成新 id、自动题号、套用目标卷样式，并记录来源。会在界面打开目标文档，插入后可撤销。组卷时先用 document_create 或 content_insert 建好“一、单选题”等大题标题，再把各类题插到对应标题或题目之后；after 省略时插到文末。老师要用题库中的题换掉文档里的旧题（如更新讲义里的旧题）时用 replace，一步完成、一次撤销，不要先插入再删除。组讲义时用 knowledge 插入题库中的一条知识（来自 question_search 的 knowledge:true），标题级别随插入处调整，在目标文档里仍是一条知识；同时给 questions 时这些题接在知识后面，作为它的配题。",
    parameters: Type.Object({
      archive: Type.Optional(Type.Boolean({ description: "归档现有题目，不插入试卷" })),
      path: Type.Optional(Type.String({ minLength: 1, description: "插题目标，或整卷归档时的来源" })), questions: Type.Optional(Type.Array(QuestionRef, { maxItems: 60 })),
      knowledge: Type.Optional(Type.Object({ path: PathParam, knowledgeId: Type.String({ minLength: 1 }) }, strict)),
      after: Type.Optional(Type.String({ minLength: 1, description: "插在这个标题、段落或题目之后（id 来自 document_outline，题组内的小题除外）" })),
      replace: Type.Optional(Type.String({ minLength: 1, description: "换掉这道题，新题放在原处（id 来自 document_outline 或界面中选中的题，给小题时换掉整个题组）。仅剩这一份时，窗口会请老师选择是否保留原题，取消后不要重试。沿用原题的题号写法（如“例1”），只放一道题时也沿用分值和题目样式，标签、难度、出处和备注随新题。与 after 二选一" }))
    }, strict),
    execute: async ({ archive, path: candidate, questions = [], knowledge, after: afterQuestionId, replace: replaceQuestionId }, host) => {
      if (archive) {
        if (knowledge || afterQuestionId || replaceQuestionId || Boolean(candidate) === Boolean(questions.length)) {
          throw new Error("归档请只传来源 path 或 questions，两者选一。");
        }
        const targets = questions.length ? await resolveQuestions(host, questions) : undefined;
        const paths = targets ? [...new Set(targets.map(item => item.path))] : [await absolute(host, candidate!)];
        return output(await requireApp(host).ui({ action: "archive-questions", paths, targets }));
      }
      if (!candidate) throw new Error("请指定插题的目标文档。");
      const target = await absolute(host, candidate);
      if (!target.toLowerCase().endsWith(".chalklee")) throw new Error("只能插入到 ChalkLee 文档。");
      if (afterQuestionId && replaceQuestionId) throw new Error("after 和 replace 只能给一个。");
      if (!questions.length && !knowledge) throw new Error("questions 和 knowledge 至少给一个。");
      if (knowledge && replaceQuestionId) throw new Error("knowledge 不与 replace 同用。");
      // Through the window, as from the basket, so an open paper takes the questions with its unsaved work and undo.
      if (!host.app) throw new Error("插入题库题目需要打开 ChalkLee 窗口。");
      const value = await host.app.ui<BankInsertResult>({ action: "insert-bank-questions", path: target, questions: await resolveQuestions(host, questions),
        ...(knowledge ? { knowledge: { path: await absolute(host, knowledge.path), knowledgeId: knowledge.knowledgeId } } : {}), afterQuestionId, replaceQuestionId });
      return output({ path: relative(host.root, target), ...value }, { documents: [documentRef(target, value.knowledge?.blockId ?? value.questionIds?.[0])] });
    }
  }),
  defineTool({
    name: "document_versions", label: "版本历史", surfaces: BOTH, kind: "destructive",
    description: "ChalkLee 和网页的版本历史（自动保存，与文档属性中的“版本历史”相同；网页在 AI 修改前和恢复前保存）：list 列出版本（最新在前，含时间、来由和题数）；copy 把某个版本另存为原文档旁的副本，原文档不变；restore 把文档恢复到某个版本，恢复前当前内容会先保存为一个版本，可再恢复回来，会先请用户确认。老师说“改坏了”“回到上午那版”时先 list 再按时间选版本。",
    notes: { mcp: "restore 前先在对话中说明要恢复到哪个时间的版本，用户同意后再调用。" },
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("copy"), Type.Literal("restore")]), path: PathParam,
      versionId: Type.Optional(Type.String({ minLength: 1, description: "list 返回的版本 id，copy 和 restore 必填" }))
    }, strict),
    confirm: async ({ action, path: candidate, versionId }, host) => {
      if (action !== "restore") return null;
      const file = await absolute(host, candidate);
      const version = (await requireApp(host).ui<DocumentVersions>({ action: "version", operation: "list", path: file })).versions.find(item => item.id === versionId);
      if (!version) throw new Error("找不到这个版本，请先用 list 查看。");
      return { title: `将《${path.basename(file).replace(/\.(chalklee|html?)$/i, "")}》恢复到 ${versionTime(version.createdAt)} 的版本`, detail: "当前内容会先保存为一个版本，之后可以再恢复回来。", action: "恢复", tone: "primary" };
    },
    execute: async ({ action, path: candidate, versionId }, host) => {
      const file = await absolute(host, candidate);
      if (!/\.(chalklee|html?)$/i.test(file)) throw new Error("只有 ChalkLee 和网页有版本历史。");
      const app = requireApp(host);
      if (action === "list") {
        const history = await app.ui<DocumentVersions>({ action: "version", operation: "list", path: file });
        return output({
          versions: history.versions.slice(0, 40).map(version => ({ id: version.id, time: versionTime(version.createdAt), label: version.label, questions: version.questionCount,
            ...(version.file !== relative(host.root, file) ? { file: version.file } : {}) })),
          total: history.versions.length, ...(history.initial ? { firstConversion: versionTime(history.initial.createdAt) } : {})
        }, { summary: `${history.versions.length} 个版本` });
      }
      if (!versionId) throw new Error("请提供 versionId。");
      if (action === "copy") {
        const copy = await app.ui<{ path: string }>({ action: "version", operation: "copy", path: file, versionId });
        return output({ copy: relative(host.root, copy.path) }, { documents: [documentRef(copy.path)] });
      }
      await app.ui({ action: "version", operation: "restore", path: file, versionId });
      return output({ restored: relative(host.root, file), versionId }, { documents: [documentRef(file)], summary: "已恢复版本" });
    }
  }),
  defineTool({
    name: "conversion_start", label: "转换为 ChalkLee", surfaces: ASSISTANT, kind: "write",
    description: `用 ChalkLee 内置转换在后台把 PDF/DOC/DOCX/LaTeX/Markdown 原稿转换为可编辑的 ChalkLee（保留原稿）。path 是一份原稿或一个文件夹（含子文件夹中的全部原稿），paths 一次传多份；一次最多 ${MAX_CONVERSIONS} 份。已有转换结果或正在转换的原稿自动跳过并在结果中列出，用户明确要求重新转换时才传 reconvert:true（更新已有的 ChalkLee，用户改过的内容保留，更新前的内容存入版本历史）。多份会先请用户在卡片上确认。长 PDF 可以分批转换到同一份 ChalkLee：pages 传 PDF 页码（如 "3-10"，按 PDF 的页数算，不是书上印的页码），只转这几页；"next" 接着转下一批；"rest" 转完剩余的页（一次最多 200 页，更多的在后台接着转）。老师按章节说（如“转第一讲”）时，先用 document_preview 看目录和章节首页，换算并核对 PDF 页码，告诉老师是哪几页再开始。单份 PDF 超过 20 页、老师又没说转多少时，先问是转一部分看看效果还是全部转换；超过 200 页时不传 pages 转不了，用 "rest" 或 pages。结果中的 partlyConverted 是已转换一部分的 PDF，没有重新转换；老师要继续时再用 pages。耗时较长，启动后告诉用户可在右上角转换任务查看，不要等待完成；之后停止、继续或校对用 conversion_tasks。`,
    parameters: Type.Object({
      path: Type.Optional(PathParam),
      paths: Type.Optional(Type.Array(PathParam, { minItems: 1, maxItems: 200 })),
      reconvert: Type.Optional(Type.Boolean({ description: "重新转换已有结果的原稿" })),
      pages: Type.Optional(Type.String({ description: "只用于一份 PDF：“3-10”这样的 PDF 页码、next 或 rest" }))
    }, strict),
    confirm: async (args, host) => conversionConfirmation(host, await planConversions(host, args)),
    execute: async (args, host) => {
      const plan = await planConversions(host, args);
      const result = await startConversions(host, plan);
      const skipped = (result.alreadyConverted?.length ?? 0) + (result.alreadyConverting?.length ?? 0) + (result.partlyConverted?.length ?? 0);
      const summary = result.started.length ? `已开始转换 ${result.started.length} 份${skipped ? `，跳过 ${skipped} 份` : ""}` : "没有需要转换的原稿";
      return output(result, { summary, ...(result.started.length === 1 ? { documents: [documentRef(plan.start[0].path)] } : {}) });
    }
  }),
  defineTool({
    name: "conversion_tasks", label: "转换任务", surfaces: BOTH, kind: "destructive",
    description: "查看和操作 PDF/DOC/DOCX/LaTeX/Markdown 转换任务，与右上角转换任务中的按钮相同。新转换直接交付，不主动询问或安排独立校对。list 查看状态与结果文档：draft 表示转换未完成（对老师只说“转换未完成”，不说草稿），error 说明还差什么，可以 resume；completed 且 error 写着“请检查”或“保留为原图”时文档已可用，老师要继续整理时用 paths 点名这份再 resume；旧版 drafted 表示整卷初稿已完成，等待选择 ChalkLee AI 校对或不校对；phase 为 proofread 时是在校对初稿。stop 停止转换或校对（已整理的部分保留，之后可以继续）；resume 让停止、中断或未完成的任务从停下处接着转换或校对；proofread 用 ChalkLee AI 逐页对照原稿校对初稿，直接修正同一份 ChalkLee（老师改过的题保留并标为待核对，修改前的内容存为版本）；skip-proofread 不校对，保留初稿作为结果。paths 传原稿、转换结果或文件夹，省略时作用于工作区中所有适用的任务（不包括外部 AI 应用的会话）。not-needed 把原稿标为不需要转换（课本等只用来阅读的资料：不计入待转换份数，转换文件夹时跳过，单独点名时仍可转换），needed 取消这个标记；两者都要传 paths，文件夹作用于其中全部原稿，已有转换结果或正在转换的不标。delete 删除停止、中断、失败或未完成的转换（正在转换的先 stop）：这次转换新建的未完成文档移到废纸篓，原稿回到没转换过的样子，之后再转换会重新开始，已识别的页面不用重新识别；之前转好的结果和分批已转的部分保留；要传 paths。",
    notes: {
      assistant: "继续或校对多份、删除转换会先请用户在卡片上确认。",
      mcp: "list 同时返回外部 AI 转换的 sessionId（窗口未开时返回外部转换会话）。resume、proofread 会用 ChalkLee 设置中的模型额度，这里不能用：请老师在 ChalkLee 右上角转换任务中操作，或用 conversion_open 自己转换。delete 前先在对话中说明要删哪些，老师同意后再调用。"
    },
    parameters: Type.Object({
      action: Type.Optional(Type.Union([Type.Literal("list"), Type.Literal("stop"), Type.Literal("resume"), Type.Literal("proofread"), Type.Literal("skip-proofread"), Type.Literal("delete"), Type.Literal("not-needed"), Type.Literal("needed")], { default: "list" })),
      paths: Type.Optional(Type.Array(PathParam, { minItems: 1, maxItems: 200 }))
    }, strict),
    confirm: async ({ action, paths }, host) => !action || action === "list" || action === "not-needed" || action === "needed" ? null
      : conversionActionConfirmation(host, await planConversionAction(host, { action, paths })),
    execute: async ({ action, paths }, host) => {
      if (!action || action === "list") {
        if (!host.app && host.external) {
          const sessions = await host.external.service.listSessions();
          return output(sessions.map(session => ({
            source: relative(host.root, session.source), sessionId: session.sessionId,
            status: session.stopped ? "stopped" : session.result ? "completed" : "interrupted",
            result: session.result ? relative(host.root, session.result) : undefined
          })));
        }
        return output(requireApp(host).conversions().filter(task => task.workspaceRoot === host.root && !task.dismissed).map(task => ({
          source: relative(host.root, task.source.path), status: task.status, result: task.result?.file ? relative(host.root, task.result.file.path) : undefined,
          error: conversionDetail(task), pendingReview: task.pendingReviewCount || undefined, agent: task.agent,
          ...(task.sessionId ? { sessionId: task.sessionId } : {}), phase: task.phase
        })));
      }
      if (action === "not-needed" || action === "needed") {
        const result = await markOriginals(host, paths, action === "needed");
        return output(result, { summary: result.marked.length ? `已标记 ${result.marked.length} 份${action === "needed" ? "需要" : "不需要"}转换` : "没有需要标记的原稿" });
      }
      // External agents bring their own model; the app's quota is the teacher's to spend from the task list.
      if (host.surface === "mcp" && (action === "resume" || action === "proofread")) throw new Error("继续转换和校对会用 ChalkLee 设置中的模型额度，请老师在 ChalkLee 右上角转换任务中操作，或用 conversion_open 自己转换。");
      const plan = await planConversionAction(host, { action, paths });
      const result = await runConversionAction(host, plan);
      const verb = ({ stop: "已停止", resume: "已继续", proofread: "已开始校对", "skip-proofread": "已保留初稿", delete: "已删除" })[action];
      const results = plan.tasks.flatMap(task => action !== "stop" && action !== "delete" && task.result ? [documentRef(task.result.file.path)] : []);
      return output(result, { summary: result.done.length ? `${verb} ${result.done.length} 份` : "没有适用的转换任务", ...(results.length === 1 ? { documents: results } : {}) });
    }
  }),
  defineTool({
    name: "memory", label: "记忆", surfaces: ASSISTANT, kind: "write",
    description: `长期记住用户的偏好与习惯，对以后的所有对话和工作区生效（已记住的内容每次都会提供给你）。只在用户明确要求“记住/以后都…”，或说出稳定的个人偏好（任教学科与年级、常用题型格式、排版习惯等）时 add；不记录一次性的任务内容、文档内容或敏感信息。每条一句话、不超过 ${MAX_MEMORY_LENGTH} 字。用户要求忘掉时先 list 再按编号 remove。`,
    parameters: Type.Object({
      action: Type.Union([Type.Literal("list"), Type.Literal("add"), Type.Literal("remove")]),
      text: Type.Optional(Type.String({ description: "add 时要记住的一句话" })),
      index: Type.Optional(Type.Integer({ minimum: 1, description: "remove 时的编号（从 1 开始）" }))
    }, strict),
    execute: async ({ action, text, index }, host) => {
      const memory = requireApp(host).memory;
      if (!memory) throw new Error("记忆只供 ChalkLee AI 使用。");
      const items = action === "add" ? await memory.add(text ?? "") : action === "remove" ? await memory.remove(index ?? 0) : await memory.list();
      return output(items.length ? items.map((item, position) => `${position + 1}. ${item}`).join("\n") : "（没有记忆）", { summary: action === "add" ? "已记住" : action === "remove" ? "已删除" : `${items.length} 条记忆` });
    }
  })
];
