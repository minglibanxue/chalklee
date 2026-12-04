import { useState } from "react";

/**
 * The caption under a picture or drawing. There is no control to add one; one it already has is changed where it is
 * printed while its picture is selected, and emptied, it goes once the field is left. The outer element keeps the class
 * and attribute a document's styles name, so the field inside takes on their look.
 */
export function ChalkLeeCaption({ as: Tag, caption, editable, onChange, onDone }: {
  as: "span" | "figcaption"; caption: unknown; editable: boolean; onChange(caption: string | null): void; onDone(): void;
}) {
  const [editing, setEditing] = useState(false);
  const text = typeof caption === "string" ? caption : "";
  if (!text && !editing) return null;
  return <Tag className="chalklee-image-caption" data-chalklee-image-caption="">
    {editable || editing
      ? <input className="chalklee-caption-input" value={text} aria-label="图注" spellCheck={false}
        onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}
        onChange={event => onChange(event.target.value || null)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.key !== "Enter" && event.key !== "Escape") return;
          event.preventDefault();
          event.currentTarget.blur();
          onDone();
        }} />
      : text}
  </Tag>;
}
