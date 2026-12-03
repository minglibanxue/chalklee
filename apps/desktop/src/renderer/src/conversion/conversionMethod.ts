import { useSyncExternalStore } from "react";

/** Who converts an original: ChalkLee AI, an AI app outside ChalkLee, or the workspace's markers. */
export type ConversionMethodChoice = "ai" | "external" | "rules";

export const CONVERSION_METHOD_LABELS: Record<ConversionMethodChoice, string> = {
  ai: "用 ChalkLee AI 转换",
  external: "交给外部 AI 应用",
  rules: "按规则转换"
};

const KEY = "chalklee.conversion.method";
const listeners = new Set<() => void>();

function stored(): ConversionMethodChoice {
  try {
    const value = localStorage.getItem(KEY);
    return value === "external" || value === "rules" ? value : "ai";
  } catch { return "ai"; }
}

let current = stored();

/** The way the teacher converted last time, which the convert buttons offer first. */
export function conversionMethod(): ConversionMethodChoice {
  return current;
}

export function setConversionMethod(value: ConversionMethodChoice) {
  try { localStorage.setItem(KEY, value); } catch { /* Kept for this session only. */ }
  if (value === current) return;
  current = value;
  listeners.forEach(listener => listener());
}

export function useConversionMethod(): ConversionMethodChoice {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, conversionMethod);
}
