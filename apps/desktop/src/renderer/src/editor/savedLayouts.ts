import { useCallback, useEffect, useState } from "react";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../../shared/document/builtinLayouts";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeePaletteOf, chalkLeeTemplateInPalette, type ChalkLeePalette } from "../../../shared/document/palettes";
import { CHALKLEE_LAYOUT_SAVED_EVENT } from "./layoutSampleTab";

/** The teacher's templates changed here, for every list of them open: the new list goes with it. */
const CHANGED = "chalklee:saved-layouts";

/** 我的模板, read once and again whenever one is saved, renamed or deleted; null until read, or where they cannot be. */
export function useChalkLeeSavedLayouts(on = true) {
  const [saved, setSaved] = useState<ChalkLeeLayout[] | null>(null);
  useEffect(() => {
    if (!on) return;
    let current = true;
    const refresh = () => {
      window.chalkLee?.listLayouts?.().then(items => { if (current) setSaved(items); }).catch(() => { if (current) setSaved(null); });
    };
    const changed = (event: Event) => { const items = (event as CustomEvent<ChalkLeeLayout[]>).detail; if (items) setSaved(items); };
    refresh();
    window.addEventListener(CHALKLEE_LAYOUT_SAVED_EVENT, refresh);
    window.addEventListener(CHANGED, changed);
    return () => {
      current = false;
      window.removeEventListener(CHALKLEE_LAYOUT_SAVED_EVENT, refresh);
      window.removeEventListener(CHANGED, changed);
    };
  }, [on]);
  const change = useCallback((items: ChalkLeeLayout[]) => { window.dispatchEvent(new CustomEvent(CHANGED, { detail: items })); }, []);
  return [saved, change] as const;
}

/** The template a document says it is in, the teacher's own before a built-in one of the name. */
export const chalkLeeTemplateNamed = (name: string | null, saved: readonly ChalkLeeLayout[] | null): ChalkLeeLayout | undefined =>
  name ? (saved ?? []).find(layout => layout.name === name) ?? CHALKLEE_BUILTIN_LAYOUTS.find(layout => layout.name === name) : undefined;

/**
 * Colours chosen over the template's are not a change to it: every template shows in them, and taking one keeps them.
 * A template saved in a palette has that one for its own, and then none is chosen over it.
 */
export const chalkLeePaletteOver = (template: ChalkLeeLayout | undefined, palette: ChalkLeePalette | null) =>
  template && palette && chalkLeePaletteOf(template.design?.css)?.id === palette.id ? null : palette;

/** The template the document is in, in the document's colours. */
export const chalkLeeTakenTemplate = (name: string | null, saved: readonly ChalkLeeLayout[] | null, palette: ChalkLeePalette | null): ChalkLeeLayout | undefined => {
  const template = chalkLeeTemplateNamed(name, saved);
  return template && chalkLeeTemplateInPalette(template, chalkLeePaletteOver(template, palette));
};
