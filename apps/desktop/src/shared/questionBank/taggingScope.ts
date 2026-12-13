import { PRESET_COURSES } from "./tagPresets/presetCourses";
import { isTagGroup, tagGroupIds, type QuestionTagGroup, type QuestionTagTree } from "./tagTree";

export const KNOWLEDGE_GROUP = "知识点";
// These keys cannot collide with group ids. A subject's knowledge choice outlives its generated branch.
export const KNOWLEDGE_KEY = "$knowledge", LOOSE_KEY = "$loose";
export type TaggingChoice = Record<string, boolean>;
export interface TaggingPreferences {
  /** Explicit choice for this workspace. Defaults to on regardless of the tag tree. */
  supplementKnowledge?: boolean;
  /** Legacy workspaces that allowed existing tags only must never start growing catalogs on upgrade. */
  onlyExisting: boolean;
  /** Groups added by the teacher, including hand-picked subsets of the knowledge catalog. */
  presets: string[];
  choices?: Record<string, TaggingChoice>;
}
export interface TaggingChange {
  supplementKnowledge?: boolean;
  addPresets?: string[];
  removePresets?: string[];
  choices?: Record<string, TaggingChoice>;
}

export const DEFAULT_TAGGING_PREFERENCES: TaggingPreferences = { onlyExisting: false, presets: [] };
const validId = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,80}$/.test(id);
export const isTaggingCourse = (name: string) => PRESET_COURSES.some(course => course.id === name);

export function normalizeTaggingPreferences(input: unknown): TaggingPreferences {
  const value = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const presets = Array.isArray(value.presets) ? [...new Set(value.presets.filter(validId))] : [];
  const choices: Record<string, TaggingChoice> = {};
  if (value.choices && typeof value.choices === "object") for (const [course, raw] of Object.entries(value.choices)) {
    if (!isTaggingCourse(course) || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const entries = Object.entries(raw).filter((pair): pair is [string, boolean] =>
      (pair[0] === KNOWLEDGE_KEY || pair[0] === LOOSE_KEY || validId(pair[0])) && typeof pair[1] === "boolean");
    if (entries.length) choices[course] = Object.fromEntries(entries);
  }
  return {
    onlyExisting: value.onlyExisting === true, presets,
    ...(typeof value.supplementKnowledge === "boolean" ? { supplementKnowledge: value.supplementKnowledge } : {}),
    ...(Object.keys(choices).length ? { choices } : {})
  };
}

export function subjectKnowledgeGroup(tree: QuestionTagTree, course: string): QuestionTagGroup | null {
  return tree.groups.find(group => group.name === course)?.children
    .find((child): child is QuestionTagGroup => isTagGroup(child) && child.name === KNOWLEDGE_GROUP) ?? null;
}

/** A saved choice takes priority over the previous “只用已有标签” setting. */
export function supplementsKnowledge(preferences: TaggingPreferences): boolean {
  return preferences.supplementKnowledge ?? !preferences.onlyExisting;
}

export type TaggingState = boolean | "mixed";
export interface TaggingBranch {
  key: string;
  state: TaggingState;
  children: TaggingBranch[];
}

function branchState(children: readonly TaggingBranch[]): TaggingState {
  return children.every(child => child.state === true) ? true : children.every(child => child.state === false) ? false : "mixed";
}

/** A choice on a branch applies to future descendants too. A later choice further down can override it. */
export function chooseBranches(choice: TaggingChoice, branches: readonly TaggingBranch[], enabled: boolean): TaggingChoice {
  const next = { ...choice };
  const clear = (branch: TaggingBranch) => { delete next[branch.key]; branch.children.forEach(clear); };
  for (const branch of branches) {
    clear(branch);
    next[branch.key] = enabled;
  }
  return next;
}

/** Build the checkboxes and the actual vocabulary together, so the two cannot disagree. */
export function subjectTagging(tree: QuestionTagTree, course: string | null, preferences: TaggingPreferences) {
  const subject = tree.groups.find(group => group.name === course);
  const knowledge = course ? subjectKnowledgeGroup(tree, course) : null;
  const common = tree.groups.filter(group => !isTaggingCourse(group.name));
  const own = [...(subject?.children.filter(isTagGroup).filter(group => group !== knowledge) ?? []), ...common];
  const added = knowledge && preferences.presets.includes(knowledge.id);
  const choices = course ? preferences.choices?.[course] ?? {} : {};
  const direct = subject?.children.filter((node): node is string => typeof node === "string") ?? [];
  const branches: TaggingBranch[] = [];
  const groups: QuestionTagGroup[] = [];
  const selected: QuestionTagGroup["children"] = [];
  const hasCatalog = PRESET_COURSES.some(item => item.id === course && item.knowledge > 0);
  const supplement = supplementsKnowledge(preferences);
  // Preserve the old "existing only" behavior in a workspace containing only historical knowledge tags.
  const legacyExisting = preferences.supplementKnowledge === undefined && preferences.onlyExisting && !own.length && !direct.length;
  const defaultKnowledge = !!added || supplement || legacyExisting;
  const enabledFor = (key: string, fallback: boolean) => {
    // When the paper's course is unknown, never use a common group excluded for a possible subject.
    if (!course && Object.values(preferences.choices ?? {}).some(choice => choice[key] === false)) return false;
    return Object.hasOwn(choices, key) ? choices[key] : fallback;
  };
  const visit = (group: QuestionTagGroup, into: QuestionTagGroup["children"], inherited: boolean, key = group.id): TaggingBranch => {
    const enabled = enabledFor(key, inherited);
    const children: TaggingBranch[] = [], kept: QuestionTagGroup["children"] = [];
    let directTags = false;
    for (const child of group.children) {
      if (isTagGroup(child)) children.push(visit(child, kept, enabled));
      else { directTags = true; if (enabled) kept.push(child); }
    }
    if (kept.length) into.push({ ...group, children: kept });
    const nested = children.length ? branchState(children) : enabled;
    const state = directTags && nested !== enabled ? "mixed" : nested;
    return { key, state, children };
  };
  for (const group of own) {
    const shared = common.includes(group);
    branches.push(visit(group, shared ? groups : selected, true));
  }
  if (subject && direct.length) {
    const state = enabledFor(subject.id, true);
    branches.push({ key: subject.id, state, children: [] });
    if (state) selected.push(...direct);
  }
  const knowledgeBranch = knowledge ? visit(knowledge, selected, defaultKnowledge, KNOWLEDGE_KEY) : null;
  if (knowledgeBranch) branches.push(knowledgeBranch);
  // A group toggle selects existing tags only. It can never turn on the workspace catalog.
  const catalog = supplement && hasCatalog && enabledFor(KNOWLEDGE_KEY, defaultKnowledge)
    && (!knowledgeBranch || knowledgeBranch.state === true);
  if (subject && selected.length) groups.unshift({ ...subject, children: selected });
  const loose = enabledFor(LOOSE_KEY, false);
  return { groups, catalog, loose, branches };
}

function findTaggingBranch(branches: readonly TaggingBranch[], key: string): TaggingBranch | undefined {
  for (const branch of branches) {
    if (branch.key === key) return branch;
    const match = findTaggingBranch(branch.children, key);
    if (match) return match;
  }
}

/** Forget a removed group's overrides and remember when the teacher removed 知识点, even on an empty tree. */
export function afterGroupRemoval(tree: QuestionTagTree, removed: QuestionTagGroup, preferences: TaggingPreferences): TaggingChange {
  const ids = new Set(tagGroupIds(removed));
  const choices: Record<string, TaggingChoice> = {};
  for (const { id } of PRESET_COURSES) {
    const current = preferences.choices?.[id] ?? {};
    const next = { ...current };
    for (const key of Object.keys(next)) if (ids.has(key)) delete next[key];
    const knowledge = subjectKnowledgeGroup(tree, id);
    if (knowledge && ids.has(knowledge.id)) next[KNOWLEDGE_KEY] = false;
    if (JSON.stringify(next) !== JSON.stringify(current)) choices[id] = next;
  }
  return { choices, removePresets: preferences.presets.filter(id => ids.has(id)) };
}

/** A group outside a subject is shared. Its shortcut changes it for every subject. */
export function groupTaggingToggle(tree: QuestionTagTree, group: QuestionTagGroup, preferences: TaggingPreferences) {
  const top = tree.groups.find(item => item.id === group.id || tagGroupIds(item).includes(group.id));
  if (!top) return null;
  const shared = !isTaggingCourse(top.name);
  const targets = (shared ? PRESET_COURSES.map(item => item.id) : [top.name]).flatMap(course => {
    const { branches } = subjectTagging(tree, course, preferences);
    if (!shared && top.id === group.id) {
      const own = new Set(top.children.filter(isTagGroup).map(item => item.id));
      return [{ course, rows: branches.filter(row => own.has(row.key) || row.key === top.id || row.key === KNOWLEDGE_KEY) }];
    }
    const key = subjectKnowledgeGroup(tree, course)?.id === group.id ? KNOWLEDGE_KEY : group.id;
    const row = findTaggingBranch(branches, key);
    return row ? [{ course, rows: [row] }] : [];
  });
  const rows = targets.flatMap(item => item.rows);
  if (!rows.length) return null;
  const state = branchState(rows);
  const choices = Object.fromEntries(targets.map(target => [target.course,
    chooseBranches(preferences.choices?.[target.course] ?? {}, target.rows, state !== true)]));
  return { state, choices, shared };
}

export interface TagBackfillResult {
  tagged: number;
  skippedPapers: number;
  stopped: boolean;
  problem?: string;
  undoId?: string;
}
