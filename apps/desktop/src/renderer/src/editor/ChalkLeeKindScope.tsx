import { CheckCheck, Undo2 } from "lucide-react";
import { chalkLeeKindLookWords } from "./kindLook";

/**
 * What the page changes, at its top: every one of the kind (全部例题), or the one picked on the paper alone (只这一道).
 * One with a look of its own can take its kind's again, or give its look to all of them.
 */
export function ChalkLeeKindScope({ name, one, alone, changed, onAlone, onRestore, onForAll }: {
  /** The kind: 例题, 方法. */
  name: string;
  /** 只这一道 for a question, 只这一处 for a block. */
  one: string;
  alone: boolean;
  /** Whether the one picked has a look of its own. */
  changed: boolean;
  onAlone(alone: boolean): void;
  onRestore(): void;
  onForAll(): void;
}) {
  const words = chalkLeeKindLookWords(name);
  return <div className="chalklee-kind-scope">
    <div className="chalklee-kind-scope-switch" role="radiogroup" aria-label="改哪些">
      <button type="button" role="radio" aria-checked={!alone} onClick={() => onAlone(false)}>全部{name}</button>
      <button type="button" role="radio" aria-checked={alone} onClick={() => onAlone(true)}>{one}</button>
    </div>
    {alone && changed ? <div className="chalklee-property-card">
      <button type="button" className="chalklee-property-row chalklee-property-link" onClick={onRestore}>
        <Undo2 size={16} strokeWidth={1.75} aria-hidden="true" /><span>{words.restore}</span>
      </button>
      <button type="button" className="chalklee-property-row chalklee-property-link" onClick={onForAll}>
        <CheckCheck size={16} strokeWidth={1.75} aria-hidden="true" /><span>{words.spread}</span>
      </button>
    </div> : null}
  </div>;
}
