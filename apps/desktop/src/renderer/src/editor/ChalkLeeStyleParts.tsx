import { createContext, useContext, type ReactNode } from "react";

/** The settings of a kind that are no longer as its template's style has them, by the title each has on the page. */
export const ChalkLeeChangedParts = createContext<ReadonlySet<string> | null>(null);

/**
 * The heading of such settings, saying 已改 where they are, after `detail`, what it always says; `children`, what it
 * offers where they are no part of a style.
 */
export function ChalkLeePartHeader({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  const changed = useContext(ChalkLeeChangedParts);
  const said = [detail, changed?.has(title) ? "已改" : null].filter(Boolean).join("，");
  return <header><strong>{title}</strong>{said ? <span>{said}</span> : null}{changed ? null : children}</header>;
}

/**
 * 分项调整: on the page of a kind drawn in one of the template's styles, under those styles, what the style is made of —
 * 外框, 题号, 文字 — in one card, so each reads as a part of the style and not as another choice beside it. A part changed
 * since says so, and `restore` has them all back as the style has them.
 */
export function ChalkLeeStyleParts({ changed = null, restore, children }: {
  changed?: ReadonlySet<string> | null;
  restore?: { name: string; onRestore(): void } | null;
  children: ReactNode;
}) {
  return <section className="chalklee-inspector-section" aria-label="分项调整">
    <header>
      <strong>分项调整</strong>
      {restore ? <button type="button" className="chalklee-property-action" onClick={restore.onRestore}>恢复成{restore.name}</button> : null}
    </header>
    <div className="chalklee-style-parts"><ChalkLeeChangedParts.Provider value={changed}>{children}</ChalkLeeChangedParts.Provider></div>
  </section>;
}
