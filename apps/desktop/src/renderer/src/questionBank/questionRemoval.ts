import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { pickKey } from "./questionPicks";

export interface QuestionRef { path: string; questionId: string }

/** One taking out or putting back, as the place it was done in reports it. */
export interface QuestionRemovalChange {
  id: number;
  questions: QuestionRef[];
  removed: boolean;
  /** “第 3 题”, or how many questions it was. */
  label: string;
  /** It undid the change before it. */
  undo: boolean;
  error?: string;
}

/**
 * Questions the teacher took out of the library, as papers and the library both see them. Taking a question out
 * leaves every document as it is; it only stops the library, and searches for questions, from listing it.
 */
export interface QuestionRemovalControls {
  has(path: string, questionId: string): boolean;
  /** How many of a document's questions are out of the library. */
  countIn(path: string): number;
  /** Takes them out (`removed`) or puts them back; resolves false when that failed, which `lastChange` says. */
  set(questions: readonly QuestionRef[], removed: boolean, options?: { label?: string; undo?: boolean }): Promise<boolean>;
  lastChange: QuestionRemovalChange | null;
}

export const QuestionRemovalContext = createContext<QuestionRemovalControls | null>(null);
export const useQuestionRemoval = () => useContext(QuestionRemovalContext);

/** One paper's view of them; the node view knows the question, the paper knows its file. */
export interface ChalkLeeQuestionRemovalBinding {
  has(questionId: string): boolean;
  set(questionId: string, removed: boolean, label?: string): void;
}

export const ChalkLeeQuestionRemovalBindingContext = createContext<ChalkLeeQuestionRemovalBinding | null>(null);
export const useChalkLeeQuestionRemoval = () => useContext(ChalkLeeQuestionRemovalBindingContext);

const REFRESH_DELAY_MS = 600;
const NO_KEYS: ReadonlySet<string> = new Set();

export const removalChangeText = (change: QuestionRemovalChange) => change.error
  ? `未能${change.removed ? "移出" : "放回"}${change.label}：${change.error}`
  : change.undo ? "已撤销" : `${change.label}${change.removed ? "已移出题库" : "已放回题库"}`;

/**
 * Keeps the workspace's removed questions for the window. `beforeChange` saves open papers first, so the library
 * knows the questions as the teacher sees them and takes out every copy of each.
 */
export function useQuestionRemovals(workspaceRoot: string | null, beforeChange: (paths: readonly string[]) => Promise<() => void>, onChange?: (change: QuestionRemovalChange) => void): QuestionRemovalControls | null {
  const api = window.chalkLee;
  const supported = Boolean(api?.readRemovedQuestions && api.setQuestionsRemoved);
  const [state, setState] = useState<{ root: string | null; keys: ReadonlySet<string> }>({ root: null, keys: NO_KEYS });
  const [lastChange, setLastChange] = useState<QuestionRemovalChange | null>(null);
  const changeIdRef = useRef(0);
  const rootRef = useRef(workspaceRoot);
  rootRef.current = workspaceRoot;
  const beforeChangeRef = useRef(beforeChange);
  beforeChangeRef.current = beforeChange;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // Papers re-render every question when this changes, so an unchanged answer keeps the same set.
  const apply = useCallback((root: string, removed: ReadonlyArray<QuestionRef>) => {
    if (rootRef.current !== root) return;
    const keys = new Set(removed.map(item => pickKey(item.path, item.questionId)));
    setState(current => current.root === root && current.keys.size === keys.size && [...keys].every(key => current.keys.has(key)) ? current : { root, keys });
  }, []);
  useEffect(() => { setLastChange(null); }, [workspaceRoot]);
  // Read when the workspace opens, and again once the library has read changed documents: a new copy of a question
  // that is out of the library is out too.
  useEffect(() => {
    if (!workspaceRoot || !supported) return;
    let timer = 0, cancelled = false;
    const refresh = () => {
      api.readRemovedQuestions!().then(result => { if (!cancelled) apply(workspaceRoot, result.removed); }).catch(() => undefined);
    };
    refresh();
    const stop = api.onQuestionBankChange(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, REFRESH_DELAY_MS);
    });
    return () => { cancelled = true; window.clearTimeout(timer); stop(); };
  }, [workspaceRoot, supported, apply]);
  const keys = state.root === workspaceRoot ? state.keys : NO_KEYS;
  return useMemo<QuestionRemovalControls | null>(() => workspaceRoot && supported ? {
    has: (path, questionId) => keys.has(pickKey(path, questionId)),
    countIn: path => {
      let count = 0;
      const prefix = `${path}\u0000`;
      for (const key of keys) if (key.startsWith(prefix)) count++;
      return count;
    },
    set: async (input, removed, options = {}) => {
      const root = workspaceRoot;
      const questions = input.map(({ path, questionId }) => ({ path, questionId }));
      const report = (change: Omit<QuestionRemovalChange, "id" | "questions" | "removed" | "undo">) => {
        if (rootRef.current !== root) return;
        const full = { id: ++changeIdRef.current, questions, removed, undo: Boolean(options.undo), ...change };
        setLastChange(full);
        onChangeRef.current?.(full);
      };
      try {
        const release = await beforeChangeRef.current([...new Set(questions.map(item => item.path))]);
        try {
          const result = await api.setQuestionsRemoved!(questions, removed);
          apply(root, result.removed);
          report({ label: options.label && questions.length === 1 ? options.label : `${result.questions} 道题` });
          return true;
        } finally { release(); }
      } catch (error) {
        report({ label: options.label ?? `${questions.length} 道题`, error: error instanceof Error ? error.message : String(error) });
        return false;
      }
    },
    lastChange
  } : null, [workspaceRoot, supported, keys, apply, lastChange]);
}
