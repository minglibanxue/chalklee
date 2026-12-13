import { Type } from "typebox";
import { agentQuestionInventory } from "../../../shared/agent/editing";
import { isQuestionContextTag, questionCourseFrom, questionPaperCourse } from "../../../shared/questionBank/search";
import { isTaggingCourse } from "../../../shared/questionBank/taggingScope";
import { pickedTags, placeKnowledgeTags, taggingVocabulary, teacherTree } from "../../conversion/tagging";
import { relative, type ToolHost } from "./toolKit";

export const TagCourse = Type.Optional(Type.String({ maxLength: 20, description: "打标签用的学段学科，如初中数学。按题目内容判断，不确定时省略。" }));
export const TagOptions = {
  course: TagCourse,
  teacherTags: Type.Optional(Type.Boolean({ description: "仅在老师明确指定标签名或要求删除标签时传 true。自动打标签、补标签和截图存题时省略。" }))
};

/** Listing for choosing labels, distinct from listing every group for a tree edit. */
export async function tagChoices(host: ToolHost, course: string) {
  if (!isTaggingCourse(course)) throw new Error("请写出学段和学科，如初中数学。");
  const selected = await taggingVocabulary(host.root, course);
  return { course, tagTree: teacherTree(selected.shown), otherTags: selected.outside, knowledgePoints: selected.points };
}

/** Validate AI suggestions against the same leaves as conversions. Only explicit teacher edits replace tags. */
export async function automaticTags(host: ToolHost, course?: string, path?: string) {
  const current = path ? await host.documents.readCurrent(path) : undefined;
  const known = current && questionPaperCourse(current.document, relative(host.root, current.path))?.id;
  const scope = await taggingVocabulary(host.root, known ?? (course && isTaggingCourse(course) ? course : null));
  const existing = new Map(current ? agentQuestionInventory(current.document).map(item => [item.id, item.node.attrs.tags ?? []]) : []);
  const used = new Set<string>();
  return {
    revision: current?.revision,
    select(input: unknown[], questionId?: string, knowledge = false) {
      const selected = pickedTags(input, scope.clean, scope.choose).slice(0, knowledge ? 3 : 5);
      selected.forEach(tag => used.add(tag));
      const context = knowledge ? [] : input.filter((tag): tag is string => typeof tag === "string" && isQuestionContextTag(tag));
      return [...new Set([...(questionId ? existing.get(questionId) ?? [] : []), ...selected, ...context])];
    },
    async placed() {
      await placeKnowledgeTags(host.root, scope, [...used]).catch(error => console.warn("[tags] 整理知识点分组失败", error));
    }
  };
}

export async function filterBlockTags(host: ToolHost, blocks: Record<string, unknown>[], course?: string, path?: string, title = "") {
  const tagged: Record<string, unknown>[] = [];
  function visit(block: Record<string, unknown>) {
    if (Array.isArray(block.tags) && block.tags.length) tagged.push(block);
    if (Array.isArray(block.questions)) for (const sub of block.questions) if (sub && typeof sub === "object") visit(sub);
  }
  blocks.forEach(visit);
  if (!tagged.length || host.surface === "plugin") return;
  const scope = await automaticTags(host, course ?? questionCourseFrom("", title, undefined, path ?? "")?.id, path);
  for (const block of tagged) block.tags = scope.select(block.tags as unknown[]);
  return scope;
}
