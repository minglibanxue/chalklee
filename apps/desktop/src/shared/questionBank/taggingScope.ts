import { PRESET_COURSES } from "./tagPresets/presetCourses";
import { isTagGroup, tagsInGroup, type QuestionTagGroup, type QuestionTagTree } from "./tagTree";

/**
 * What ChalkLee AI tags questions with, subject by subject. The tag tree is the teacher's: ChalkLee AI picks from the
 * classifications in it and makes up none of its own. The subject's common knowledge points are the default, used
 * while the teacher has no classification of the subject in use, or once the knowledge points they grew are in use
 * themselves. They are picked from the whole catalog, and only those used show, under 学科 › 知识点.
 */

export const KNOWLEDGE_GROUP = "知识点";

/** The workspace's choices about tagging, kept beside its tag tree. */
export interface TaggingPreferences {
  /** ChalkLee AI picks only from tags already in the tree and adds none. */
  onlyExisting: boolean;
  /** Ids of groups the teacher added from a preset: a 知识点 group among them is the teacher's, not grown. */
  presets: string[];
}

export const DEFAULT_TAGGING_PREFERENCES: TaggingPreferences = { onlyExisting: false, presets: [] };
const MAX_PRESET_RECORDS = 2000;

export function normalizeTaggingPreferences(input: unknown): TaggingPreferences {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const presets = Array.isArray(value.presets) ? [...new Set(value.presets.filter((id): id is string => typeof id === "string" && /^[\w-]{1,80}$/.test(id)))] : [];
  return { onlyExisting: value.onlyExisting === true, presets: presets.slice(-MAX_PRESET_RECORDS) };
}

/**
 * A classification the teacher built counts as in use with this many tags, before any question is tagged in it; the
 * teacher's classifications, or the grown knowledge points, once this many questions carry their tags.
 */
export const IN_USE_TAGS = 15, IN_USE_QUESTIONS = 20;

/** What a subject's preset offers: how many knowledge points, and its textbooks' group names (人教版 七年级上册). */
export interface SubjectCatalog { knowledge: number; textbooks: ReadonlySet<string> }

export interface SubjectTagging {
  /** The teacher has a classification of the subject in use: knowledge points are not filled in beside it. */
  teacherInUse: boolean;
  /** The subject's 知识点 group as conversions grew it, not one the teacher added; null when there is none. */
  grown: QuestionTagGroup | null;
  /**
   * The knowledge points: picked from the subject's whole catalog (`catalog`), only from those already grown
   * (`existing`), or not at all (`off`), the grown ones then left out of what ChalkLee AI is shown.
   */
  knowledge: "catalog" | "existing" | "off";
}

const isCourseName = (name: string) => PRESET_COURSES.some(course => course.id === name);
const groupNamed = (nodes: readonly (QuestionTagGroup | string)[], name: string) =>
  nodes.find((node): node is QuestionTagGroup => isTagGroup(node) && node.name === name) ?? null;

/** The subject's 知识点 group, if the tree has one. */
export function subjectKnowledgeGroup(tree: QuestionTagTree, course: string): QuestionTagGroup | null {
  const subject = groupNamed(tree.groups, course);
  return subject ? groupNamed(subject.children, KNOWLEDGE_GROUP) : null;
}

/**
 * How a subject's questions are tagged. `questionsTagged` counts the workspace's questions carrying any of the tags,
 * or 0 where they cannot be counted (the tree alone then decides). Groups outside every subject's are the teacher's
 * for any subject.
 */
export async function subjectTagging(tree: QuestionTagTree, course: string | null, preferences: TaggingPreferences, catalog: SubjectCatalog,
  questionsTagged: (tags: readonly string[]) => number | Promise<number>): Promise<SubjectTagging> {
  const added = new Set(preferences.presets);
  const subject = course ? groupNamed(tree.groups, course) : null;
  const knowledge = subject ? groupNamed(subject.children, KNOWLEDGE_GROUP) : null;
  // Knowledge points the teacher added are theirs; so are most of a catalog, as an add from before it was recorded.
  const knowledgeAdded = !!knowledge && (added.has(knowledge.id) || catalog.knowledge > 0 && tagsInGroup(knowledge).length * 2 >= catalog.knowledge);
  const grown = knowledge && !knowledgeAdded ? knowledge : null;
  const own = [
    ...(subject?.children.filter(isTagGroup).filter(group => group !== grown) ?? []),
    ...tree.groups.filter(group => !isCourseName(group.name))
  ];
  const ownTags = own.flatMap(tagsInGroup);
  const ownQuestions = ownTags.length ? await questionsTagged(ownTags) : 0;
  const teacherInUse = own.some(group => added.has(group.id) || catalog.textbooks.has(group.name) || tagsInGroup(group).length >= IN_USE_TAGS)
    || ownQuestions >= IN_USE_QUESTIONS;
  const grownTags = grown ? tagsInGroup(grown) : [];
  const grownQuestions = grownTags.length ? await questionsTagged(grownTags) : 0;
  const knowledgeInUse = grownQuestions >= IN_USE_QUESTIONS && grownQuestions * 2 >= ownQuestions;
  const on = !!course && !knowledgeAdded && (knowledgeInUse || !teacherInUse);
  return { teacherInUse, grown, knowledge: !on ? "off" : !preferences.onlyExisting && catalog.knowledge > 0 ? "catalog" : "existing" };
}

/**
 * The part of the tree ChalkLee AI picks from for a paper: the subject's groups and those outside every subject's, or
 * every group when the subject is not known. Grown knowledge points are left out unless they are used; with the
 * catalog they come from it instead.
 */
export function taggingGroups(tree: QuestionTagTree, course: string | null, scope: SubjectTagging): QuestionTagGroup[] {
  const shown = course ? tree.groups.filter(group => group.name === course || !isCourseName(group.name)) : tree.groups;
  if (!scope.grown || scope.knowledge === "existing") return shown;
  return shown.map(group => group.name === course ? { ...group, children: group.children.filter(child => child !== scope.grown) } : group)
    .filter(group => group.name !== course || group.children.length);
}
