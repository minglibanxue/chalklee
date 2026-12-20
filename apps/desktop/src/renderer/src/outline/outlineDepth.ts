import { useCallback, useSyncExternalStore } from "react";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";
import { CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID } from "../editor/solutionsAppendix";
import type { OutlineItem } from "../viewers/types";

/**
 * How far down the outline goes: to the questions, to every heading, or to 标题 n. The number is the one in the
 * heading's name, so 标题 1 is an h2 of a ChalkLee document and an h1 of a Markdown one; 大标题 is 0.
 */
export type OutlineDepth = "questions" | "headings" | number;

export interface OutlineDepthChoice {
  value: OutlineDepth;
  label: string;
  /** The deepest heading level listed. */
  level: number;
}

/**
 * The depths that tell this outline apart, deepest first: without questions there is none to leave out, and a depth
 * that would list a single heading is no outline.
 */
export function outlineDepthChoices(outline: readonly OutlineItem[], markdown = false): OutlineDepthChoice[] {
  const counts = new Map<number, number>();
  let questions = false;
  for (const item of outline) {
    if (item.kind === "question") questions = true;
    else if (item.id !== CHALKLEE_OUTPUT_APPENDIX_OUTLINE_ID) counts.set(item.level, (counts.get(item.level) ?? 0) + 1);
  }
  const levels = [...counts.keys()].sort((a, b) => b - a);
  if (!levels.length) return [];
  const choices: OutlineDepthChoice[] = [{ value: "headings", label: "所有标题", level: levels[0] }];
  if (questions) choices.unshift({ value: "questions", label: "标题和题目", level: levels[0] });
  let left = [...counts.values()].reduce((sum, count) => sum + count, 0);
  for (let index = 1; index < levels.length; index++) {
    left -= counts.get(levels[index - 1])!;
    if (left < 2) break;
    const level = levels[index];
    choices.push({ value: markdown ? level : level - 1, label: `到${markdown ? `标题 ${level}` : chalkLeeHeadingLevelName(level)}`, level });
  }
  return choices;
}

/** The choice that shows this outline at the depth kept, which another document may not have. */
export function outlineDepthChoice(choices: readonly OutlineDepthChoice[], depth: OutlineDepth, markdown = false): OutlineDepthChoice | undefined {
  if (typeof depth !== "number") return choices.find(choice => choice.value === depth) ?? choices[0];
  const level = markdown ? depth : depth + 1;
  return choices.find(choice => choice.value !== "questions" && choice.level <= level) ?? choices.at(-1);
}

export function outlineAtDepth(outline: OutlineItem[], choice: OutlineDepthChoice | undefined): OutlineItem[] {
  if (!choice || choice.value === "questions") return outline;
  return outline.filter(item => item.kind !== "question" && item.level <= choice.level);
}

/* One choice for every document, kept on this computer: it is how the teacher likes to find a place, not part of a document. */
const DEPTH_KEY = "chalklee.outline.depth";
const listeners = new Set<() => void>();

function readDepth(): OutlineDepth {
  let saved: string | null = null;
  try { saved = localStorage.getItem(DEPTH_KEY); } catch { /* Preference only. */ }
  return saved === "headings" ? saved : saved && /^[0-6]$/.test(saved) ? Number(saved) : "questions";
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const fromOtherWindow = (event: StorageEvent) => { if (event.key === DEPTH_KEY) listener(); };
  window.addEventListener("storage", fromOtherWindow);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", fromOtherWindow);
  };
}

export function useOutlineDepth(): [OutlineDepth, (depth: OutlineDepth) => void] {
  const depth = useSyncExternalStore(subscribe, readDepth, () => "questions" as const);
  const setDepth = useCallback((next: OutlineDepth) => {
    try { localStorage.setItem(DEPTH_KEY, String(next)); } catch { /* Preference only. */ }
    listeners.forEach(listener => listener());
  }, []);
  return [depth, setDepth];
}
