import { Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { CHALKLEE_BOX_KEYWORD_LIMIT, CHALKLEE_BOX_KEYWORD_MAX_LENGTH } from "../../../shared/document/blockKinds";
import { parseTemplateBoxKeywords } from "./templateBoxes";

/**
 * 适用于: the names a template's style is for. A document's kind whose name is one of them, or holds one, takes the
 * style when the template is applied or the kind is added. Without `words` the style is what every other name takes.
 */
export function ChalkLeeKindFits({ name, words, onChange }: {
  /** The style's own name, which it is always for; none for one named only by its place (二类). */
  name?: string;
  words: readonly string[] | null;
  onChange?(words: readonly string[]): void;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (adding) input.current?.focus(); }, [adding]);
  const commit = () => {
    const added = parseTemplateBoxKeywords(draft);
    setDraft("");
    setAdding(false);
    if (words && added.length) onChange?.([...words, ...added]);
  };
  return <section className="chalklee-inspector-section" aria-label="适用于">
    <header><strong>适用于</strong></header>
    <div className="chalklee-property-card">
      {words === null ? <p className="chalklee-template-box-rule">其他名称</p> : <div className="chalklee-template-box-keywords">
        <div className="chalklee-template-box-keyword-list">
          {name && !words.includes(name) ? <span className="chalklee-template-box-keyword-chip is-own"><span>{name}</span></span> : null}
          {words.map(word => <span key={word} className="chalklee-template-box-keyword-chip">
            <span>{word}</span>
            {onChange ? <button type="button" aria-label={`不再适用于“${word}”`} title="移除" onClick={() => onChange(words.filter(item => item !== word))}>
              <X size={11} aria-hidden="true" />
            </button> : null}
          </span>)}
          {onChange && words.length < CHALKLEE_BOX_KEYWORD_LIMIT ? adding
            ? <input ref={input} className="chalklee-template-box-keyword-input" value={draft} maxLength={CHALKLEE_BOX_KEYWORD_MAX_LENGTH * 3}
                aria-label="适用的名称" placeholder="如：总结" onChange={event => setDraft(event.target.value)} onBlur={commit}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter") { event.preventDefault(); commit(); }
                  else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDraft(""); setAdding(false); }
                }} />
            : <button type="button" className="chalklee-template-box-keyword-add" title="名称里含这个词的都用这个样式" onClick={() => setAdding(true)}>
                <Plus size={11} aria-hidden="true" />添加
              </button> : null}
        </div>
      </div>}
    </div>
  </section>;
}
