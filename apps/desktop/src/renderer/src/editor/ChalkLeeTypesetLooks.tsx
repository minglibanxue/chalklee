import { ChevronRight } from "lucide-react";
import { useMemo, type Ref } from "react";
import { CHALKLEE_NO_LAYOUT, chalkLeeTemplateCalled } from "../../../shared/document/layouts";
import { chalkLeeLookSwatch, chalkLeePalettesForTemplate } from "../../../shared/document/palettes";
import { ChalkLeeLookSheet, useChalkLeeTemplateLibrary, type ChalkLeeDocumentLooks } from "./ChalkLeeLayoutGallery";
import { ChalkLeePalettes } from "./ChalkLeePalettes";

/** Show the current paper on the way into the full template gallery. */
export function ChalkLeeTypesetLooks({ looks, buttonRef, onOpenGallery }: { looks: ChalkLeeDocumentLooks; buttonRef?: Ref<HTMLButtonElement>; onOpenGallery(): void }) {
  const { template, palette, taken, changed, own, canSave, save, update, dialog } = useChalkLeeTemplateLibrary(looks);
  const updatable = Boolean(template && own && (changed || palette));
  const { previewPalette, applyPalette } = looks;
  const native = useMemo(() => template ? chalkLeeLookSwatch(template) : null, [template]);
  const current = useMemo(() => chalkLeeLookSwatch(looks.own), [looks.own]);
  return <>
    <button ref={buttonRef} type="button" className="chalklee-property-row chalklee-property-link chalklee-template-entry" onClick={onOpenGallery}>
      <ChalkLeeLookSheet layout={looks.own} body={looks.bodyFor(looks.own, taken)} />
      <span>模板</span>
      <small>{template?.name ?? looks.current ?? "自定义"}</small>
      <ChevronRight size={14} aria-hidden="true" />
    </button>
    {looks.coloured ? <ChalkLeePalettes palette={palette} palettes={chalkLeePalettesForTemplate(template?.name)} native={native} current={current}
      onPreview={chosen => previewPalette(chosen, template)} onPick={chosen => applyPalette(chosen, template)} /> : null}
    {canSave ? <div className="chalklee-property-row chalklee-typeset-look-keep">
      <span>{template && template.name !== CHALKLEE_NO_LAYOUT && (changed || palette) ? `${chalkLeeTemplateCalled(template.name)}${changed ? "已修改" : "换了配色"}` : "当前样子"}</span>
      {updatable ? <button type="button" className="chalklee-property-action" title={`把“${template!.name}”更新为现在的样子`} onClick={() => void update(template!)}>更新模板</button> : null}
      <button type="button" className="chalklee-property-action" title="把现在的样子存为我的模板，任何文档都能用" onClick={save}>{updatable ? "存为新模板" : "存为模板"}</button>
    </div> : null}
    {dialog}
  </>;
}
