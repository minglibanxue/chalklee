import type { AssistantUiContext } from "../../../shared/agent/assistant";
import { assistantContextLines } from "../../../shared/agent/contextLines";
import { skillAt } from "../../../shared/skills";
import type { AssistantTurn } from "./assistantTurns";

const STEPS_LISTED = 8;

/** Name the exact files even if the external app connected before these skills were created. */
function skillInstructions(paths: string[], labels?: (string | undefined)[]) {
  const names = paths.map((path, index) => `《${labels?.[index] ?? skillAt(path)?.name ?? path}》（${path}）`).join("、");
  return `这次请使用技能${names}。先用 workspace_list 确认当前工作区中的技能，再用 document_preview 读完最新全文和其中链接的样板。返回 nextSourceOffset 时用 sourceOffset 继续读。找不到或读不全时请告诉我，先不要执行。`;
}

/**
 * What the teacher pastes into an AI app outside ChalkLee when ChalkLee AI stopped partway through a request because its
 * model could not go on (`reason`, such as the balance running out): the request in their own words, where they were in
 * ChalkLee, and what ChalkLee AI already did, so it is not done twice. The app reads through ChalkLee MCP what the teacher
 * is looking at now.
 */
export function assistantHandOffText(turn: AssistantTurn, reason = "模型余额或额度不足"): string | undefined {
  const user = turn.user;
  if (!user?.text.trim()) return undefined;
  const context = user.context;
  const place = context?.library !== undefined ? `题库${context.library ? `“${context.library}”` : ""}` : context?.document ? `《${context.document}》` : "";
  const picked = context?.picked ? `选了 ${context.picked} ${context.pickedKind === "knowledge" ? "条知识" : context.pickedKind === "mixed" ? "项" : "道题"}` : "";
  const where = [place ? `当时我在 ChalkLee 中看${place}${context?.question ? `的${context.question}` : ""}` : "", picked].filter(Boolean).join("，");
  const done = turn.blocks.flatMap(block => block.kind === "steps" || block.kind === "similarQuestions" ? block.steps : block.kind === "organize" ? [block.step] : [])
    .filter(step => step.status === "done").map(step => step.label);
  return [
    `请通过已连接的 ChalkLee MCP，接着完成我在 ChalkLee 里交给 ChalkLee AI 的事，它因${reason}没做完：「${user.text.trim()}」。`,
    where ? `${where}。` : "",
    context?.skills?.length ? skillInstructions(context.skills, context.skillNames) : "",
    context?.folders?.length ? `当时附带的文件夹（相对于工作区）是${context.folders.map(folder => `“${folder}”`).join("、")}。` : "",
    context?.images ? `我当时附了 ${context.images} 张图片，需要的话我再发给你。` : "",
    done.length ? `ChalkLee AI 已经做了：${done.slice(0, STEPS_LISTED).join("；")}${done.length > STEPS_LISTED ? " 等" : ""}，不要重复做。` : "",
    "先用 workspace_list 看我现在在 ChalkLee 中看什么（inView），再接着做。"
  ].join("");
}

/**
 * What the teacher pastes into an AI app outside ChalkLee for a request ChalkLee AI has no model to take: their words, and
 * what went along with them, written as ChalkLee AI would have received it (the same lines), so the app finds the same
 * document, question or picture by its path and id. Pictures cannot go along on the clipboard.
 */
export function externalRequestText(text: string, context: AssistantUiContext, relative: (file: string) => string, images = 0): string {
  // Other open papers and framed places are for ChalkLee AI's own conversation; the frames hand themselves over.
  const skills = context.attachedFiles?.filter(file => file.skill) ?? [];
  const seen = assistantContextLines({ ...context, attachedFiles: context.attachedFiles?.filter(file => !file.skill), openDocuments: [], sourceFrames: null }, relative)
    .filter(line => context.activeDocument || context.place === "library" || line !== "当前没有打开文档");
  return [
    `请通过已连接的 ChalkLee MCP，在 ChalkLee 当前工作区中帮我做这件事：「${text.trim()}」`,
    ...skills.length ? [skillInstructions(skills.map(file => relative(file.path)), skills.map(file => file.skill))] : [],
    ...seen.length ? ["我在 ChalkLee 中看的是（路径相对于工作区）：", ...seen] : [],
    ...images ? [`我还附了 ${images} 张图片，复制不过来，需要的话我再发给你。`] : []
  ].join("\n");
}
