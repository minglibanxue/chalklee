import {
  CHALKLEE_STANDARD_APPEARANCE, compileChalkLeeDesign, chalkLeeHeaderFooter, chalkLeePageDecorationPicture, chalkLeePageDecorationShows, chalkLeePageSize, chalkLeeRunningGapPt,
  chalkLeeRunningLineVisible, chalkLeeRunningLook, type ChalkLeeBoxStyle, type ChalkLeeRunningValues, type ChalkLeeTextAppearance
} from "@chalklee/format";
import { CopyPlus, Ellipsis, FilePlus2, PencilLine, PencilRuler, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { chalkLeePaperFontStyle, quoteCssFontFamily } from "../../../shared/document/bodyFonts";
import { CHALKLEE_BUILTIN_LAYOUT_GROUPS, CHALKLEE_BUILTIN_LAYOUTS, CHALKLEE_NO_LAYOUT, chalkLeeBuiltinLayoutGroup, chalkLeeLayoutBoxStyle, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeVisiblePaperLayout } from "../../../shared/document/paperMarks";
import { chalkLeePaletteOver, chalkLeeTemplateNamed, useChalkLeeSavedLayouts } from "./savedLayouts";
import { chalkLeeLookSwatch, chalkLeePalettesForTemplate, chalkLeeTemplateInPalette, type ChalkLeePalette } from "../../../shared/document/palettes";
import { AppContextMenu } from "../ui/AppContextMenu";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { chalkLeeQuestionNumberPaperAttributes } from "./autoNumbers";
import { chalkLeeBoxStylesCss } from "./boxStyles";
import { chalkLeeRunningFontFamilies } from "./ChalkLeeRunningLines";
import { chalkLeeBoxStyleAppearance } from "./layoutAppearance";
import { CHALKLEE_LAYOUT_SAVED_EVENT } from "./layoutSampleTab";
import { ChalkLeeSaveTemplateDialog } from "./ChalkLeeSaveTemplate";
import { ChalkLeePalettes } from "./ChalkLeePalettes";
import { chalkLeeHeadingLevelsNumberedApart, chalkLeeHeadingNumberMark } from "./headingNumberSplit";

/** What document properties need to offer the document's whole look. */
export interface ChalkLeeDocumentLooks {
  /** The layout the document is in, by name; null when it is a look of its own. */
  current: string | null;
  /** This document's look as a layout, as its colours and thumbnail show it. */
  own: ChalkLeeLayout;
  /** The same as it is this moment, to be kept as a template: which kinds are drawn in which of its styles included. */
  kept(): ChalkLeeLayout;
  /** The body text, so thumbnails use the paper's fonts. */
  body: ChalkLeeTextAppearance;
  /** The body text the document would have in a layout, left from `previous`, as shown. */
  bodyFor(layout: ChalkLeeLayout, previous?: ChalkLeeLayout): ChalkLeeTextAppearance;
  /** `previous` is the layout the document is in, whose body text it leaves (see `chalkLeeLayoutAppliedBody`). */
  preview(layout: ChalkLeeLayout | null, previous?: ChalkLeeLayout): void;
  apply(layout: ChalkLeeLayout, previous?: ChalkLeeLayout): void;
  /** The colours chosen for the document over its template's; null for the template's own. */
  palette: ChalkLeePalette | null;
  /** Whether the look has colours to change: 无 has none. */
  coloured: boolean;
  /** Shows the document in other colours, its template's own (`null`), or as it is (`undefined`). */
  previewPalette(palette: ChalkLeePalette | null | undefined, template?: ChalkLeeLayout): void;
  applyPalette(palette: ChalkLeePalette | null, template?: ChalkLeeLayout): void;
  /** Whether the document still looks the way the template makes it, not changed since it was taken. */
  looksLike(layout: ChalkLeeLayout): boolean;
  /** The document now goes by this template, whose look it is. */
  adopt(name: string): void;
  notice(text: string): void;
  askAssistant?(text: string): void;
  /** Opens a layout's sample paper, with every kind of content in it, to restyle and save back. */
  editSample?(layout: ChalkLeeLayout, builtIn: boolean): void;
  /** Opens a blank sample paper to design and save a brand-new template. */
  createSample?(): void;
  /** The look with the document's words in it, for a template new documents start from. */
  withContent?(): ChalkLeeLayout;
  /** Starts a new ChalkLee beside this document in a template, its name entered in the tree. */
  newDocument?(layout: ChalkLeeLayout): void;
}

const NAME_LIMIT = 40;

/**
 * Pointing shows a look on the whole paper, which lays the document out again: a short pause lets the pointer cross
 * the grid without the paper changing under every thumbnail on the way, and moving between two never flashes back.
 */
export function useLookHover<T>(show: (value: T | null) => void) {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return useMemo(() => {
    const later = (value: T | null) => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => show(value), 100); };
    return { enter: (value: T) => later(value), leave: () => later(null), cancel: () => { window.clearTimeout(timer.current); show(null); } };
  }, [show]);
}

/** A box of the thumbnail page, drawn with the paper's own markup and its style's CSS name. */
function SheetBox({ styleKey, title, style, lines }: { styleKey: string; title: string; style: ChalkLeeBoxStyle; lines: string[] }) {
  const { runtimeStyle, runtimeFrame } = chalkLeeBoxStyleAppearance(style);
  return (
    <section className="chalklee-box" data-chalklee-box="" data-box-style={styleKey}
      data-question-frame={runtimeFrame?.labelPosition ?? "top-left"} data-frame-design={runtimeFrame?.design} style={runtimeStyle ?? undefined}>
      <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" />
      <span className="chalklee-question-frame-label" data-chalklee-frame-label="" data-label-style={runtimeFrame?.labelStyle ?? "plain"}>
        <span className="chalklee-question-frame-label-text">{title}</span>
      </span>
      <div className="chalklee-box-content">{lines.map(line => <p key={line}>{line}</p>)}</div>
    </section>
  );
}

/**
 * The top of a page in a layout, in miniature: header, title, a box, a section heading and a question, written in
 * the paper's own markup with the layout's CSS, so the thumbnail looks the way the paper will.
 */
/** A heading's typed number in a thumbnail, with the mark it ends in a part of its own, as the paper draws them. */
export function ChalkLeeThumbNumber({ text }: { text?: string }) {
  if (!text) return null;
  const mark = chalkLeeHeadingNumberMark(text, { from: 0, to: text.length });
  return <span className="chalklee-heading-number" data-chalklee-heading-number="">{mark ? <>{text.slice(0, mark.from)}<span className="chalklee-heading-number-mark">{text.slice(mark.from)}</span></> : text}</span>;
}

export function ChalkLeeLookSheet({ layout: source, body, title = "二次根式的加减" }: { layout: ChalkLeeLayout; body: ChalkLeeTextAppearance; title?: string }) {
  const layout = useMemo(() => chalkLeeVisiblePaperLayout(source), [source]);
  const scope = `look-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const css = useMemo(() => {
    const root = `[data-chalklee-design="${scope}"] .chalklee-editor-content`;
    const goal = chalkLeeLayoutBoxStyle(layout, "学习目标"), note = chalkLeeLayoutBoxStyle(layout, "注意");
    let design = "";
    try { design = layout.design?.css ? compileChalkLeeDesign(layout.design.css, scope, { keepControls: false }) : ""; } catch { design = ""; }
    return { design, boxes: chalkLeeBoxStylesCss({ "look-goal": goal, "look-note": note }, root, { keepControls: false }), goal, note };
  }, [layout, scope]);
  const headerFooter = chalkLeeHeaderFooter({ headerFooter: layout.headerFooter });
  const header = chalkLeeRunningLineVisible(headerFooter.header) ? chalkLeeRunningLook(headerFooter, headerFooter.header) : null;
  const numbers = chalkLeeQuestionNumberPaperAttributes(layout.questionNumbering);
  // The fields as the first page would fill them, the headings being the thumbnail's own.
  const values = useMemo<ChalkLeeRunningValues>(() => ({ title, page: 1, pages: 1, chapter: title, section: "一、知识梳理" }), [title]);
  const words = (text?: string) => text?.replace(/\{(title|page|pages|chapter|section)\}/g, (_, field: keyof ChalkLeeRunningValues) => String(values[field] ?? ""));
  const ruleWidth = header?.rule ? Math.max(.75, header.rule.widthPt) : 0;
  // Page decorations as the paper draws them, and the margins they were drawn around, in proportion to the page.
  const decorated = useMemo(() => {
    const shown = (layout.pageDecorations ?? []).filter(item => item.place === "page" && chalkLeePageDecorationShows(item, 1));
    if (!shown.length) return null;
    const paper = CHALKLEE_STANDARD_APPEARANCE.page, sheet = chalkLeePageSize({ ...paper, ...layout.page }), m = { ...paper.marginsPt, ...layout.page?.marginsPt };
    const at = (pt: number) => `calc(${Math.round(pt / sheet.width * 1e4) / 100}cqw / var(--look-scale))`;
    return {
      picture: chalkLeePageDecorationPicture(shown, sheet, values),
      padding: `${at(m.top)} ${at(m.right)} 0 ${at(m.left)}`,
      header: { position: "absolute", top: at(m.top - chalkLeeRunningGapPt(m.top, layout.headerFooter?.header)), left: at(m.left), right: at(m.right), margin: 0, lineHeight: 1.35, transform: "translateY(-100%)" } satisfies React.CSSProperties
    };
  }, [layout.pageDecorations, layout.page, values]);
  const columns = layout.page?.columnCount && layout.page.columnCount >= 2 ? 2 : 1;
  const columnRule = layout.page?.columnRule;
  const wideRight = (layout.page?.marginsPt?.right ?? 0) >= 95;
  const headerLeft = words(headerFooter.header?.left || (!headerFooter.header?.outer ? headerFooter.header?.center : undefined));
  const headerRight = words(headerFooter.header?.right || headerFooter.header?.outer);
  const headerJustify = headerFooter.header?.center && !headerFooter.header.left && !headerFooter.header.right && !headerFooter.header.outer
    ? "center" : !headerLeft && headerRight ? "flex-end" : "space-between";
  const contentStyle: React.CSSProperties | undefined = columns >= 2 ? {
    columnCount: columns,
    columnGap: "18pt",
    columnRule: columnRule ? `${columnRule.widthPt ?? .6}pt ${columnRule.style} ${columnRule.color ?? "#bec2ca"}` : undefined
  } : undefined;
  return (
    <span className="chalklee-look-sheet-frame" aria-hidden="true">
      <style>{css.design}{css.boxes}</style>
      {decorated?.picture ? <img className="chalklee-look-sheet-decoration" src={decorated.picture} alt="" /> : null}
      <span className="chalklee-look-sheet chalklee-number-thumb" data-chalklee-design={scope} data-heading-apart={chalkLeeHeadingLevelsNumberedApart(layout.design?.css)}
        data-columns={columns > 1 ? columns : undefined} data-title-across={columns > 1 && layout.page?.titleAcrossColumns || undefined} data-wide-right={!decorated && wideRight || undefined} {...numbers.attributes}
        style={{ ...numbers.style, ...chalkLeePaperFontStyle(body.fontFamilies),
          fontSize: `${body.fontSizePt}pt`, lineHeight: body.lineHeight, color: body.color, padding: decorated?.padding } as React.CSSProperties}>
        {header ? <span className="chalklee-look-sheet-header" style={{
          fontFamily: chalkLeeRunningFontFamilies(headerFooter, body).map(quoteCssFontFamily).join(", "), color: header.color, fontSize: `${header.fontSizePt}pt`, fontWeight: header.fontWeight, letterSpacing: `${header.letterSpacingEm}em`,
          borderBottom: header.rule ? `${ruleWidth}pt ${header.rule.style} ${header.rule.color}` : undefined,
          justifyContent: headerJustify, paddingBottom: header.rule ? undefined : 0, ...decorated?.header
        }}>
          {headerLeft ? <span>{headerLeft}</span> : null}
          {headerRight ? <span>{headerRight}</span> : null}
        </span> : null}
        <span className="chalklee-editor-content chalklee-look-sheet-content" style={contentStyle}>
          <h1><span className="chalklee-heading-text">{title}</span></h1>
          <SheetBox styleKey="look-goal" title="学习目标" style={css.goal} lines={["会判断同类二次根式，掌握加减的一般步骤。", "能进行二次根式的混合运算。"]} />
          <h2><span className="chalklee-heading-text"><ChalkLeeThumbNumber text="一、" />知识梳理</span></h2>
          <p>几个二次根式化成最简二次根式以后，如果被开方数相同，这几个二次根式就叫做同类二次根式。合并时只合并系数。</p>
          <SheetBox styleKey="look-note" title="注意" style={css.note} lines={["先化简，再判断是否为同类二次根式。"]} />
          <h2><span className="chalklee-heading-text"><ChalkLeeThumbNumber text="二、" />典型例题</span></h2>
          <p className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}><span className="chalklee-question-number" />计算：先化简，再合并同类二次根式。</p>
          <p className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 2 } as React.CSSProperties}><span className="chalklee-question-number" />已知三角形的三边长，求它的周长。</p>
        </span>
      </span>
    </span>
  );
}

/** 存为模板 chosen for a document in the file tree: its naming dialog alone, whatever the panels beside the paper show. */
export function ChalkLeeSaveAsTemplate({ looks, onClose }: { looks: ChalkLeeDocumentLooks; onClose(): void }) {
  const { saved, save, dialog } = useChalkLeeTemplateLibrary(looks, onClose);
  const asked = useRef(false);
  useEffect(() => {
    // The teacher's templates are known by then, so the name suggested is not one of theirs.
    if (!saved || asked.current) return;
    asked.current = true;
    save();
  });
  return dialog;
}

type Tile = { layout: ChalkLeeLayout; saved: boolean };

/**
 * 模板, the first of the document's looks: its whole look — headings, boxes, question numbers, answers, header and
 * footer — chosen from the built-in templates and the teacher's own. Pointing shows it on the paper; choosing it is
 * one undoable step, the words staying as they are. A document changed since it took its template says so, and its
 * look can be kept as a new template or, for the teacher's own, written back into it.
 */
/**
 * The teacher's templates as the document sees them: which one it took and whether it was changed since, and keeping
 * its look as a new template or writing it back into its own. The gallery and 排版's toolbar both use it.
 */
export function useChalkLeeTemplateLibrary(looks: ChalkLeeDocumentLooks, onSaveClosed?: () => void) {
  const library = window.chalkLee;
  const [saved, setSaved] = useChalkLeeSavedLayouts();
  // 存为模板先起名字，可以连文档内容一起存：用它新建的文档从这些内容开始。
  const [saving, setSaving] = useState<{ layout: ChalkLeeLayout; withContent?: ChalkLeeLayout } | null>(null);
  const fail = (action: string) => (error: unknown) => looks.notice(`无法${action}：${error instanceof Error ? error.message : String(error)}`);
  const names = new Set([...CHALKLEE_BUILTIN_LAYOUTS, ...(saved ?? [])].map(layout => layout.name));
  // The template the document took, and whether it has been changed since: a heading or answer style, a frame.
  const template = useMemo(() => chalkLeeTemplateNamed(looks.current, saved), [looks.current, saved]);
  const palette = chalkLeePaletteOver(template, looks.palette);
  const taken = useMemo(() => template && chalkLeeTemplateInPalette(template, palette), [template, palette]);
  // Every template in the strip and gallery shows and applies in its own native colours; only the active template keeps
  // any palette chosen over it, so browsing templates stays WYSIWYG and switching templates resets to the new native palette.
  const shown = useCallback((layout: ChalkLeeLayout) => layout === template ? taken ?? layout : layout, [template, taken]);
  const changed = useMemo(() => Boolean(taken && !looks.looksLike(taken)), [taken, looks]);
  const own = Boolean(taken && (saved ?? []).some(layout => layout.name === taken.name));
  // A look not in the gallery as it is, or in other colours, can be kept for later papers.
  const canSave = Boolean(library && saved && (!taken || changed || palette && looks.coloured));
  const save = () => {
    const base = !looks.current || looks.current === CHALKLEE_NO_LAYOUT ? "我的模板" : taken ? `${looks.current} 副本` : looks.current;
    let name = base.slice(0, NAME_LIMIT);
    for (let index = 2; names.has(name); index++) name = `${base.slice(0, NAME_LIMIT - 4)}（${index}）`;
    const withContent = looks.withContent?.();
    setSaving({ layout: { ...looks.kept(), name }, ...(withContent ? { withContent: { ...withContent, name } } : {}) });
  };
  const savedAs = (name: string) => {
    setSaving(null);
    onSaveClosed?.();
    library?.listLayouts?.().then(setSaved).catch(() => undefined);
    looks.adopt(name);
    looks.notice(`已存为我的模板“${name}”`);
  };
  const update = (layout: ChalkLeeLayout) => {
    const kept = looks.kept();
    return library?.saveLayout({ ...kept, name: layout.name, ...(kept.design ? { design: { ...kept.design, name: layout.name } } : {}) })
      .then(items => { setSaved(items); looks.notice(`已把“${layout.name}”更新为这份文档的样子，用过它的其他文档在模板里再点一下就换上新样子`); })
      .catch(fail("更新"));
  };
  const dialog = saving ? <ChalkLeeSaveTemplateDialog layout={saving.layout} {...(saving.withContent ? { contentLayout: saving.withContent } : {})}
    onSaved={savedAs} onClose={() => { setSaving(null); onSaveClosed?.(); }} /> : null;
  // What can be done with one template, from the row in 排版 as from the gallery. The teacher's own can be edited, renamed
  // and deleted; a built-in one copied to edit, except 无, which has nothing to copy.
  const [menuAt, setMenuAt] = useState<{ layout: ChalkLeeLayout; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<ChalkLeeLayout | null>(null);
  const isOwn = (layout: ChalkLeeLayout) => Boolean(saved?.includes(layout));
  const hasMenu = (layout: ChalkLeeLayout) => isOwn(layout) || (Boolean(looks.editSample) || Boolean(looks.newDocument)) && layout.name !== CHALKLEE_NO_LAYOUT;
  const openMenu = (layout: ChalkLeeLayout, x: number, y: number) => setMenuAt({ layout, x, y });
  const contextMenu = (layout: ChalkLeeLayout) => hasMenu(layout)
    ? (event: ReactMouseEvent) => { event.preventDefault(); openMenu(layout, event.clientX, event.clientY); } : undefined;
  const rename = (layout: ChalkLeeLayout, next: string | null) => {
    setRenaming(null);
    if (next === null || !next.trim() || next.trim() === layout.name) return;
    library?.renameLayout(layout.name, next).then(items => {
      setSaved(items);
      // The document in this template keeps going by it under its new name, spaced as the library keeps names.
      if (looks.current === layout.name) looks.adopt(next.replace(/\s+/g, " ").trim());
    }).catch(fail("改名"));
  };
  const remove = (layout: ChalkLeeLayout) => library?.deleteLayout(layout.name)
    .then(items => {
      setSaved(items);
      looks.notice(`已从我的模板删除“${layout.name}”，用过它的文档不受影响`);
    }).catch(fail("删除"));
  const renameField = (layout: ChalkLeeLayout) => renaming === layout ? <input className="chalklee-box-style-rename" aria-label="模板名称" autoFocus defaultValue={layout.name} maxLength={NAME_LIMIT}
    onFocus={(event) => event.currentTarget.select()}
    onBlur={(event) => rename(layout, event.currentTarget.value)}
    onKeyDown={(event) => {
      if (event.key === "Enter") { event.preventDefault(); rename(layout, event.currentTarget.value); }
      else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); rename(layout, null); }
    }} /> : null;
  const menu = menuAt ? <AppContextMenu x={menuAt.x} y={menuAt.y} label={`${menuAt.layout.name}的操作`} onClose={() => setMenuAt(null)} items={[
    ...(looks.newDocument ? [{ value: "new", label: "用它新建文档", icon: <FilePlus2 size={14} />, onSelect: () => looks.newDocument?.(shown(menuAt.layout)) }] : []),
    ...(isOwn(menuAt.layout) && (changed || palette) && template === menuAt.layout ? [{ value: "update", label: "更新为当前样子", icon: <RefreshCw size={14} />,
      onSelect: () => void update(menuAt.layout) }] : []),
    // A built-in template stays the app's: editing it makes the teacher's own copy.
    ...(looks.editSample ? [isOwn(menuAt.layout)
      ? { value: "sample", label: "编辑", icon: <PencilRuler size={14} />, onSelect: () => looks.editSample?.(menuAt.layout, false) }
      : { value: "sample", label: "复制并编辑", icon: <CopyPlus size={14} />, onSelect: () => looks.editSample?.(shown(menuAt.layout), true) }] : []),
    ...(isOwn(menuAt.layout) ? [
      { value: "rename", label: "改名", icon: <PencilLine size={14} />, onSelect: () => setRenaming(menuAt.layout) },
      { value: "delete", label: "删除", icon: <Trash2 size={14} />, tone: "danger" as const, onSelect: () => void remove(menuAt.layout) }
    ] : [])
  ]} /> : null;
  return { saved, template, palette, shown, taken, changed, own, canSave, save, update, dialog, menu, hasMenu, openMenu, contextMenu, renaming, renameField };
}

export function ChalkLeeLayoutGallery({ looks }: { looks: ChalkLeeDocumentLooks }) {
  const { saved, template, palette, shown, taken, changed, canSave, save, dialog, menu, hasMenu, openMenu, contextMenu, renaming, renameField } = useChalkLeeTemplateLibrary(looks);
  // Nothing stays previewed once the gallery is gone.
  const preview = looks.preview;
  useEffect(() => () => preview(null), [preview]);
  const takenRef = useRef<ChalkLeeLayout | undefined>(undefined);
  const hover = useLookHover(useCallback((layout: ChalkLeeLayout | null) => preview(layout, takenRef.current), [preview]));
  takenRef.current = taken;

  const tiles = useMemo(() => new Map([...CHALKLEE_BUILTIN_LAYOUTS, ...(saved ?? [])].map(layout => [layout, shown(layout)])), [saved, shown]);
  const tile = ({ layout, saved: own }: Tile) => {
    const current = template === layout, look = tiles.get(layout) ?? layout;
    const edited = current && changed;
    return (
      <div key={`${own ? "mine" : "builtin"}-${layout.name}`} className="chalklee-box-style-thumb-cell chalklee-layout-thumb-cell">
        <button type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current}
          title={edited ? `${layout.name}（已修改，点击恢复原样）` : layout.name}
          onMouseEnter={() => hover.enter(look)} onMouseLeave={hover.leave}
          onFocus={() => hover.enter(look)} onBlur={hover.leave}
          onClick={() => { hover.cancel(); looks.apply(look, taken); }}
          onContextMenu={contextMenu(layout)}>
          <ChalkLeeLookSheet layout={look} body={looks.bodyFor(look, taken)} />
          {renaming === layout ? null : <small>{layout.name}
            {edited ? <span className="chalklee-layout-default-badge">已修改</span> : null}</small>}
        </button>
        {renameField(layout)}
        {hasMenu(layout) ? <button type="button" className="chalklee-box-style-thumb-more" aria-label={`${layout.name}的操作`} title="更多操作"
          onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); openMenu(layout, rect.left, rect.bottom + 2); }}>
          <Ellipsis size={12} />
        </button> : null}
      </div>
    );
  };
  const mine = [...(saved ?? [])].reverse();
  const native = useMemo(() => template ? chalkLeeLookSwatch(template) : null, [template]);
  const current = useMemo(() => chalkLeeLookSwatch(looks.own), [looks.own]);
  return (
    <div className="chalklee-layout-gallery">
      {looks.askAssistant ? <ChalkLeeStyleAsk scope="新模板" onAsk={wish => looks.askAssistant?.(`给这份文档设计一套模板：${wish}`)} /> : null}
      {/* Tailored palette swatches for the active template, plus custom primary/secondary pickers. */}
      {looks.coloured ? <div className="chalklee-property-card chalklee-layout-gallery-palettes">
        <ChalkLeePalettes palette={palette} palettes={chalkLeePalettesForTemplate(template?.name)} native={native} current={current}
          onPreview={chosen => looks.previewPalette(chosen, template)} onPick={chosen => looks.applyPalette(chosen, template)} />
      </div> : null}
      <div className="chalklee-box-style-gallery">
        {mine.length || canSave ? <div className="chalklee-box-style-group" role="group" aria-label="我的模板">
          <small>我的模板</small>
          <div className="chalklee-box-style-thumbs chalklee-layout-thumbs">
            {canSave ? <button type="button" className="chalklee-box-style-save chalklee-layout-thumb" title="把这份文档现在的样子存为我的模板，任何文档都能用" onClick={save}>
              <ChalkLeeLookSheet layout={looks.own} body={looks.body} />
              <span className="chalklee-box-style-save-badge" aria-hidden="true"><Plus size={11} strokeWidth={2.6} /></span>
              <small>存为模板</small>
            </button> : null}
            {mine.map(layout => tile({ layout, saved: true }))}
          </div>
        </div> : null}
        {CHALKLEE_BUILTIN_LAYOUT_GROUPS.map(group => {
          const items = CHALKLEE_BUILTIN_LAYOUTS.filter(layout => chalkLeeBuiltinLayoutGroup(layout.name) === group);
          return items.length ? <div key={group} className="chalklee-box-style-group" role="group" aria-label={group}>
            <small>{group}</small>
            <div className="chalklee-box-style-thumbs chalklee-layout-thumbs">
              {items.map(layout => tile({ layout, saved: false }))}
            </div>
          </div> : null;
        })}
      </div>
      {menu}
      {dialog}
    </div>
  );
}
