import type { Editor } from "@tiptap/core";
import type { ChalkLeeParagraphLook, ChalkLeeTextAppearance } from "@chalklee/format";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Bold, Check, ChevronDown, Italic, ListCollapse, Underline } from "lucide-react";
import { chalkLeeBodyLineHeightLabel, CHALKLEE_BODY_LINE_HEIGHTS } from "./bodySettings";
import { chalkLeeChineseFontLabel, chalkLeeDocumentChineseFont, chalkLeeDocumentFontFamilies, useChalkLeeChineseFont } from "./latinFont";
import { chineseFontOptions, latinFontOptions } from "../settings/fontOptions";
import { useLocalFontFamilies } from "./localFonts";
import { chalkLeeApplyStyle, useChalkLeeStyleRevision } from "./ChalkLeeParagraphStyles";
import { chalkLeeStyleLookIn, chalkLeeStylePatchProblem, chalkLeeStyleTransaction, type ChalkLeeStylePatch } from "./paragraphStyleEdits";
import { ChalkLeeTextColorPalette, ChalkLeeToolbarCombo, ToolbarButton, ToolbarSplitMenu } from "./toolbarControls";
import { CHALKLEE_FONT_SIZE_PRESETS, normalizeChalkLeeFontSize, type ChalkLeeFontFamilyPreset } from "./toolbar";
import { alignmentIcon, alignmentLabel, normalizeToolbarColor } from "./textFormatting";
import { useChalkLeeShownLook } from "./shownLook";

type Align = NonNullable<ChalkLeeParagraphLook["textAlign"]>;
const ALIGNS: readonly Align[] = ["left", "center", "right", "justify"];
const trim = (value: number) => String(Number(value.toFixed(2)));
/** A face in the font list, by the script it sets and the name the style keeps it by (song, a computer's own family). */
const ZH = "zh:", EN = "en:";

/**
 * The faces a kind may be set in, listed as the writing toolbar lists them: the app's own Chinese and Latin faces, then
 * this computer's; each value says the script it sets. 默认 first puts the kind's Chinese face back on the document's.
 */
function faceOptions(localFamilies: readonly string[]) {
  const zh = chineseFontOptions(localFamilies), en = latinFontOptions(localFamilies).filter(option => option.value !== "auto");
  const local = (option: { group?: string }) => option.group === "本机字体";
  const group = localFamilies.length ? "常用字体" : undefined;
  const styles = new Map<string, React.CSSProperties | undefined>();
  const item = (prefix: string, option: (typeof zh)[number]): ChalkLeeFontFamilyPreset => {
    styles.set(prefix + option.value, option.style);
    return { value: prefix + option.value, label: option.label, script: prefix === ZH ? "chinese" : "latin", ...(local(option) ? { group: "本机字体" } : group ? { group } : {}) };
  };
  const options: ChalkLeeFontFamilyPreset[] = [
    { value: ZH, label: "默认", script: "chinese", ...(group ? { group } : {}) },
    ...zh.filter(option => !local(option)).map(option => item(ZH, option)), ...en.filter(option => !local(option)).map(option => item(EN, option)),
    ...zh.filter(local).map(option => item(ZH, option)), ...en.filter(local).map(option => item(EN, option))
  ];
  return { options, styles };
}

/** Closes a toolbar menu when the pointer goes down outside it or Esc is pressed, as the writing toolbar's menus do. */
function useMenuDismiss(open: boolean, menu: React.RefObject<HTMLElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) close(); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); close(); } };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => { document.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", escape, true); };
  }, [open, menu, close]);
}

/**
 * The toolbar's middle while the paper is laid out: what is picked on the paper, then the writing toolbar's own controls,
 * drawn the same, acting on every paragraph of that kind at once — every 标题 2 — through the document's style sheet,
 * each change one undo step. Nothing picked, they stay where they are, greyed, so the toolbar does not shift.
 */
export function ChalkLeeTypesetStrip({ editor, styleKey, selector, body }: {
  editor: Editor;
  /** The style the controls change; null while nothing is picked, or for a kind whose look has a page of its own. */
  styleKey: string | null;
  selector: string | null;
  body: ChalkLeeTextAppearance;
}) {
  useChalkLeeStyleRevision(editor);
  const { families: localFamilies, load: loadLocalFonts } = useLocalFontFamilies();
  const shown = useChalkLeeShownLook(editor, selector);
  const look = styleKey ? chalkLeeStyleLookIn(editor.state, styleKey) : {};
  const off = !styleKey;
  const patch = (next: ChalkLeeStylePatch) => {
    if (styleKey && !chalkLeeStylePatchProblem(next)) chalkLeeApplyStyle(editor, chalkLeeStyleTransaction(editor.state, styleKey, next));
  };
  // The box names the Chinese face the kind is printed in, as the writing toolbar's does for the words under the caret.
  const defaultChinese = useChalkLeeChineseFont();
  const families = look.fontFamilies ?? body.fontFamilies;
  const shownChinese = (look.fontFamilies ? chalkLeeDocumentChineseFont(look.fontFamilies) : null)
    ?? (shown ? chalkLeeDocumentChineseFont(shown.families) : null) ?? chalkLeeDocumentChineseFont(body.fontFamilies) ?? defaultChinese;
  const faces = useMemo(() => faceOptions(localFamilies), [localFamilies]);
  const fontValue = faces.options.some(option => option.value === ZH + shownChinese) ? ZH + shownChinese : chalkLeeChineseFontLabel(shownChinese);
  const pickFace = (value: string) => {
    const picked = value.startsWith(ZH) || value.startsWith(EN) ? value
      : faces.options.find(option => option.label.toLocaleLowerCase() === value.trim().toLocaleLowerCase())?.value;
    if (!picked) return;
    const choice = picked.slice(ZH.length) || null;
    patch({ fontFamilies: chalkLeeDocumentFontFamilies(families, picked.startsWith(EN) ? { latin: choice } : { chinese: choice }) });
  };
  const size = look.fontSizePt ?? shown?.sizePt ?? body.fontSizePt;
  const sizeOptions = useMemo(() => Array.from(new Set([...CHALKLEE_FONT_SIZE_PRESETS.map(String), trim(size)]))
    .sort((left, right) => Number(left) - Number(right)).map(value => ({ value, label: value })), [size]);
  const bold = look.fontWeight ? look.fontWeight === "bold" : Boolean(shown?.bold);
  const italic = look.italic ?? Boolean(shown?.italic);
  const underline = look.underline ?? Boolean(shown?.underline);
  const align = (look.textAlign ?? shown?.align ?? "left") as Align;
  const lead = useRef<HTMLElement>(null);
  // What a narrow window wraps out of sight leaves the tab order with it.
  useLayoutEffect(() => {
    const row = lead.current?.parentElement;
    if (!row) return;
    const fit = () => {
      const bottom = row.getBoundingClientRect().bottom;
      const items = [...row.querySelectorAll<HTMLElement>(":scope > *")];
      const out = items.map(item => item.getBoundingClientRect().top >= bottom - 1);
      // A divider goes with what follows it: with nothing after it in the line, it would stand beside the next one.
      items.forEach((item, index) => {
        item.style.visibility = out[index] || (item.classList.contains("chalklee-toolbar-separator") && (index === items.length - 1 || out[index + 1])) ? "hidden" : "";
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    return () => observer.disconnect();
  }, [off]);
  return <>
    <i ref={lead} className="chalklee-toolbar-separator" aria-hidden="true" />
    <ChalkLeeToolbarCombo className="chalklee-font-family" label="字体类型" value={fontValue} options={faces.options} disabled={off}
      renderOptionStyle={option => faces.styles.get(option.value) ?? {}} onOpen={loadLocalFonts} onCommit={pickFace} />
    <ChalkLeeToolbarCombo className="chalklee-font-size" label="字体大小" value={trim(size)} options={sizeOptions} disabled={off} inputMode="decimal"
      onOpen={() => undefined}
      onCommit={value => { const pt = normalizeChalkLeeFontSize(value); if (pt != null && pt !== look.fontSizePt) patch({ fontSizePt: pt }); }} />
    <ToolbarButton label="加粗" active={!off && bold} disabled={off} onClick={() => patch({ fontWeight: bold ? "normal" : "bold" })}><Bold size={15} /></ToolbarButton>
    <ToolbarButton label="斜体" active={!off && italic} disabled={off} onClick={() => patch({ italic: !italic })}><Italic size={15} /></ToolbarButton>
    <ToolbarButton label="下划线" active={!off && underline} disabled={off} onClick={() => patch({ underline: !underline })}><Underline size={15} /></ToolbarButton>
    <i className="chalklee-toolbar-separator" aria-hidden="true" />
    <TextColor value={look.color ?? null} shown={shown?.color ?? null} disabled={off} onPick={color => patch({ color })} />
    <i className="chalklee-toolbar-separator" aria-hidden="true" />
    <Alignment value={align} disabled={off} onPick={value => patch({ textAlign: value })} />
    <LineHeight value={look.lineHeight ?? null} shown={shown?.lineHeight ?? null} disabled={off} onPick={value => patch({ lineHeight: value })} />
  </>;
}

/** The writing toolbar's text colour, its bar the colour the kind is printed in; either half opens the colours. */
function TextColor({ value, shown, disabled, onPick }: { value: string | null; shown: string | null; disabled: boolean; onPick(color: string | null): void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, menu, () => setOpen(false));
  const toggle = () => setOpen(current => !current);
  return <div ref={menu} className="chalklee-toolbar-color-menu">
    <div className={`chalklee-toolbar-color-control${open ? " active" : ""}`}>
      <button type="button" className="chalklee-text-color-trigger" title="文字颜色" aria-label="文字颜色" aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
        style={{ "--chalklee-text-color": value ?? shown ?? "#000000" } as React.CSSProperties}
        onMouseDown={event => event.preventDefault()} onClick={toggle}><span aria-hidden="true">A</span></button>
      <button type="button" className="chalklee-toolbar-color-caret" title="文字颜色选项" aria-label="文字颜色选项" aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
        onMouseDown={event => event.preventDefault()} onClick={toggle}><ChevronDown size={12} /></button>
    </div>
    {open ? <ChalkLeeTextColorPalette current={value ? normalizeToolbarColor(value) : null}
      onPick={color => { onPick(color); setOpen(false); }} /> : null}
  </div>;
}

/** The writing toolbar's alignment: the icon of how the kind is set, and the four ways. */
function Alignment({ value, disabled, onPick }: { value: Align; disabled: boolean; onPick(value: Align): void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, menu, () => setOpen(false));
  const toggle = () => setOpen(current => !current);
  return <ToolbarSplitMenu menuRef={menu as React.RefObject<HTMLDivElement>} open={open} label={alignmentLabel(value)} icon={alignmentIcon(value)}
    disabled={disabled} onMainClick={toggle} onToggle={toggle}>
    {ALIGNS.map(item => (
      <button key={item} type="button" className={item === value ? "active" : ""} onMouseDown={event => event.preventDefault()}
        onClick={() => { onPick(item); setOpen(false); }}>
        {alignmentIcon(item)}<span>{alignmentLabel(item)}</span>
      </button>
    ))}
  </ToolbarSplitMenu>;
}

/** The writing toolbar's line spacing, offering the document's steps; 默认 takes the kind's own off. */
function LineHeight({ value, shown, disabled, onPick }: { value: number | null; shown: number | null; disabled: boolean; onPick(value: number | null): void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  useMenuDismiss(open, menu, () => setOpen(false));
  const steps: ReadonlyArray<number | null> = [null, ...CHALKLEE_BODY_LINE_HEIGHTS, ...(value != null && !CHALKLEE_BODY_LINE_HEIGHTS.includes(value as never) ? [value] : [])];
  return <div ref={menu} className="chalklee-line-height-menu">
    <button type="button" className={`chalklee-line-height-trigger${open ? " active" : ""}`} aria-haspopup="menu" aria-expanded={open} disabled={disabled}
      title={shown ? `行距：${chalkLeeBodyLineHeightLabel(value ?? shown)}` : "行距"} aria-label="行距"
      onMouseDown={event => event.preventDefault()} onClick={() => setOpen(current => !current)}><ListCollapse size={14} /><ChevronDown size={12} /></button>
    {open ? <div className="chalklee-line-height-popover" role="menu" aria-label="选择行距">
      {steps.map(step => {
        const active = step === value;
        return <button key={step ?? "default"} type="button" role="menuitemradio" aria-checked={active} className={active ? "active" : ""}
          onMouseDown={event => event.preventDefault()} onClick={() => { onPick(step); setOpen(false); }}>
          <Check size={12} className="chalklee-menu-check" /><span>{step == null ? "默认行距" : chalkLeeBodyLineHeightLabel(step)}</span>
        </button>;
      })}
    </div> : null}
  </div>;
}

/**
 * What the toolbar's controls act on, in words at its right end beside 排版: the kind's name and how many places it is
 * in. Kept off the controls' own side, a longer name or a bigger count never moves them.
 */
export function ChalkLeeTypesetScope({ label, count }: { label: string | null; count: number }) {
  // Each part shows whole or not at all; the empty mark first lets even the first part leave when it has no room.
  return <span className="chalklee-typeset-scope" data-empty={label ? undefined : ""} title={label ? `${label}　${count} 处` : undefined}>
    <i aria-hidden="true" />
    {label ? <><b>{label}</b><span>{count} 处</span></> : <span>点选卷面上的内容</span>}
  </span>;
}
