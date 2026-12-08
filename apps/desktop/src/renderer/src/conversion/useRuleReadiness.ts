import { useEffect, useState } from "react";
import type { WorkspaceFileNode } from "../../../shared/contracts";

/**
 * Whether an original can be converted by the workspace's markers without a model.
 * Checked locally, once for each version of a file, by reusing the rule preview that
 * already reads PDF text layers. Nothing is saved and no model is called.
 */
export type RuleReadiness =
  | { ok: true; questions: number }
  | { ok: false; reason: string };

const CACHE_LIMIT = 60;
const checked = new Map<string, RuleReadiness>();
function remember(key: string, value: RuleReadiness) {
  checked.delete(key);
  checked.set(key, value);
  while (checked.size > CACHE_LIMIT) checked.delete(checked.keys().next().value!);
}

/**
 * A quiet readiness check for the file on screen. Failures stay silent: a check is a
 * hint, never a gate, so the conversion choices work exactly as before when it fails.
 */
export function useRuleReadiness(file: WorkspaceFileNode | undefined, enabled = true): RuleReadiness | undefined {
  const path = file?.path, modifiedAt = file?.modifiedAt, pdf = file?.extension === "pdf";
  const key = path && modifiedAt !== undefined ? `${path}\n${modifiedAt}` : "";
  const [state, setState] = useState<{ key: string; value: RuleReadiness | undefined }>({ key: "", value: undefined });

  useEffect(() => {
    if (!enabled || !pdf || !key || !path) { setState({ key, value: undefined }); return; }
    const cached = checked.get(key);
    if (cached) { setState({ key, value: cached }); return; }
    setState({ key, value: undefined });
    let cancelled = false;
    void window.chalkLee.getConversionRules()
      .then(rules => window.chalkLee.previewRuleConversion(path, rules))
      .then(value => {
        if (cancelled || !value) return;
        const result: RuleReadiness = "unreadable" in value
          ? { ok: false, reason: value.unreadable }
          : { ok: true, questions: value.questions };
        remember(key, result);
        setState({ key, value: result });
      })
      .catch(() => { /* A check must never get in the way of converting. */ });
    return () => { cancelled = true; };
  }, [path, modifiedAt, pdf, enabled, key]);

  return state.key === key ? state.value : undefined;
}
