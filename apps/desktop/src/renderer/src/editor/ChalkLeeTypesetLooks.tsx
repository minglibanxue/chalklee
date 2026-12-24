import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { CHALKLEE_BUILTIN_LAYOUTS, CHALKLEE_NO_LAYOUT, chalkLeeTemplateCalled, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeLookSwatch, chalkLeePalettesForTemplate } from "../../../shared/document/palettes";
import { ChalkLeeLookSheet, useChalkLeeTemplateLibrary, useLookHover, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeeLookStrip } from "./ChalkLeeLookStrip";
import { ChalkLeePalettes } from "./ChalkLeePalettes";

/**
 * First in 排版: the template the paper is in, among those it could be in, and its colours. The whole of how a paper
 * looks is two clicks from here; everything after this section changes a part of it. The strip scrolls sideways and
 * keeps its order, so the templates stay where they were looked at; 全部 opens the page to keep and ask for one; a right
 * click does with one what its menu there does.
 * Once the paper looks other than its template, a row under them keeps that look: as a template of the teacher's own,
 * or written back into the one it came from when that one is theirs.
 */
export function ChalkLeeTypesetLooks({ looks, onOpenGallery }: { looks: ChalkLeeDocumentLooks; onOpenGallery(): void }) {
  const { saved, template, palette, shown, taken, changed, own, canSave, save, update, dialog, menu, contextMenu, renaming, renameField } = useChalkLeeTemplateLibrary(looks);
  const updatable = Boolean(template && own && (changed || palette));
  const takenRef = useRef<ChalkLeeLayout | undefined>(undefined);
  takenRef.current = taken;
  const { preview, previewPalette, applyPalette } = looks;
  useEffect(() => () => preview(null), [preview]);
  const hover = useLookHover(useCallback((layout: ChalkLeeLayout | null) => preview(layout, takenRef.current), [preview]));
  const tiles = useMemo(() => [...[...(saved ?? [])].reverse(), ...CHALKLEE_BUILTIN_LAYOUTS].map(layout => ({ layout, look: shown(layout) })), [saved, shown]);
  const native = useMemo(() => template ? chalkLeeLookSwatch(template) : null, [template]);
  const current = useMemo(() => chalkLeeLookSwatch(looks.own), [looks.own]);
  return <section className="chalklee-property-group chalklee-typeset-looks" aria-label="模板">
    <header>
      <span>模板</span>
      <button type="button" className="chalklee-property-action" onClick={onOpenGallery}>全部<ChevronRight size={13} aria-hidden="true" /></button>
    </header>
    <div className="chalklee-property-card">
      {/* The one the paper is in shows when 排版 opens, and when another is taken elsewhere. */}
      <ChalkLeeLookStrip label="模板" current={`${template?.name ?? ""}|${saved?.length ?? 0}`}>
        {tiles.map(({ layout, look }) => {
          const current = layout === template, key = `${CHALKLEE_BUILTIN_LAYOUTS.includes(layout) ? "builtin" : "mine"}-${layout.name}`;
          if (renaming === layout) return <div key={key} className="chalklee-look-tile" data-current={current || undefined}>
            <ChalkLeeLookSheet layout={look} body={looks.bodyFor(look, taken)} />
            {renameField(layout)}
          </div>;
          return <button key={key} type="button" className="chalklee-look-tile" aria-pressed={current}
            title={current && changed ? `${layout.name}（已修改，点击恢复原样）` : layout.name}
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => hover.enter(look)} onMouseLeave={hover.leave}
            onFocus={event => { if (event.currentTarget.matches(":focus-visible")) hover.enter(look); }} onBlur={hover.leave}
            onClick={() => { hover.cancel(); looks.apply(look, taken); }}
            onContextMenu={contextMenu(layout)}>
            <ChalkLeeLookSheet layout={look} body={looks.bodyFor(look, taken)} />
            <small>{layout.name}</small>
          </button>;
        })}
      </ChalkLeeLookStrip>
      {looks.coloured ? <ChalkLeePalettes palette={palette} palettes={chalkLeePalettesForTemplate(template?.name)} native={native} current={current}
        onPreview={chosen => previewPalette(chosen, template)} onPick={chosen => applyPalette(chosen, template)} /> : null}
      {canSave ? <div className="chalklee-property-row chalklee-typeset-look-keep">
        <span>{template && template.name !== CHALKLEE_NO_LAYOUT && (changed || palette) ? `${chalkLeeTemplateCalled(template.name)}${changed ? "已修改" : "换了配色"}` : "当前样子"}</span>
        {updatable ? <button type="button" className="chalklee-property-action" title={`把“${template!.name}”更新为现在的样子`} onClick={() => void update(template!)}>更新模板</button> : null}
        <button type="button" className="chalklee-property-action" title="把现在的样子存为我的模板，任何文档都能用" onClick={save}>{updatable ? "存为新模板" : "存为模板"}</button>
      </div> : null}
    </div>
    {menu}
    {dialog}
  </section>;
}
