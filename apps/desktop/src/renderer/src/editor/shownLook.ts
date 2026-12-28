import { CHALKLEE_STANDARD_APPEARANCE } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { useEffect, useState } from "react";

/**
 * How the paper draws a kind now, read from the first place of it: what a style leaves to the template or to the
 * application (a heading's bold, a template's colour) shows here, so a control says what the teacher sees, not only
 * what was set.
 */
export type ChalkLeeShownLook = {
  sizePt: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: string;
  /** The colour it is drawn on; null on the bare paper. */
  background: string | null;
  align: string;
  lineHeight: number | null;
  families: string[];
  /** Whether its faces are its own, not the page's. */
  facesApart: boolean;
};

/** The browser gives a line's height in whole parts of a pixel: one a hair off the standard height is the standard one. */
const shownLineHeight = (ratio: number) => {
  const standard = CHALKLEE_STANDARD_APPEARANCE.body.lineHeight;
  return Math.abs(ratio - standard) < .008 ? standard : Math.round(ratio * 100) / 100;
};

/** The colour a box is filled with, the first of a gradient; null for none, or one only its words are cut from. */
function fillOf(style: CSSStyleDeclaration): string | null {
  if (style.backgroundClip === "text") return null;
  const seen = (color: string | undefined) => color && color !== "transparent" && !/^rgba\(.*,\s*0\)$/.test(color) ? color : null;
  return seen(style.backgroundColor) ?? (/gradient\(/.test(style.backgroundImage ?? "") ? (style.backgroundImage.match(/rgba?\([^)]*\)/g) ?? []).map(seen).find(Boolean) ?? null : null);
}

export function chalkLeeShownLookOf(element: Element | null, pseudo?: "::before"): ChalkLeeShownLook | null {
  if (!(element instanceof HTMLElement)) return null;
  const style = getComputedStyle(element, pseudo);
  // A heading drawn on a tag of its own shows the tag's words and fill.
  const words = pseudo ? null : element.querySelector(":scope > .chalklee-heading-text");
  const tag = words instanceof HTMLElement ? getComputedStyle(words) : null;
  const px = parseFloat(style.fontSize), line = parseFloat(style.lineHeight);
  return {
    sizePt: Math.round(px * .75 * 2) / 2,
    bold: Number(style.fontWeight) >= 600,
    italic: style.fontStyle === "italic",
    underline: style.textDecorationLine.includes("underline"),
    color: (tag ?? style).color,
    background: (tag ? fillOf(tag) : null) ?? fillOf(style),
    align: style.textAlign === "start" ? "left" : style.textAlign === "end" ? "right" : style.textAlign,
    lineHeight: Number.isFinite(line) && px ? shownLineHeight(line / px) : null,
    families: style.fontFamily.split(",").map(family => family.trim().replace(/^["']|["']$/g, "")).filter(Boolean),
    facesApart: ((page: Element | null) => page !== null && getComputedStyle(page).fontFamily !== style.fontFamily)(element.closest(".chalklee-editor-content"))
  };
}

/** The shown look of the kind a selector finds on the paper, read again after every change, as the sheet lands a render later. */
export function useChalkLeeShownLook(editor: Editor, selector: string | null, pseudo?: "::before"): ChalkLeeShownLook | null {
  const [shown, setShown] = useState<ChalkLeeShownLook | null>(null);
  useEffect(() => {
    if (!selector || editor.isDestroyed) { setShown(null); return; }
    // Read after the sheet lands, a frame later; where there are no frames (a test), on the next turn.
    const later = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (run: () => void) => setTimeout(run, 0) as unknown as number;
    const cancel = typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : (id: number) => clearTimeout(id);
    let frame = 0;
    const read = () => {
      cancel(frame);
      frame = later(() => {
        let element: Element | null = null;
        try { element = editor.view.dom.querySelector(selector); } catch { element = null; }
        setShown(chalkLeeShownLookOf(element, pseudo));
      });
    };
    read();
    editor.on("transaction", read);
    return () => { cancel(frame); editor.off("transaction", read); };
  }, [editor, selector, pseudo]);
  return shown;
}
