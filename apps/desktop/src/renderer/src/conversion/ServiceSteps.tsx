import { useState, type ReactNode } from "react";
import { doubaoResumeHint, USAGE_PROBLEM } from "../../../shared/conversion/failure";
import { textWithName } from "../../../shared/settings/aiProviders";
import { outOfBalance, type TopUpPlace } from "./topUp";

/** Another model added in settings, whose balance is not the conversion model's: going on with it becomes the conversion model. */
export interface ConversionFallback { name: string; continue(id: string): Promise<void> }

/**
 * What to do after the model stopped a conversion. A balance that ran out is topped up on the service's own site, after
 * which continuing is the thing to do, or the conversion goes on at once with another model already added; a Key or a
 * model is put right in settings. Continuing redoes nothing already done, with another model too. Without another model,
 * `external` hands what is done to an AI app outside ChalkLee, which goes on with its own model.
 */
export function ServiceSteps({ reason, topUp, fallback, external, busy, continueLabel, onContinue, onChooseModel }: {
  /** Why the model stopped, in the teacher's words. */
  reason: string;
  topUp?: TopUpPlace;
  /** Another model added in settings, whose balance is not this one's. */
  fallback?: { name: string; onContinue(): void };
  /** Hands the conversion on to an AI app outside ChalkLee; shown where no other model is. */
  external?: ReactNode;
  busy: boolean;
  continueLabel: string;
  onContinue(): void;
  onChooseModel(): void;
}) {
  const [toppingUp, setToppingUp] = useState(false);
  if (doubaoResumeHint(reason)) return <>
    <button type="button" className="primary" disabled={busy} onClick={onContinue}>{continueLabel}</button>
    <button type="button" onClick={onChooseModel}>换个模型转换</button>
    {external}
  </>;
  // Paused for using far more than conversions do: nothing in settings is wrong; the teacher looks, and goes on if they want.
  if (reason.includes(USAGE_PROBLEM)) return <button type="button" className="primary" disabled={busy} onClick={onContinue}>{continueLabel}</button>;
  if (outOfBalance(reason)) {
    // Topping up leads back to continuing; with another model at hand, going on with it is the quickest way.
    const primary = toppingUp ? "continue" : fallback ? "fallback" : topUp ? "top-up" : "continue";
    return <>
      {topUp ? <button type="button" className={primary === "top-up" ? "primary" : undefined} onClick={() => { setToppingUp(true); window.open(topUp.url, "_blank", "noopener"); }}>{topUp.label}</button>
        : fallback ? null : <button type="button" onClick={onChooseModel}>打开模型设置</button>}
      <button type="button" className={primary === "continue" ? "primary" : undefined} disabled={busy} onClick={onContinue}>{continueLabel}</button>
      {fallback ? <button type="button" className={primary === "fallback" ? "primary" : undefined} disabled={busy} onClick={fallback.onContinue}>{textWithName("改用", fallback.name, "继续")}</button> : external}
    </>;
  }
  return <>
    <button type="button" disabled={busy} onClick={onContinue}>{continueLabel}</button>
    <button type="button" className="primary" onClick={onChooseModel}>打开模型设置</button>
    {external}
  </>;
}
