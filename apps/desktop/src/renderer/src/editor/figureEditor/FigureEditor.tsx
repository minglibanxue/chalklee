import { ArrowUp, Check, Columns2, EyeOff, Layers2, LoaderCircle, Minus, Plus, Redo2, Square, Undo2 } from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChalkLeeImageRedraw } from "@chalklee/format";
import { FIGURE_SAID_MAX_LENGTH, type FigureArea } from "../../../../shared/redraw/figureRedraw";
import type { FigureAlignment, FigurePixels } from "../../../../shared/redraw/figureDifference";
import { RailSectionIcon } from "../../ui/RailSectionIcon";
import { holdFigureEdit } from "../figureEdits";
import type { Place } from "./geometry";
import { FigureStage, type StageHandle } from "./FigureStage";
import { countable, type MarkKind } from "./marks";
import { FigureColor } from "./FigureColor";
import { DashSample, FillSample, SignSample } from "./samples";
import { pageOf, partsBox } from "./sheet";
import { BLACK, colorFor, DASHES, FILLS, FIRST_LOOK, KEEPS, signOf, SIGNS, stepsOf, TOOLS, type Tool, type ToolLook } from "./tools";
import { useOriginal } from "./useOriginal";
import { useSession } from "./useSession";

/** Where the original shows. Without it only the drawing is left, as it will be in the document. */
type Where = "under" | "beside" | "hidden";
const ORIGINALS: readonly { value: Where; name: string; title: string; icon: typeof Layers2 }[] = [
  { value: "hidden", name: "隐藏原图", title: "只看重画的图（H）", icon: EyeOff },
  { value: "under", name: "原图衬底", title: "原图淡淡地衬在下面", icon: Layers2 }, { value: "beside", name: "原图并排", title: "原图放在左边对照", icon: Columns2 }
];
/** The next figure opens the way the last one was compared, never with the original hidden: what differs is to be seen at once. */
const COMPARED = "chalklee:figure-editor:original:v1";
const lastCompared = (): Where => { try { return localStorage.getItem(COMPARED) === "beside" ? "beside" : "under"; } catch { return "under"; } };

export interface FigureEditorProps {
  redraw: ChalkLeeImageRedraw;
  /** The original picture. */
  source: string;
  running: "redraw" | "revise" | null;
  problem: string | null;
  align: () => Promise<FigureAlignment | null>;
  pixels: (longer: number) => Promise<FigurePixels>;
  /** Writes down what was changed. Fails when the picture was changed or taken away meanwhile. */
  onSave: (before: ChalkLeeImageRedraw, tikz: string, said: string) => Promise<void>;
  /** Asks ChalkLee AI for a change of the drawing as saved, at the marked place. Tells whether it was made. */
  onAsk: (said: string, area: FigureArea | null) => Promise<boolean>;
  onStop: () => void;
  onClose: () => void;
}

/** Changes a redrawn picture by hand, over the paper, with the original under it. */
export function FigureEditor({ redraw, source, running, problem, align, pixels, onSave, onAsk, onStop, onClose }: FigureEditorProps) {
  const options = useMemo(() => ({ fontSizePt: redraw.fontSizePt, lineScale: redraw.lineScale, spacingScale: redraw.spacingScale }), [redraw.fontSizePt, redraw.lineScale, redraw.spacingScale]);
  const session = useSession(redraw.tikz, options), { sheet } = session;
  // As wide for its height as the original.
  const [, , pageWidth, pageHeight] = /viewBox="([^"]+)"/.exec(redraw.svg)?.[1].split(/[\s,]+/).map(Number) ?? [0, 0, 1, 1], ratio = pageWidth / pageHeight;
  const original = useOriginal(sheet, ratio, align, pixels);
  const [tool, setTool] = useState<Tool>("select");
  const [look, setLook] = useState<ToolLook>(FIRST_LOOK);
  /** Whether a tool that draws one thing at a time stays for the next. */
  const [again, setAgain] = useState(false);
  const [where, setWhere] = useState<Where>(lastCompared), compared = useRef(where);
  const show = (next: Where) => {
    setWhere(next);
    if (next === "hidden") return;
    compared.current = next;
    try { localStorage.setItem(COMPARED, next); } catch { /* Kept for this figure only. */ }
  };
  /** Hides the original, or shows it again as before, to look from one to the other. */
  const hide = () => show(where === "hidden" ? compared.current : "hidden");
  const [dismissed, setDismissed] = useState<readonly Place[]>([]);
  const [said, setSaid] = useState("");
  const [zoom, setZoom] = useState(1);
  const [step, setStep] = useState(0);
  const [found, setFound] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const root = useRef<HTMLDivElement>(null), stage = useRef<StageHandle>(null);
  const width = useRef(sheet?.width ?? 0), busy = running !== null, locked = busy || saving;
  const focus = () => root.current?.focus({ preventScroll: true });

  // What ChalkLee AI, or another app, made of the drawing is one more step.
  const saved = useRef(redraw);
  useEffect(() => {
    if (redraw.tikz === saved.current.tikz) { saved.current = redraw; return; }
    saved.current = redraw;
    session.put(redraw.tikz, "", []);
  }, [redraw]);
  useEffect(() => { focus(); }, []);
  // The button that was pressed goes with what was selected, and the keys would go to the page.
  useEffect(() => { if (document.activeElement === document.body) focus(); }, [session.selected, session.tikz, tool]);

  const save = async (): Promise<boolean> => {
    if (session.tikz === saved.current.tikz) return true;
    setSaving(true);
    try { await onSave(saved.current, session.tikz, session.said(saved.current.tikz)); setFailed(null); return true; }
    catch (error) { setFailed(error instanceof Error ? error.message : "修改没有保存"); return false; }
    finally { setSaving(false); }
  };
  // Leaving in any other way must not lose what was done.
  const done = useRef(false);
  const leave = () => { done.current = true; onClose(); };
  const close = async () => { if (!locked && await save()) leave(); };
  // Nothing is unsaved while ChalkLee AI works on the drawing; that goes on without the editor.
  const end = async () => { if (saving || !busy && !await save()) return false; leave(); return true; };
  const leaving = useRef({ save, end });
  leaving.current = { save, end };
  const unsaved = useRef(false);
  unsaved.current = session.tikz !== saved.current.tikz;
  useEffect(() => {
    const release = holdFigureEdit(() => leaving.current.end());
    const keep = (event: BeforeUnloadEvent) => { if (unsaved.current) event.preventDefault(); void leaving.current.save(); };
    window.addEventListener("beforeunload", keep);
    return () => { release(); window.removeEventListener("beforeunload", keep); if (!done.current) void leaving.current.save(); };
  }, []);

  const text = said.trim();
  const ask = async () => {
    if (!text || locked || !sheet || !await save()) return;
    const chosen = sheet.parts.filter(({ key }) => session.selected.includes(key)), { x0, y0, x1, y1 } = pageOf(sheet.frame, ratio);
    let area: FigureArea | null = null;
    if (chosen.length) {
      const box = partsBox(chosen), pad = 0.4 * sheet.text, share = (value: number) => Math.max(0, Math.min(1, value));
      const left = share((box.x0 - pad - x0) / (x1 - x0)), top = share((box.y0 - pad - y0) / (y1 - y0));
      area = { x: left, y: top, width: Math.max(0.02, share((box.x1 + pad - x0) / (x1 - x0)) - left), height: Math.max(0.02, share((box.y1 + pad - y0) / (y1 - y0)) - top) };
    }
    if (await onAsk(text, area)) setSaid("");
  };

  const nudge = (x: number, y: number, far: boolean) => { const by = (far ? 0.5 : 0.08) * (sheet?.text ?? 10); return session.change(session.selected.map(key => ({ kind: "move", key, by: { x: x * by, y: y * by } })), "移动位置", { merge: "nudge" }); };
  const keys = (event: React.KeyboardEvent) => {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || (event.target as Element).closest?.("input, textarea")) {
      if (event.key === "Escape") { event.preventDefault(); focus(); }
      return;
    }
    const command = event.metaKey || event.ctrlKey, key = event.key.toLowerCase(), act = (run: () => void) => { event.preventDefault(); run(); };
    if (command && key === "z") { act(() => { if (locked) return; if (event.shiftKey) session.redo(); else if (!stage.current?.back()) session.undo(); }); return; }
    if (command && (key === "=" || key === "+")) { act(() => stage.current?.zoom(1.25)); return; }
    if (command && key === "-") { act(() => stage.current?.zoom(0.8)); return; }
    if (command && key === "0") { act(() => stage.current?.fit()); return; }
    if (event.key === "Escape") { act(() => { if (stage.current?.drop()) return; if (tool !== "select") setTool("select"); else session.setSelected([]); }); return; }
    if (!command && !event.altKey && key === "h") { act(hide); return; }
    if (locked) return;
    if (command && key === "a") { act(() => { setTool("select"); session.setSelected(sheet?.parts.map(part => part.key) ?? []); }); return; }
    if (command && key === "d" && session.selected.length) { act(() => { const by = 1.2 * (sheet?.text ?? 10); session.change(session.selected.map(one => ({ kind: "copy", key: one, by: { x: by, y: by } })), "复制一份"); }); return; }
    if (command || event.altKey) return;
    if (event.key === "Enter") { const words = sheet?.parts.find(part => part.key === session.selected[0] && part.words !== null); if (stage.current?.finish()) event.preventDefault(); else if (words && session.selected.length === 1) act(() => stage.current?.reword(words)); return; }
    if (event.key === "Delete" || event.key === "Backspace") { act(() => { if (!stage.current?.back() && session.selected.length) session.change(session.selected.map(one => ({ kind: "remove", key: one })), session.selected.length > 1 ? `删除 ${session.selected.length} 处` : "删除一处"); }); return; }
    const way = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[key];
    if (way && session.selected.length) { act(() => nudge(way[0], way[1], event.shiftKey)); return; }
    const chosen = TOOLS.find(one => one.key.toLowerCase() === key);
    if (chosen) act(() => setTool(chosen.tool));
  };

  // A button clicked with the mouse does not keep the keys, or the space bar would press it again. A menu needs them while it is open.
  const clicked = (event: React.MouseEvent) => { const button = event.detail > 0 && (event.target as Element).closest("button"); if (button && !button.closest(".app-select")) focus(); };
  const steps = stepsOf(tool, look), note = failed ?? session.refused ?? (busy ? null : problem);
  const signed = signOf(tool, look), putOn = (kind: MarkKind, count: number) => { if (tool === "angle" || tool === "side") setLook({ ...look, [tool]: { kind, count } }); };
  return createPortal(<><div className="figure-redraw-backdrop figure-editor-backdrop" onPointerDown={event => event.preventDefault()} /><div ref={root} className="figure-editor" role="dialog" aria-modal="true" aria-label="修改题图" tabIndex={-1} onKeyDown={keys} onClick={clicked}>
    <header>
      <strong>修改题图</strong>
      <div className="figure-editor-group">
        <button type="button" className="icon" disabled={locked || !session.canUndo} title="撤销（⌘Z）" aria-label="撤销" onClick={session.undo}><Undo2 size={16} /></button>
        <button type="button" className="icon" disabled={locked || !session.canRedo} title="重做（⇧⌘Z）" aria-label="重做" onClick={session.redo}><Redo2 size={16} /></button>
      </div>
      <span className="figure-editor-space" />
      <div className="figure-editor-choices" role="group" aria-label="怎样对照原图">
        {ORIGINALS.map(({ value, name, title, icon: Icon }) => <button key={value} type="button" aria-pressed={where === value} title={value === "hidden" && where === "hidden" ? "再点一下显示原图（H）" : title} onClick={() => value === "hidden" ? hide() : show(value)}><Icon size={14} />{name}</button>)}
      </div>
      <div className="figure-editor-group">
        <button type="button" className="icon" title="缩小（⌘-）" aria-label="缩小" onClick={() => stage.current?.zoom(0.8)}><Minus size={15} /></button>
        <button type="button" className="figure-editor-zoom" title="显示整张图（⌘0）" onClick={() => stage.current?.fit()}>{Math.round(zoom * 100)}%</button>
        <button type="button" className="icon" title="放大（⌘+）" aria-label="放大" onClick={() => stage.current?.zoom(1.25)}><Plus size={15} /></button>
      </div>
      <button type="button" className="figure-editor-done" disabled={locked} onClick={() => void close()}><Check size={15} />完成</button>
    </header>
    <div className="figure-editor-body">
      <div className="figure-editor-tools" role="toolbar" aria-label="工具" aria-orientation="vertical">
        {TOOLS.map(({ tool: one, name, about, key, icon: Icon, apart }) => <button key={one} type="button" aria-pressed={tool === one} disabled={locked} data-apart={apart || undefined} title={`${about ?? name}（${key}）`} onClick={() => { setTool(one); focus(); }}><Icon size={17} /><span>{name}</span></button>)}
      </div>
      <div className="figure-editor-stages" data-busy={busy || undefined}>
        {sheet ? <FigureStage session={session} sheet={sheet} options={options} source={source} original={original} under={where === "under"} beside={where === "beside"} tool={tool} look={look} again={again} width={width.current} disabled={locked}
          dismissed={dismissed} onDismiss={at => { setDismissed([...dismissed, at]); focus(); }} onFound={setFound} handle={stage} onStep={setStep} onDrawn={() => setTool("select")} onFocus={focus} onView={setZoom} /> : <p className="figure-editor-empty">这张图打不开，请重新画一张</p>}
        {steps.length ? <div className="figure-editor-hint" onPointerDown={event => event.preventDefault()}>
          {steps.map((words, i) => <span key={words} data-now={steps.length > 1 && i === Math.min(step, steps.length - 1) || undefined}>{steps.length > 1 ? <i>{i + 1}</i> : null}{words}</span>)}
          {tool === "cut" ? null : <b />}
          {["line", "arrow", "curve", "box", "circle"].includes(tool) ? DASHES.map(({ dash, name }) => <button key={dash} type="button" className="icon" aria-pressed={look.dash === dash} aria-label={name} title={name} onClick={() => setLook({ ...look, dash: look.dash === dash ? "solid" : dash })}><DashSample dash={dash} /></button>) : null}
          {tool === "curve" ? <button type="button" aria-pressed={look.arrow} onClick={() => setLook({ ...look, arrow: !look.arrow })}>箭头</button> : null}
          {signed && (tool === "angle" || tool === "side") ? SIGNS[tool].map(({ kind, name }) => <Fragment key={kind}>
            {countable(kind) ? <><em>{name}</em>{["一", "两", "三"].map((many, i) => <button key={many} type="button" className="icon" aria-pressed={signed.kind === kind && signed.count === i + 1} aria-label={`${name}，${many}道`} title={`${name}，${many}道`} onClick={() => putOn(kind, i + 1)}><SignSample kind={kind} count={i + 1} /></button>)}</>
              : <button type="button" aria-pressed={signed.kind === kind} onClick={() => putOn(kind, 1)}><SignSample kind={kind} count={1} />{name}</button>}
            {kind === "brace" ? null : <b />}
          </Fragment>) : null}
          {tool === "area" ? <>{FILLS.map(({ fill, name }) => { const color = colorFor(fill, look.fill, look.fillColor); return <button key={fill} type="button" className="icon" aria-pressed={look.fill === fill} aria-label={name} title={name} onClick={() => setLook({ ...look, fill, fillColor: color })}><FillSample fill={fill} color={color} /></button>; })}<b /><FigureColor name="颜色" color={look.fillColor} onColor={fillColor => setLook({ ...look, fillColor })} /></>
            : tool === "cut" ? null : <FigureColor name="颜色" color={look.color ?? BLACK} onColor={color => setLook({ ...look, color })} />}
          {KEEPS[tool] ? <><b /><button type="button" aria-pressed={again} title={again ? "画完一个就回到选择" : "画完一个，接着画下一个"} onClick={() => setAgain(!again)}>{KEEPS[tool]}</button></> : null}
        </div> : found > 0 && !busy ? <div className="figure-editor-hint"><span>和原图有 {found} 处不同，点图上的按钮就能改</span></div> : null}
        <div className="figure-editor-foot">
          {note ? <p role="alert">{note}{failed ? <button type="button" onClick={leave}>不保存，直接关闭</button> : null}</p> : busy ? <p role="status"><LoaderCircle size={14} className="figure-redraw-spinner" /><span className="figure-redraw-status-text">{running === "redraw" ? "正在重新画" : "正在修改"}</span></p> : null}
          <div className="figure-redraw-ask">
            <RailSectionIcon section="ai" size={15} />
            <textarea rows={1} value={said} maxLength={FIGURE_SAID_MAX_LENGTH} readOnly={busy} aria-label="告诉 ChalkLee AI 要修改的地方" placeholder={session.selected.length ? "告诉 ChalkLee AI 选中的地方怎么改" : "不想动手的，告诉 ChalkLee AI 哪里要改"} onChange={event => setSaid(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void ask(); } }} />
            {busy ? <button type="button" className="figure-redraw-send stop" title="停止" aria-label="停止" onClick={onStop}><Square size={11} fill="currentColor" /></button>
              : <button type="button" className="figure-redraw-send" title="交给 ChalkLee AI 修改（Enter）" aria-label="交给 ChalkLee AI 修改" disabled={!text || saving} onClick={() => void ask()}><ArrowUp size={15} /></button>}
          </div>
        </div>
      </div>
    </div>
  </div></>, document.body);
}
