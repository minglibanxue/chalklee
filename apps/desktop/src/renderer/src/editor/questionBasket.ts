import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { QuestionInsertionPlacement } from "../viewers/types";

/** Drag data a basket question carries, so the paper can tell it from text or files. */
export const CHALKLEE_BASKET_DRAG_TYPE = "application/x-chalklee-basket-question";

/** The workspace question basket as offered to open papers (absent outside a workspace). */
export interface QuestionBasketControls {
  contains(filePath: string, questionId: string): boolean;
  /** Adds the saved question or removes it; failures are reported by the app. */
  toggle(filePath: string, questionId: string): Promise<void>;
  /** The same for a piece of knowledge, by its first block. */
  containsKnowledge(filePath: string, knowledgeId: string): boolean;
  toggleKnowledge(filePath: string, knowledgeId: string): Promise<void>;
  /** Whether basket questions can be dropped into this paper right now. */
  accepts(filePath: string): boolean;
  /** Copies basket questions into this paper next to the block they were dropped by; failures are reported by the app. */
  insert(filePath: string, keys: readonly string[], placement: QuestionInsertionPlacement): void;
}

export const QuestionBasketContext = createContext<QuestionBasketControls | null>(null);

/** One paper's view of the basket: adding saves pending edits first so the basket holds what is on screen. */
export interface ChalkLeeQuestionBasketBinding {
  has(questionId: string): boolean;
  toggle(questionId: string): Promise<void>;
  hasKnowledge(knowledgeId: string): boolean;
  toggleKnowledge(knowledgeId: string): Promise<void>;
}

/** A basket change only repaints questions whose membership changed. */
class PaperQuestionBasket {
  private readonly listeners = new Set<() => void>();
  constructor(private binding: ChalkLeeQuestionBasketBinding | null) {}

  update(binding: ChalkLeeQuestionBasketBinding | null) {
    if (this.binding === binding) return;
    this.binding = binding;
    for (const listener of this.listeners) listener();
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  has(id: string) { return this.binding?.has(id) ?? false; }
  async toggle(id: string) { await this.binding?.toggle(id); }
}

export function usePaperQuestionBasket(binding: ChalkLeeQuestionBasketBinding | null) {
  const [basket] = useState(() => new PaperQuestionBasket(binding));
  useLayoutEffect(() => { basket.update(binding); }, [basket, binding]);
  return binding ? basket : null;
}

export const ChalkLeeQuestionBasketBindingContext = createContext<PaperQuestionBasket | null>(null);
const subscribeToNoBasket = () => () => {};
export function useChalkLeeQuestionBasket(id: string) {
  const basket = useContext(ChalkLeeQuestionBasketBindingContext);
  const read = () => basket?.has(id) ?? false;
  const inBasket = useSyncExternalStore(basket?.subscribe ?? subscribeToNoBasket, read, read);
  return { basket, inBasket };
}
