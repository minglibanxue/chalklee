import type { EditorState } from "@tiptap/pm/state";
import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { isQuestionContextTag } from "../../../shared/questionBank/search";
import { findChalkLeeQuestionContext } from "./editorContext";
import { chalkLeeQuestionTypeMark } from "./questionTypeMarks";

/** What the library beside a paper starts from when a question asks to be replaced: its own topics and type. */
export interface QuestionReplaceRequest {
  id: string;
  /** Its tags, without the year and grade ones. */
  tags: string[];
  type: string | null;
}

/** A question's topics and type on the paper as it is now, for the library to list questions like it. */
export function chalkLeeQuestionReplaceRequest(state: EditorState, questionId: string): QuestionReplaceRequest | null {
  const question = findChalkLeeQuestionContext(state.doc, questionId);
  if (!question) return null;
  const tags: unknown[] = Array.isArray(question.node.attrs.tags) ? question.node.attrs.tags : [];
  return {
    id: questionId,
    tags: tags.filter((tag): tag is string => typeof tag === "string" && !isQuestionContextTag(tag)),
    type: chalkLeeQuestionTypeMark(state, questionId)?.type ?? null
  };
}

/**
 * Provided by App: a question's menu opens the library beside its paper to replace it, and the question the caret is in
 * is marked there while the library is open.
 */
export interface QuestionReplaceControls {
  target: { path: string; id: string } | null;
  open(path: string, request: QuestionReplaceRequest): void;
  /** 配题 from a piece of knowledge on the paper: questions on it beside the paper, each put in after the last; `after`, the question the caret was put in. */
  pair?(path: string, knowledge: { title: string; tags: readonly string[]; after: string | null }): void;
}

export const QuestionReplaceContext = createContext<QuestionReplaceControls | null>(null);

/** One paper's view of them; the node view knows the question, the paper knows its file. */
export interface ChalkLeeQuestionReplaceBinding {
  /** The question to be replaced on this paper, while the library is open beside it. */
  target: string | null;
  open(request: QuestionReplaceRequest): void;
}

/** Changing the replace target should repaint only the old and new questions. */
class PaperQuestionReplace {
  private readonly listeners = new Set<() => void>();
  constructor(private binding: ChalkLeeQuestionReplaceBinding | null) {}

  update(binding: ChalkLeeQuestionReplaceBinding | null) {
    const previous = this.binding?.target;
    this.binding = binding;
    if (previous !== binding?.target) this.listeners.forEach(listener => listener());
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  isTarget(id: string) { return this.binding?.target === id; }
  open(request: QuestionReplaceRequest) { this.binding?.open(request); }
}

export function usePaperQuestionReplace(binding: ChalkLeeQuestionReplaceBinding | null) {
  const [replace] = useState(() => new PaperQuestionReplace(binding));
  useLayoutEffect(() => { replace.update(binding); }, [replace, binding]);
  return binding ? replace : null;
}

export const ChalkLeeQuestionReplaceBindingContext = createContext<PaperQuestionReplace | null>(null);
const subscribeToNothing = () => () => {};
export function useChalkLeeQuestionReplace(id: string) {
  const replace = useContext(ChalkLeeQuestionReplaceBindingContext);
  const read = () => replace?.isTarget(id) ?? false;
  const replaceTarget = useSyncExternalStore(replace?.subscribe ?? subscribeToNothing, read, read);
  return { replace, replaceTarget };
}
