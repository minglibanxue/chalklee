import { useState } from "react";
import { outOfBalance, type TopUpPlace } from "./topUp";

/**
 * What to do after the model stopped a conversion. A balance that ran out is topped up on the service's own site, after
 * which continuing is the thing to do; a Key or a model is put right in settings. Continuing redoes nothing already done.
 */
export function ServiceSteps({ reason, topUp, busy, continueLabel, onContinue, onChooseModel }: {
  /** Why the model stopped, in the teacher's words. */
  reason: string;
  topUp?: TopUpPlace;
  busy: boolean;
  continueLabel: string;
  onContinue(): void;
  onChooseModel(): void;
}) {
  const [toppingUp, setToppingUp] = useState(false);
  if (outOfBalance(reason)) return <>
    {topUp ? <button type="button" className={toppingUp ? undefined : "primary"} onClick={() => { setToppingUp(true); window.open(topUp.url, "_blank", "noopener"); }}>{topUp.label}</button>
      : <button type="button" onClick={onChooseModel}>打开模型设置</button>}
    <button type="button" className={toppingUp || !topUp ? "primary" : undefined} disabled={busy} onClick={onContinue}>{continueLabel}</button>
  </>;
  return <>
    <button type="button" disabled={busy} onClick={onContinue}>{continueLabel}</button>
    <button type="button" className="primary" onClick={onChooseModel}>打开模型设置</button>
  </>;
}
