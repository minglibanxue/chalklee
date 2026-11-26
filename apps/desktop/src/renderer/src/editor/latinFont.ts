import { useSyncExternalStore } from "react";
import { CHALKLEE_STANDARD_APPEARANCE, type ChalkLeeDocument } from "@chalklee/format";

/**
 * The face of letters and digits in documents that keep the standard fonts. It is the teacher's own
 * preference on this computer and is not saved in files, so documents that never chose fonts follow it,
 * old ones included. A document that set its own fonts keeps them.
 */
export type ChalkLeeLatinFont = "times" | "computer-modern";

export const LATIN_FONT_OPTIONS: readonly { value: ChalkLeeLatinFont; label: string }[] = [
  { value: "times", label: "Times New Roman" },
  { value: "computer-modern", label: "Computer Modern" }
];

const STORAGE_KEY = "chalklee.document.latinFont";
/** Computer Modern Roman with its bold and text italic: the faces formulas use, shipped with the app. */
const COMPUTER_MODERN = "KaTeX_Main";
const STANDARD_FONTS = CHALKLEE_STANDARD_APPEARANCE.body.fontFamilies;

const listeners = new Set<() => void>();
let current = stored();

function stored(): ChalkLeeLatinFont {
  try { return localStorage.getItem(STORAGE_KEY) === "computer-modern" ? "computer-modern" : "times"; }
  catch { return "times"; }
}

function changed(value: ChalkLeeLatinFont) {
  if (value === current) return;
  current = value;
  listeners.forEach(listener => listener());
}

// Print and preview windows read the choice when they open; the main window hears a change made elsewhere.
if (typeof window !== "undefined") window.addEventListener("storage", event => { if (event.key === STORAGE_KEY) changed(stored()); });

export function chalkLeeLatinFont(): ChalkLeeLatinFont {
  return current;
}

export function setChalkLeeLatinFont(value: ChalkLeeLatinFont) {
  try { localStorage.setItem(STORAGE_KEY, value); } catch { /* Kept for this session only. */ }
  changed(value);
}

export function useChalkLeeLatinFont(): ChalkLeeLatinFont {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => listeners.delete(listener); }, chalkLeeLatinFont);
}

/** The fonts a text is shown in: the standard ones take the chosen Latin face, a document's own stay as they are. */
export function chalkLeeShownFontFamilies(fontFamilies: string[], latin: ChalkLeeLatinFont): string[] {
  if (latin !== "computer-modern" || fontFamilies.join("\n") !== STANDARD_FONTS.join("\n")) return fontFamilies;
  return STANDARD_FONTS.map(family => family === "Times New Roman" ? COMPUTER_MODERN : family);
}

/** The document as shown: its body fonts with the chosen Latin face. Only for display; never saved. */
export function chalkLeeShownDocument(document: ChalkLeeDocument, latin: ChalkLeeLatinFont): ChalkLeeDocument {
  const body = document.appearance.body;
  const fontFamilies = chalkLeeShownFontFamilies(body.fontFamilies, latin);
  return fontFamilies === body.fontFamilies ? document : { ...document, appearance: { ...document.appearance, body: { ...body, fontFamilies } } };
}

/** Words inside a formula (`\text{cm}`) take Computer Modern with the text around them; otherwise they stay in Times. */
export function chalkLeeFormulaTextFont(fontFamilies: string[]): string | undefined {
  return fontFamilies[0] === COMPUTER_MODERN ? COMPUTER_MODERN : undefined;
}
