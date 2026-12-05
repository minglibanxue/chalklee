import { compileChalkLeeDesign, chalkLeeHeaderFooter, chalkLeeRunningLineVisible, chalkLeeRunningLook, type ChalkLeeBoxStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import { Ellipsis, FilePlus2, PencilLine, PencilRuler, Plus, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CHALKLEE_BUILTIN_LAYOUTS, chalkLeeLayoutBoxStyle, type ChalkLeeLayout } from "../../../shared/document/layouts";
import { AppContextMenu } from "../ui/AppContextMenu";
import { ChalkLeeStyleAsk } from "./ChalkLeeBoxProperties";
import { chalkLeeQuestionNumberPaperAttributes } from "./autoNumbers";
import { chalkLeeBoxStylesCss } from "./boxStyles";
import { chalkLeeBoxStyleAppearance } from "./layoutAppearance";

/** What document properties need to offer the document's whole look. */
export interface ChalkLeeDocumentLooks {
  /** The layout the document is in, by name; null when it is a look of its own. */
  current: string | null;
  /** This document's look as a layout, for 保存当前. */
  own: ChalkLeeLayout;
  /** The body text, so thumbnails use the paper's fonts. */
  body: ChalkLeeTextAppearance;
  preview(layout: ChalkLeeLayout | null): void;
  apply(layout: ChalkLeeLayout): void;
  notice(text: string): void;
  askAssistant?(text: string): void;
  /** Opens a layout's sample paper, with every kind of content in it, to restyle and save back. */
  editSample?(layout: ChalkLeeLayout, builtIn: boolean): void;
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
export function ChalkLeeLookSheet({ layout, body, title = "二次根式的加减" }: { layout: ChalkLeeLayout; body: ChalkLeeTextAppearance; title?: string }) {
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
  const ruleWidth = header?.rule ? Math.max(.75, header.rule.widthPt) : 0;
  return (
    <span className="chalklee-look-sheet-frame" aria-hidden="true">
      <style>{css.design}{css.boxes}</style>
      <span className="chalklee-look-sheet chalklee-number-thumb" data-chalklee-design={scope} {...numbers.attributes}
        style={{ ...numbers.style, fontFamily: body.fontFamilies.map(font => /^[\w-]+$/.test(font) ? font : `"${font}"`).join(", "), fontSize: `${body.fontSizePt}pt`, lineHeight: body.lineHeight, color: body.color } as React.CSSProperties}>
        {header ? <span className="chalklee-look-sheet-header" style={{
          color: header.color, fontSize: `${header.fontSizePt}pt`, fontWeight: header.fontWeight, letterSpacing: `${header.letterSpacingEm}em`,
          borderBottom: header.rule ? `${ruleWidth}pt ${header.rule.style} ${header.rule.color}` : undefined,
          justifyContent: headerFooter.header?.center && !headerFooter.header.left ? "center" : "space-between"
        }}>
          <span>{headerFooter.header?.left || headerFooter.header?.center ? title : ""}</span>
          {headerFooter.header?.right ? <span>第 1 页</span> : null}
        </span> : null}
        <span className="chalklee-editor-content chalklee-look-sheet-content">
          <h1><span className="chalklee-heading-text">{title}</span></h1>
          <SheetBox styleKey="look-goal" title="学习目标" style={css.goal} lines={["会判断同类二次根式，掌握加减的一般步骤。", "能进行二次根式的混合运算。"]} />
          <h2><span className="chalklee-heading-text">一、知识梳理</span></h2>
          <p>几个二次根式化成最简二次根式以后，如果被开方数相同，这几个二次根式就叫做同类二次根式。合并时只合并系数。</p>
          <SheetBox styleKey="look-note" title="注意" style={css.note} lines={["先化简，再判断是否为同类二次根式。"]} />
          <h2><span className="chalklee-heading-text">二、典型例题</span></h2>
          <p className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 1 } as React.CSSProperties}><span className="chalklee-question-number" />计算：先化简，再合并同类二次根式。</p>
          <p className="chalklee-number-thumb-line" style={{ "--chalklee-number-value": 2 } as React.CSSProperties}><span className="chalklee-question-number" />已知三角形的三边长，求它的周长。</p>
        </span>
      </span>
    </span>
  );
}

type Tile = { layout: ChalkLeeLayout; saved: boolean };

/**
 * 版式, the first of the document's looks: its whole look — headings, boxes, framed questions, question numbers,
 * header and footer — chosen from the built-in layouts and the teacher's own. Pointing shows it on the paper;
 * choosing it is one undoable step, the words staying as they are.
 */
export function ChalkLeeLayoutGallery({ looks }: { looks: ChalkLeeDocumentLooks }) {
  const library = window.chalkLee;
  const [saved, setSaved] = useState<ChalkLeeLayout[] | null>(null);
  const [menu, setMenu] = useState<{ layout: ChalkLeeLayout; own: boolean; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [defaultName, setDefaultName] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    library?.listLayouts?.().then(items => { if (current) setSaved(items); }).catch(() => { if (current) setSaved(null); });
    library?.defaultLayout?.().then(layout => { if (current) setDefaultName(layout?.name ?? null); }).catch(() => undefined);
    return () => { current = false; };
  }, [library]);
  // Nothing stays previewed once the gallery is gone.
  const preview = looks.preview;
  useEffect(() => () => preview(null), [preview]);
  const hover = useLookHover(preview);
  const fail = (action: string) => (error: unknown) => looks.notice(`无法${action}：${error instanceof Error ? error.message : String(error)}`);
  const names = new Set([...CHALKLEE_BUILTIN_LAYOUTS, ...(saved ?? [])].map(layout => layout.name));
  // A look of its own can be kept for later papers; one already in the gallery is marked there instead.
  const canSave = Boolean(library && saved && !(looks.current && names.has(looks.current)));
  const save = () => {
    const base = looks.current && !CHALKLEE_BUILTIN_LAYOUTS.some(layout => layout.name === looks.current) ? looks.current : "我的版式";
    let name = base.slice(0, NAME_LIMIT);
    for (let index = 2; names.has(name); index++) name = `${base.slice(0, NAME_LIMIT - 4)}（${index}）`;
    library!.saveLayout({ ...looks.own, name, ...(looks.own.design ? { design: { ...looks.own.design, name } } : {}) })
      .then(items => { setSaved(items); setRenaming(name); looks.notice(`已保存到我的版式：${name}，可以直接改名`); })
      .catch(fail("保存"));
  };
  const rename = (layout: ChalkLeeLayout, next: string | null) => {
    setRenaming(null);
    if (next === null || !next.trim() || next.trim() === layout.name) return;
    library?.renameLayout(layout.name, next).then(setSaved).catch(fail("改名"));
  };
  const remove = (layout: ChalkLeeLayout) => library?.deleteLayout(layout.name)
    .then(items => {
      setSaved(items);
      if (defaultName === layout.name) setDefaultName(null);
      looks.notice(`已从我的版式删除“${layout.name}”，用过它的文档不受影响`);
    }).catch(fail("删除"));
  // New documents, from the file tree, the question basket or ChalkLee AI, start in the default layout.
  const makeDefault = (layout: ChalkLeeLayout | null) => library?.setDefaultLayout?.(layout?.name ?? null)
    .then(next => {
      setDefaultName(next?.name ?? null);
      looks.notice(next ? `以后新建的文档默认用“${next.name}”版式` : "以后新建的文档用标准样子");
    }).catch(fail("设置默认版式"));
  const openMenu = (layout: ChalkLeeLayout, own: boolean, x: number, y: number) => setMenu({ layout, own, x, y });

  const tile = ({ layout, saved: own }: Tile) => {
    const current = looks.current === layout.name;
    return (
      <div key={`${own ? "mine" : "builtin"}-${layout.name}`} className="chalklee-box-style-thumb-cell chalklee-layout-thumb-cell">
        <button type="button" className="chalklee-box-style-thumb chalklee-layout-thumb" aria-pressed={current} title={layout.name}
          onMouseEnter={() => hover.enter(layout)} onMouseLeave={hover.leave}
          onFocus={() => hover.enter(layout)} onBlur={hover.leave}
          onClick={() => { hover.cancel(); looks.apply(layout); }}
          onContextMenu={library || own || looks.editSample ? (event) => { event.preventDefault(); openMenu(layout, own, event.clientX, event.clientY); } : undefined}>
          <ChalkLeeLookSheet layout={layout} body={looks.body} />
          {renaming === layout.name ? null : <small>{layout.name}{defaultName === layout.name
            ? <span className="chalklee-layout-default-badge" title="新建的文档默认用这套版式">默认</span> : null}</small>}
        </button>
        {own && renaming === layout.name ? <input className="chalklee-box-style-rename" aria-label="版式名称" autoFocus defaultValue={layout.name} maxLength={NAME_LIMIT}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => rename(layout, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); rename(layout, event.currentTarget.value); }
            else if (event.key === "Escape") { event.preventDefault(); rename(layout, null); }
          }} /> : null}
        {own || library || looks.editSample ? <button type="button" className="chalklee-box-style-thumb-more" aria-label={`${layout.name}的操作`} title="更多操作"
          onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); openMenu(layout, own, rect.left, rect.bottom + 2); }}>
          <Ellipsis size={12} />
        </button> : null}
      </div>
    );
  };
  const mine = [...(saved ?? [])].reverse();
  return (
    <div className="chalklee-layout-gallery">
      {looks.askAssistant ? <ChalkLeeStyleAsk onAsk={wish => looks.askAssistant?.(`给这份文档设计一套版式：${wish}`)} /> : null}
      <div className="chalklee-box-style-gallery">
        {mine.length || canSave ? <div className="chalklee-box-style-group" role="group" aria-label="我的版式">
          <small>我的版式</small>
          <div className="chalklee-box-style-thumbs chalklee-layout-thumbs">
            {canSave ? <button type="button" className="chalklee-box-style-save chalklee-layout-thumb" title="把这份文档现在的样子保存到我的版式，以后在任何文档中都能用" onClick={save}>
              <ChalkLeeLookSheet layout={looks.own} body={looks.body} />
              <span className="chalklee-box-style-save-badge" aria-hidden="true"><Plus size={11} strokeWidth={2.6} /></span>
              <small>保存当前</small>
            </button> : null}
            {mine.map(layout => tile({ layout, saved: true }))}
          </div>
        </div> : null}
        <div className="chalklee-box-style-group" role="group" aria-label="内置版式">
          {mine.length || canSave ? <small>内置版式</small> : null}
          <div className="chalklee-box-style-thumbs chalklee-layout-thumbs">
            {CHALKLEE_BUILTIN_LAYOUTS.map(layout => tile({ layout, saved: false }))}
          </div>
        </div>
      </div>
      {menu ? <AppContextMenu x={menu.x} y={menu.y} label={`${menu.layout.name}的操作`} onClose={() => setMenu(null)} items={[
        ...(looks.editSample ? [{ value: "sample", label: menu.own ? "在样张中修改" : "以它为起点新建版式", icon: <PencilRuler size={14} />,
          onSelect: () => looks.editSample?.(menu.layout, !menu.own) }] : []),
        ...(library ? [defaultName === menu.layout.name
          ? { value: "undefault", label: "取消新文档默认", icon: <FilePlus2 size={14} />, onSelect: () => void makeDefault(null) }
          : { value: "default", label: "设为新文档默认", icon: <FilePlus2 size={14} />, onSelect: () => void makeDefault(menu.layout) }] : []),
        ...(menu.own ? [
          { value: "rename", label: "改名", icon: <PencilLine size={14} />, onSelect: () => setRenaming(menu.layout.name) },
          { value: "delete", label: "删除", icon: <Trash2 size={14} />, tone: "danger" as const, onSelect: () => void remove(menu.layout) }
        ] : [])
      ]} /> : null}
    </div>
  );
}
