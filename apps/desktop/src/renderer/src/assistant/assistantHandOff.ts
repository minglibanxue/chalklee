import type { AssistantTurn } from "./assistantTurns";

const STEPS_LISTED = 8;

/**
 * What the teacher pastes into an AI app outside ChalkLee when ChalkLee AI's balance ran out partway through a request:
 * the request in their own words, where they were in ChalkLee, and what ChalkLee AI already did, so it is not done twice.
 * The app reads through ChalkLee MCP what the teacher is looking at now.
 */
export function assistantHandOffText(turn: AssistantTurn): string | undefined {
  const user = turn.user;
  if (!user?.text.trim()) return undefined;
  const context = user.context;
  const place = context?.library !== undefined ? `题库${context.library ? `“${context.library}”` : ""}` : context?.document ? `《${context.document}》` : "";
  const picked = context?.picked ? `选了 ${context.picked} ${context.pickedKind === "knowledge" ? "条知识" : context.pickedKind === "mixed" ? "项" : "道题"}` : "";
  const where = [place ? `当时我在 ChalkLee 中看${place}${context?.question ? `的${context.question}` : ""}` : "", picked].filter(Boolean).join("，");
  const done = turn.blocks.flatMap(block => block.kind === "steps" || block.kind === "similarQuestions" ? block.steps : block.kind === "organize" ? [block.step] : [])
    .filter(step => step.status === "done").map(step => step.label);
  return [
    `请通过已连接的 ChalkLee MCP，接着完成我在 ChalkLee 里交给 ChalkLee AI 的事，它因模型余额或额度不足没做完：「${user.text.trim()}」。`,
    where ? `${where}。` : "",
    context?.images ? `我当时附了 ${context.images} 张图片，需要的话我再发给你。` : "",
    done.length ? `ChalkLee AI 已经做了：${done.slice(0, STEPS_LISTED).join("；")}${done.length > STEPS_LISTED ? " 等" : ""}，不要重复做。` : "",
    "先用 workspace_list 看我现在在 ChalkLee 中看什么（inView），再接着做。"
  ].join("");
}
