import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { CHALKLEE_BUILTIN_LAYOUTS, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeLookSwatch } from "../../../shared/document/palettes";
import { ChalkLeeLookSheet, useChalkLeeTemplateLibrary, useLookHover, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeePalettes } from "./ChalkLeePalettes";

/**
 * First in 排版: the template the paper is in, among those it could be in, and its colours. The whole of how a paper
 * looks is two clicks from here; everything after this section changes a part of it. The strip scrolls sideways and
 * keeps its order, so the templates stay where they were looked at; 全部 opens the page to keep, edit and ask for one.
 * Once the paper looks other than its template, a row under them keeps that look: as a template of the teacher's own,
 * or written back into the one it came from when that one is theirs.
 */
export function ChalkLeeTypesetLooks({ looks, onOpenGallery }: { looks: ChalkLeeDocumentLooks; onOpenGallery(): void }) {
  const { saved, template, palette, shown, taken, changed, own, canSave, save, update, dialog } = useChalkLeeTemplateLibrary(looks);
  const updatable = Boolean(template && own && (changed || palette));
  const takenRef = useRef<ChalkLeeLayout | undefined>(undefined);
  takenRef.current = taken;
  const { preview, previewPalette, applyPalette } = looks;
  useEffect(() => () => preview(null), [preview]);
  const hover = useLookHover(useCallback((layout: ChalkLeeLayout | null) => preview(layout, takenRef.current), [preview]));
  const tiles = useMemo(() => [...[...(saved ?? [])].reverse(), ...CHALKLEE_BUILTIN_LAYOUTS].map(layout => ({ layout, look: shown(layout) })), [saved, shown]);
  // The one the paper is in shows when 排版 opens, and when another is taken elsewhere; the strip moves no further than that.
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const row = strip.current, tile = row?.querySelector<HTMLElement>("[aria-pressed='true']");
    if (!row || !tile) return;
    const left = tile.offsetLeft, right = left + tile.offsetWidth;
    if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) row.scrollLeft = Math.max(0, left - (row.clientWidth - tile.offsetWidth) / 2);
  }, [template, saved]);
  const native = useMemo(() => template ? chalkLeeLookSwatch(template) : null, [template]);
  return <section className="chalklee-property-group chalklee-typeset-looks" aria-label="模板">
    <header>
      <span>模板</span>
      <button type="button" className="chalklee-property-action" onClick={onOpenGallery}>全部<ChevronRight size={13} aria-hidden="true" /></button>
    </header>
    <div className="chalklee-property-card">
      <div ref={strip} className="chalklee-look-strip">
        {tiles.map(({ layout, look }) => {
          const current = layout === template;
          return <button key={`${CHALKLEE_BUILTIN_LAYOUTS.includes(layout) ? "builtin" : "mine"}-${layout.name}`} type="button" className="chalklee-look-tile" aria-pressed={current}
            title={current && changed ? `${layout.name}（已修改，点击恢复原样）` : layout.name}
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => hover.enter(look)} onMouseLeave={hover.leave}
            onFocus={event => { if (event.currentTarget.matches(":focus-visible")) hover.enter(look); }} onBlur={hover.leave}
            onClick={() => { hover.cancel(); looks.apply(look, taken); }}>
            <ChalkLeeLookSheet layout={look} body={looks.bodyFor(look, taken)} />
            <small>{layout.name}</small>
          </button>;
        })}
      </div>
      {looks.coloured ? <ChalkLeePalettes palette={palette} native={native}
        onPreview={chosen => previewPalette(chosen, template)} onPick={chosen => applyPalette(chosen, template)} /> : null}
      {canSave ? <div className="chalklee-property-row chalklee-typeset-look-keep">
        <span>{template && changed ? `${template.name}已修改` : "当前样子"}</span>
        {updatable ? <button type="button" className="chalklee-property-action" title={`把“${template!.name}”更新为现在的样子`} onClick={() => void update(template!)}>更新模板</button> : null}
        <button type="button" className="chalklee-property-action" title="把现在的样子存为我的模板，任何文档都能用" onClick={save}>{updatable ? "存为新模板" : "存为模板"}</button>
      </div> : null}
    </div>
    {dialog}
  </section>;
}
