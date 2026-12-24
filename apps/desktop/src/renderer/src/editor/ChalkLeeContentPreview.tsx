import { Fragment } from "react";
import type { chalkLeeContentPreviewParts } from "./extensions/authoringShared";
import { renderChalkLeeMathMarkup } from "./mathMarkup";

/** One line of an option, answer or analysis, its formulas drawn as on the paper; cut short where the row ends. */
export function ChalkLeeContentPreview({ parts, empty }: { parts: ReturnType<typeof chalkLeeContentPreviewParts>; empty: string }) {
  if (!parts.length) return <span className="chalklee-content-preview" data-empty="">{empty}</span>;
  return <span className="chalklee-content-preview" title={parts.some(part => part.latex) ? undefined : parts.map(part => part.text).join("")}>
    {parts.map((part, index) => {
      if (!part.latex) return <Fragment key={index}>{part.text}</Fragment>;
      let markup = "";
      try { markup = renderChalkLeeMathMarkup(part.text, "inline-math"); } catch { /* shown as written */ }
      return markup
        ? <span key={index} className="chalklee-content-preview-math" role="math" aria-label={part.text}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: markup }} /></span>
        : <Fragment key={index}>{part.text}</Fragment>;
    })}
  </span>;
}
