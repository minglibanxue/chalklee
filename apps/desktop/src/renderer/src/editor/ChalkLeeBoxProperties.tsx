import { chalkLeeFrameNumberSample, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { ArrowUp, BookmarkPlus, ChevronRight, CircleCheck, Ellipsis, Hash, LayoutGrid, ListOrdered, PencilLine, Plus, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CHALKLEE_BOX_PRESET_GROUPS, CHALKLEE_BOX_PRESETS, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { CHALKLEE_BOX_STYLE_NAME_LIMIT } from "../../../shared/document/boxStyleCheck";
import { chalkLeeSavedBoxStyleName, type SavedBoxStyle } from "../../../shared/document/savedBoxStyle";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeBoxSolutionPreset } from "../../../shared/document/solutionPresets";
import { AppContextMenu, type AppContextMenuItem } from "../ui/AppContextMenu";
import { AppSelect } from "../ui/AppSelect";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { SettingsSwitch } from "../settings/settingsControls";
import { chalkLeeBoxNumberFormatTransaction, chalkLeeBoxNumbering, chalkLeeBoxNumberingTransaction, chalkLeeBoxSolutionsTransaction, chalkLeeBoxTitleWord, type ChalkLeeBoxNumberFormat } from "./boxNumbering";
import { CHALKLEE_BOX_STYLE_PREVIEW_NAME, chalkLeeApplyBoxStyleToAllTransaction, chalkLeeApplyBoxStyleToKindTransaction, chalkLeeApplyBoxStyleTransaction, chalkLeeBoxStylesCss, type ChalkLeeBoxStyleChoice } from "./boxStyles";
import { chalkLeeRenameBoxKindTransaction, findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxKindReader, chalkLeeBoxStyleTitle, chalkLeeQuestionFrameStyles } from "./boxKinds";
import { useChalkLeeInspector } from "./inspectorContext";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { chalkLeeInColour, chalkLeeMainColour } from "../../../shared/document/palettes";
import { chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn } from "./questionCategories";
import { chalkLeeBoxLabel, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";

const GALLERY = "chalklee-box-style-gallery";
const CURRENT_KEY = "thumb-current";
/** The look of a style, whatever its fields' order and its name. */
const lookOf = (value: unknown): string => Array.isArray(value) ? `[${value.map(lookOf).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).filter(key => key !== "name" && (value as Record<string, unknown>)[key] !== undefined).sort()
    .map(key => `${JSON.stringify(key)}:${lookOf((value as Record<string, unknown>)[key])}`).join(",")}}`
  : JSON.stringify(value);
/** How a frame looks, apart from how it numbers: a class numbers its questions itself (例 and 例 numbered look alike). */
const drawnLookOf = (style: ChalkLeeBoxStyle): string => {
  const { name: _name, frame, ...rest } = style;
  if (!frame) return lookOf(rest);
  const { numbered: _numbered, numberStyle: _style, numberBrackets: _brackets, ...drawn } = frame;
  return lookOf({ ...rest, frame: drawn });
};
const sameStyle = (left: ChalkLeeBoxStyle | undefined, right: ChalkLeeBoxStyle | undefined) => Boolean(left && right) && lookOf(left) === lookOf(right);
/** A saved style as it is copied into a document: under its own reference, carrying its name. */
const savedChoice = (saved: SavedBoxStyle): ChalkLeeBoxStyleChoice => ({ name: chalkLeeSavedBoxStyleName(saved.id), style: { ...saved.style, name: saved.name } });


export { chalkLeeBoxStyleTitle };

/** The ways a numbered box writes its number, as the 编号 row offers them. */
const NUMBER_FORMATS: ReadonlyArray<{ value: string; format: ChalkLeeBoxNumberFormat }> = [
  { value: "arabic", format: {} },
  { value: "arabic-brackets", format: { numberBrackets: true } },
  { value: "chinese", format: { numberStyle: "chinese" } },
  { value: "chinese-brackets", format: { numberStyle: "chinese", numberBrackets: true } },
  { value: "sub", format: { numberStyle: "sub" } },
  { value: "sub-brackets", format: { numberStyle: "sub", numberBrackets: true } }
];
const numberFormatValue = (frame: ChalkLeeBoxFrame | undefined) =>
  `${frame?.numberStyle && frame.numberStyle !== "arabic" ? frame.numberStyle : "arabic"}${frame?.numberBrackets ? "-brackets" : ""}`;
const FOLLOW_DOCUMENT = "document", CUSTOM = "custom";

/** `shown` is what the thumbnail reads, as 例1 for a numbered style; `title` is the style's name, renamed and saved. */
type Thumb = { key: string; title: string; shown: string; choice: ChalkLeeBoxStyleChoice; current: boolean; saved?: SavedBoxStyle };

/** A small box drawn with the same markup and CSS as on the paper, with grey lines for its content. */
function BoxStylePaper({ styleKey, title, style }: { styleKey: string; title: string; style: ChalkLeeBoxStyle }) {
  const { runtimeStyle, runtimeFrame } = chalkLeeBoxStyleAppearance(style);
  return (
    <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
      <section className="chalklee-box" data-chalklee-box="" data-box-style={styleKey}
        data-question-frame={runtimeFrame?.labelPosition ?? "top-left"} data-frame-design={runtimeFrame?.design}
        style={runtimeStyle ?? undefined}>
        <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" />
        {/* No title (一类题's frame) is drawn as the paper draws it: without the gap a title would leave in the line. */}
        {title ? <span className="chalklee-question-frame-label" data-chalklee-frame-label="" data-label-style={runtimeFrame?.labelStyle ?? "plain"}>
          <span className="chalklee-question-frame-label-text">{title}</span>
        </span> : null}
        <div className="chalklee-box-content"><i /><i /><i /></div>
      </section>
    </span>
  );
}

/** A thumbnail with its "…" menu. */
function BoxStyleThumb({ thumb, renaming, onPick, onPreview, onMenu, onRename }: {
  thumb: Thumb; renaming: boolean;
  onPick(): void; onPreview(style: ChalkLeeBoxStyle | null): void;
  onMenu(x: number, y: number): void; onRename(name: string | null): void;
}) {
  return (
    <div className="chalklee-box-style-thumb-cell">
      <button type="button" className="chalklee-box-style-thumb" aria-pressed={thumb.current} title={thumb.shown}
        onMouseEnter={() => onPreview(thumb.choice.style)} onMouseLeave={() => onPreview(null)}
        onFocus={() => onPreview(thumb.choice.style)} onBlur={() => onPreview(null)}
        onClick={() => { onPreview(null); onPick(); }}
        onContextMenu={(event) => { event.preventDefault(); onMenu(event.clientX, event.clientY); }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          onMenu(rect.left, rect.bottom);
        }}>
        <BoxStylePaper styleKey={thumb.key} title={thumb.shown} style={thumb.choice.style} />
        {renaming ? null : <small>{thumb.shown}</small>}
      </button>
      {renaming ? <input className="chalklee-box-style-rename" aria-label="样式名称" autoFocus defaultValue={thumb.title} maxLength={CHALKLEE_BOX_STYLE_NAME_LIMIT}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => onRename(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); onRename(event.currentTarget.value); }
          else if (event.key === "Escape") { event.preventDefault(); onRename(null); }
        }} /> : null}
      <button type="button" className="chalklee-box-style-thumb-more" aria-label={`${thumb.shown}的操作`} title="更多操作"
        onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onMenu(rect.left, rect.bottom + 2); }}>
        <Ellipsis size={12} />
      </button>
    </div>
  );
}

/** 保存当前, first in 我的样式: the box's current style with a "+", set apart from the thumbnails. */
function BoxStyleSaveTile({ styleKey, title, style, onSave }: { styleKey: string; title: string; style: ChalkLeeBoxStyle; onSave(): void }) {
  return (
    <button type="button" className="chalklee-box-style-save" title={`把“${title}”保存到我的样式，以后在任何文档中都能用`} onClick={onSave}>
      <BoxStylePaper styleKey={styleKey} title={title} style={style} />
      <span className="chalklee-box-style-save-badge" aria-hidden="true"><Plus size={11} strokeWidth={2.6} /></span>
      <small>保存当前</small>
    </button>
  );
}

/** Describe a style in a sentence; ChalkLee AI designs it for the selected box, cover, contents, header or footer. */
// Longest first; the gradient star beside the field already says it goes to ChalkLee AI.
const ASK_PLACEHOLDERS = ["描述想要的样式，让 ChalkLee AI 设计", "让 ChalkLee AI 设计样式", "描述想要的样式", "描述样式"];

export function ChalkLeeStyleAsk({ onAsk, placeholders = ASK_PLACEHOLDERS, label = "描述想要的样式，由 ChalkLee AI 设计" }: {
  onAsk(text: string): void;
  placeholders?: readonly string[];
  label?: string;
}) {
  const [text, setText] = useState("");
  // The longest hint that fits whole in the field, so a narrow right pane never cuts it off.
  const inputRef = useRef<HTMLInputElement>(null);
  const [placeholder, setPlaceholder] = useState(placeholders[0]);
  useEffect(() => {
    setPlaceholder(placeholders[0]);
    const input = inputRef.current;
    if (!input || typeof ResizeObserver === "undefined") return;
    const context = document.createElement("canvas").getContext("2d");
    const fit = () => {
      if (!context) return;
      const style = getComputedStyle(input);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = input.clientWidth;
      setPlaceholder(placeholders.find(hint => context.measureText(hint).width <= room) ?? placeholders[placeholders.length - 1]);
    };
    // The observer reports once the pane is laid out, so measuring then costs no extra layout of the whole paper.
    const observer = new ResizeObserver(fit);
    observer.observe(input);
    return () => observer.disconnect();
  }, [placeholders]);
  const send = () => {
    const wish = text.trim();
    if (!wish) return;
    onAsk(wish);
    setText("");
  };
  return (
    <form className="chalklee-box-style-ask" onSubmit={(event) => { event.preventDefault(); send(); }}>
      {/* The same gradient star as ChalkLee AI's button in the title bar. */}
      <RailSectionIcon section="ai" size={15} />
      <input ref={inputRef} value={text} aria-label={label} placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape" && text) { event.preventDefault(); event.stopPropagation(); setText(""); } }} />
      <button type="submit" aria-label="交给 ChalkLee AI" title="交给 ChalkLee AI" disabled={!text.trim()}><ArrowUp size={14} /></button>
    </form>
  );
}

/** 我的样式, loaded once per panel and kept current after each change made here. */
function useSavedBoxStyles() {
  const [saved, setSaved] = useState<SavedBoxStyle[] | null>(null);
  useEffect(() => {
    let current = true;
    window.chalkLee?.listBoxStyles?.().then(items => { if (current) setSaved(items); }).catch(() => { if (current) setSaved(null); });
    return () => { current = false; };
  }, []);
  return [saved, setSaved] as const;
}

/**
 * The selected box's style: described to ChalkLee AI, or chosen from this document, 我的样式 and the presets; for a box
 * holding questions, whether it is numbered by its title (例1). Its title is edited on the paper. Results show in the
 * editor's notice. With `kind`, as 排版 shows it, a style chosen is for every box of the box's kind: of its style with
 * its title, as numbering and answers already are.
 */
export function ChalkLeeBoxProperties({ editor, boxId, kind = false, onOpenCategory, onPreview, onNotice }: {
  editor: Editor; boxId: string;
  kind?: boolean;
  /** Opens a 题类's page, where the number a box prints for its question is written. */
  onOpenCategory?(category: number): void;
  onPreview(style: ChalkLeeBoxStyle | null): void;
  onNotice(text: string): void;
}) {
  const box = findChalkLeeBox(editor.state.doc, boxId);
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  // ChalkLee AI is told which boxes, as 排版 shows them: “例”盒子.
  const boxKind = kind && box ? chalkLeeBoxKindReader(editor.state.doc)(box.node.attrs) : null;
  const kindName = boxKind?.name ?? null, kindKey = boxKind?.key ?? null, kindWord = boxKind?.word ?? "";
  // Nothing stays previewed once the box is no longer the one shown here.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const inspector = useChalkLeeInspector();
  const template = Boolean(inspector.template);
  const [saved, setSaved] = useSavedBoxStyles();
  const [menu, setMenu] = useState<{ thumb: Thumb; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);

  const styles = layout?.boxStyles ?? {};
  const currentName = box ? chalkLeeBoxStyleName(layout, box.node.attrs.styleRef) : null;
  const currentStyle = currentName ? styles[currentName] : undefined;
  const ownStyles = layout?.boxStyles, defaultName = layout?.boxStyleRef;
  const groups = useMemo(() => {
    let index = 0;
    const thumb = (choice: ChalkLeeBoxStyleChoice, title: string, savedStyle?: SavedBoxStyle): Thumb =>
      ({ key: `thumb-${index++}`, title, shown: choice.style.frame?.numbered ? chalkLeeFrameNumberSample(title, choice.style.frame) : title, choice, current: choice.name === currentName, saved: savedStyle });
    // Newest first: a style just saved takes the place of 保存当前.
    const mine = [...(saved ?? [])].reverse().map(item => thumb(savedChoice(item), item.name, item));
    // The document's own set, from its layout or ChalkLee AI: copies of presets and 我的样式 show in their groups.
    let unnamed = 0;
    // A type's page leaves out the looks the document gives its questions (例1, 【练习1-1】), but for the current one.
    const aside = kind ? chalkLeeQuestionFrameStyles(layout) : new Set<string>();
    const own = Object.entries(ownStyles ?? {}).filter(([name]) => !/^box\.(preset|mine)-/.test(name) && !name.startsWith(CHALKLEE_BOX_STYLE_PREVIEW_NAME)
      && (!aside.has(name) || name === currentName))
      .map(([name, style]) => thumb({ name, style }, style.name ?? (style.frame?.label || (name === defaultName ? "默认" : `样式 ${++unnamed}`))));
    const presets = CHALKLEE_BOX_PRESET_GROUPS.map(group => ({
      title: group, kind: "preset" as const,
      thumbs: CHALKLEE_BOX_PRESETS.filter(preset => preset.group === group)
        .map(preset => thumb({ name: chalkLeeBoxPresetStyleName(preset.id), style: preset.style }, preset.name))
    }));
    return [
      ...(own.length ? [{ title: template ? "本模板" : "本文档", kind: "document" as const, thumbs: own }] : []),
      ...(saved ? [{ title: "我的样式", kind: "mine" as const, thumbs: mine }] : []),
      ...presets
    ];
  }, [saved, currentName, ownStyles, defaultName, template, kind, layout]);
  // The thumbnails' CSS, and the current style's for 保存当前.
  const galleryCss = useMemo(() => chalkLeeBoxStylesCss({
    ...Object.fromEntries(groups.flatMap(group => group.thumbs).map(thumb => [thumb.key, thumb.choice.style])),
    ...(currentStyle ? { [CURRENT_KEY]: currentStyle } : {})
  // The previews sit in the properties panel, so they must not be taken for its controls.
  }, `.${GALLERY}`, { keepControls: false }), [groups, currentStyle]);
  if (!box) return null;

  const library = window.chalkLee;
  const fail = (action: string) => (error: unknown) => onNotice(`无法${action}：${error instanceof Error ? error.message : String(error)}`);
  const apply = (transaction: Transaction | null) => {
    if (!transaction) return;
    editor.view.dispatch(closeHistory(transaction));
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  const boxCount = (() => { let count = 0; editor.state.doc.forEach(node => { if (node.type.name === "box") count++; }); return count; })();
  const isSaved = (style: ChalkLeeBoxStyle | undefined) => (saved ?? []).some(item => sameStyle(item.style, style));
  const currentTitle = currentName && currentStyle ? chalkLeeBoxStyleTitle(currentName, currentStyle, defaultName) : "";
  const canSaveCurrent = Boolean(library && currentStyle && !isSaved(currentStyle));
  const numbering = editor.isEditable ? chalkLeeBoxNumbering(editor.state, boxId) : null;
  // The 编号 row reads as the box's own title would (变式1-1), and the 答案解析 row is for boxes holding questions.
  const word = chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, box.node.attrs)) || currentStyle?.frame?.label || "例";
  const solutions = chalkLeeBoxSolutionPreset(currentStyle?.css);
  const solutionsValue = solutions === "document" ? FOLLOW_DOCUMENT : solutions?.id ?? CUSTOM;
  const solutionOptions = [
    { value: FOLLOW_DOCUMENT, label: "跟随全文" },
    ...(solutions === null ? [{ value: CUSTOM, label: "自定义", disabled: true }] : []),
    ...CHALKLEE_SOLUTION_PRESETS.map(preset => ({ value: preset.id, label: preset.name }))
  ];
  const mineGroups = groups.filter(group => group.kind === "mine" && (group.thumbs.length || canSaveCurrent));
  const sections = [
    ...groups.filter(group => group.kind === "document").map(group => ({ title: group.title, groups: [group] })),
    ...(mineGroups.length ? [{ title: "我的样式", groups: mineGroups }] : []),
    { title: "预设样式", groups: groups.filter(group => group.kind === "preset") }
  ];

  // The look in use in a colour of the teacher's own, as a new look of the document's beside the one it came from.
  const boxMain = currentStyle ? chalkLeeMainColour(currentStyle) : null;
  const boxColour = currentName && currentStyle && boxMain ? { value: null, shown: boxMain, onChange: (color: string | null) => {
    if (!color) return;
    const choice = { name: currentName, style: chalkLeeInColour(currentStyle, color) };
    apply(kind ? chalkLeeApplyBoxStyleToKindTransaction(editor.state, boxId, choice) : chalkLeeApplyBoxStyleTransaction(editor.state, boxId, choice));
  } } : null;
  const thumbOf = (thumb: Thumb) => <BoxStyleThumb key={thumb.key} thumb={thumb} onPreview={onPreview}
    renaming={Boolean(thumb.saved) && renaming === thumb.saved!.id}
    onPick={() => apply(kind ? chalkLeeApplyBoxStyleToKindTransaction(editor.state, boxId, thumb.choice)
      : chalkLeeApplyBoxStyleTransaction(editor.state, boxId, thumb.choice))}
    onMenu={(x, y) => setMenu({ thumb, x, y })}
    onRename={name => thumb.saved && rename(thumb.saved, name)} />;
  const save = (title: string, style: ChalkLeeBoxStyle) => library?.saveBoxStyle({ name: title, style })
    .then(items => { setSaved(items); onNotice(`已保存到我的样式：${items[items.length - 1]?.name ?? title}`); }).catch(fail("保存"));
  const remove = (item: SavedBoxStyle) => library?.deleteBoxStyle(item.id)
    .then(items => { setSaved(items); onNotice(`已从我的样式删除“${item.name}”，用过它的文档不受影响`); }).catch(fail("删除"));
  const rename = (item: SavedBoxStyle, name: string | null) => {
    setRenaming(null);
    if (name === null || name.trim() === item.name) return;
    library?.renameBoxStyle(item.id, name).then(setSaved).catch(fail("改名"));
  };
  const menuItems = (thumb: Thumb): AppContextMenuItem[] => [
    ...(boxCount > 1 ? [{ value: "all", label: "所有框都用", icon: <LayoutGrid size={14} />, onSelect: () => apply(chalkLeeApplyBoxStyleToAllTransaction(editor.state, thumb.choice)) }] : []),
    ...(library && !thumb.saved && !isSaved(thumb.choice.style) ? [{ value: "save", label: "保存到我的样式", icon: <BookmarkPlus size={14} />, onSelect: () => void save(thumb.title, thumb.choice.style) }] : []),
    ...(thumb.saved ? [
      { value: "rename", label: "改名", icon: <PencilLine size={14} />, separatorBefore: boxCount > 1, onSelect: () => setRenaming(thumb.saved!.id) },
      { value: "delete", label: "删除", icon: <Trash2 size={14} />, tone: "danger" as const, onSelect: () => void remove(thumb.saved!) }
    ] : [])
  ];

  return (
    <div className="chalklee-question-settings chalklee-question-settings-panel chalklee-box-style-panel" role="group" aria-label="框的样式"
      onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
      {inspector.askAssistant ? <ChalkLeeStyleAsk onAsk={wish => inspector.askAssistant?.(`给${kindName ? `文档里所有“${kindName}”` : "这个框"}设计一个新样式：${wish}`)} /> : null}
      {/* The looks first, in a row under the line to ChalkLee AI as every kind's are; 全部 shows them in their groups. */}
      <div className={`${GALLERY} chalklee-look-choices-host`}>
        {galleryCss ? <style>{galleryCss}</style> : null}
        <ChalkLeeLookChoices title="样式" label={`${kindName || "框"}的样式`} current={currentName ?? ""} colour={boxColour} all={() => <div className="chalklee-look-choices-all">
          {/* 我的样式 and 预设样式 are sections like the rest of the right pane; the presets' groups are captions inside. */}
          {sections.map(section => (
            <section key={section.title} className="chalklee-inspector-section" aria-label={section.title}>
              <header><strong>{section.title}</strong></header>
              {section.groups.map(group => (
                <div key={group.title} className="chalklee-box-style-group" role="group" aria-label={group.title}>
                  {group.kind === "preset" ? <small>{group.title}</small> : null}
                  <div className="chalklee-box-style-thumbs">
                    {group.kind === "mine" && canSaveCurrent ? <BoxStyleSaveTile styleKey={CURRENT_KEY} title={currentTitle} style={currentStyle!}
                      onSave={() => void save(currentTitle, currentStyle!)} /> : null}
                    {group.thumbs.map(thumb => thumbOf(thumb))}
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>}>
          {sections.flatMap(section => section.groups.flatMap(group => [
            ...(group.kind === "mine" && canSaveCurrent ? [<BoxStyleSaveTile key="save" styleKey={CURRENT_KEY} title={currentTitle} style={currentStyle!}
              onSave={() => void save(currentTitle, currentStyle!)} />] : []),
            ...group.thumbs.map(thumb => thumbOf(thumb))
          ]))}
        </ChalkLeeLookChoices>
      </div>
      {kindKey ? <div className="chalklee-property-card">
        <TypeNameRow value={kindWord} onChange={name => apply(chalkLeeRenameBoxKindTransaction(editor.state, kindKey, name))} />
      </div> : null}
      {numbering ? <div className="chalklee-property-card chalklee-box-numbering">
        {/* Around a single question, the number is the question's: its 题类 gives it, and the box can print it as its title. */}
        {numbering.questions === 1 ? <div className="chalklee-property-row" title="框的标题处印里面这道题的题号，如例1；题号由题类编">
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>标题显示题号</span>
          <SettingsSwitch label="标题显示题号" checked={numbering.on} onChange={on => apply(chalkLeeBoxNumberingTransaction(editor.state, boxId, on))} />
        </div> : <div className="chalklee-property-row" title="这一种从 1 起编号，如方法1、方法2">
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>单独编号</span>
          <SettingsSwitch label="单独编号" checked={numbering.on} onChange={on => apply(chalkLeeBoxNumberingTransaction(editor.state, boxId, on))} />
        </div>}
        {numbering.category !== null ? <button type="button" className="chalklee-property-row chalklee-property-link" disabled={!onOpenCategory}
          title="编号写法在题类里改" onClick={() => onOpenCategory?.(numbering.category!)}>
          <Hash size={16} strokeWidth={1.75} aria-hidden="true" /><span>题号</span>
          <small>{chalkLeeCategoryNameIn(editor.state.doc, numbering.category)}　{chalkLeeCategoryFirstNumber(editor.state.doc, numbering.category)}</small>
          {onOpenCategory ? <ChevronRight size={14} aria-hidden="true" /> : null}
        </button>
        : numbering.on && numbering.questions !== 1 ? <div className="chalklee-property-row" title="1-1 接着前一个单独编号的框编，如例1后的变式1-1、变式1-2">
          <Hash size={16} strokeWidth={1.75} aria-hidden="true" /><span>编号</span>
          <AppSelect className="chalklee-property-select" label="编号" menuWidth="fit" menuAlign="end" value={numberFormatValue(currentStyle?.frame)}
            options={NUMBER_FORMATS.map(({ value, format }) => ({ value, label: chalkLeeFrameNumberSample(word, format) }))}
            onChange={value => apply(chalkLeeBoxNumberFormatTransaction(editor.state, boxId, NUMBER_FORMATS.find(item => item.value === value)?.format ?? {}))} />
        </div> : null}
        {numbering.questions || solutions !== "document" ? <div className="chalklee-property-row" title="这一种里题目的答案和解析">
          <CircleCheck size={16} strokeWidth={1.75} aria-hidden="true" /><span>答案解析</span>
          <AppSelect className="chalklee-property-select" label="答案解析" menuWidth="fit" menuAlign="end" value={solutionsValue} options={solutionOptions}
            onChange={value => value !== CUSTOM && apply(chalkLeeBoxSolutionsTransaction(editor.state, boxId,
              value === FOLLOW_DOCUMENT ? null : CHALKLEE_SOLUTION_PRESETS.find(preset => preset.id === value) ?? null))} />
        </div> : null}
      </div> : null}
      {menu ? <AppContextMenu x={menu.x} y={menu.y} label={`${menu.thumb.shown}的操作`} items={menuItems(menu.thumb)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/** A badge (胶囊's 例 1): no frame, only the number set apart in the margin, which prints no 【】 round it. */
export function chalkLeeBoxStyleIsBadge(style: ChalkLeeBoxStyle | undefined) {
  return /frame-bracket\][^}]*display: none/.test(style?.css ?? "");
}

/**
 * The frames a class of questions can be drawn in (二类题 in 例题框): none, or one from the document, 我的样式 or the
 * presets. Each thumbnail reads as its questions will, with `sample` (例1) on its title; a class with no number on its
 * frame (一类题) has no title and is offered no badges, which would be only an empty title.
 */
export function ChalkLeeFrameGallery({ editor, current, sample, onPick }: {
  editor: Editor;
  /** The style the class is drawn in now; null for none. */
  current: string | null;
  /** What the frame's title says (例1); empty for a class that keeps its numbers before the stem. */
  sample: string;
  onPick(choice: ChalkLeeBoxStyleChoice | null): void;
}) {
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const [saved] = useSavedBoxStyles();
  const ownStyles = layout?.boxStyles;
  const sections = useMemo(() => {
    let index = 0;
    const thumb = (choice: ChalkLeeBoxStyleChoice, title: string) => ({ key: `frame-${index++}`, title, choice, current: choice.name === current });
    // The document's own frames, each look once: a template copies a look under several names (例 and 例 numbered).
    const ownLooks = new Map<string, ReturnType<typeof thumb>>();
    for (const [name, style] of Object.entries(ownStyles ?? {})) {
      if (name.startsWith(CHALKLEE_BOX_STYLE_PREVIEW_NAME)) continue;
      if (!sample && name !== current && chalkLeeBoxStyleIsBadge(style)) continue;
      const item = thumb({ name, style }, style.name ?? (style.frame?.label || (name === layout?.boxStyleRef ? "默认" : "未命名")));
      const look = drawnLookOf(style);
      if (!ownLooks.has(look) || item.current) ownLooks.set(look, item);
    }
    const own = [...ownLooks.values()];
    // A copy of a preset or of 我的样式 in the document is shown where it came from.
    const copied = new Set(own.map(item => drawnLookOf(item.choice.style)));
    const fresh = (items: ReturnType<typeof thumb>[]) => items.filter(item => item.current || !copied.has(drawnLookOf(item.choice.style)));
    const mine = fresh([...(saved ?? [])].reverse().map(item => thumb(savedChoice(item), item.name)))
      .filter(item => sample || item.current || !chalkLeeBoxStyleIsBadge(item.choice.style));
    return [
      ...(own.length ? [{ title: "本文档", groups: [{ title: "", thumbs: own }] }] : []),
      ...(mine.length ? [{ title: "我的样式", groups: [{ title: "", thumbs: mine }] }] : []),
      { title: "预设样式", groups: CHALKLEE_BOX_PRESET_GROUPS.map(group => ({ title: group,
        thumbs: fresh(CHALKLEE_BOX_PRESETS.filter(preset => preset.group === group).map(preset => thumb({ name: chalkLeeBoxPresetStyleName(preset.id), style: preset.style }, preset.name))) })) }
    ];
  }, [saved, current, sample, ownStyles, layout?.boxStyleRef]);
  const css = useMemo(() => chalkLeeBoxStylesCss(Object.fromEntries(sections.flatMap(section => section.groups.flatMap(group => group.thumbs)).map(item => [item.key, item.choice.style])),
    `.${GALLERY}`, { keepControls: false }), [sections]);
  const thumbs = sections.flatMap(section => section.groups.flatMap(group => group.thumbs));
  // Not every look is a frame: a badge only sets the number apart. So the row is the class's 样式, and the first is 无.
  const none = <button type="button" className="chalklee-box-style-thumb" aria-pressed={!current} title="不加框，题号写在题干前" onClick={() => onPick(null)}>
    <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
      <section className="chalklee-box" style={{ border: 0, background: "none" }}><div className="chalklee-box-content"><i /><i /><i /></div></section>
    </span>
    <small>无</small>
  </button>;
  const thumbButton = (item: (typeof thumbs)[number]) => (
    <button key={item.key} type="button" className="chalklee-box-style-thumb" aria-pressed={item.current} title={item.title} onClick={() => onPick(item.choice)}>
      <BoxStylePaper styleKey={item.key} title={sample} style={item.choice.style} />
      <small>{item.title}</small>
    </button>
  );
  // The look in use in a colour of the teacher's own, kept in the document beside the one it came from.
  const currentStyle = current ? ownStyles?.[current] : undefined;
  const main = currentStyle ? chalkLeeMainColour(currentStyle) : null;
  const colour = currentStyle && main ? { value: null, shown: main, onChange: (color: string | null) => color && onPick({ name: current!, style: chalkLeeInColour(currentStyle, color) }) } : null;
  // In a row under the line to ChalkLee AI, as every kind's looks are; 全部 shows them in their groups.
  return <div className={`${GALLERY} chalklee-look-choices-host`}>
    {css ? <style>{css}</style> : null}
    <ChalkLeeLookChoices title="样式" label="题目的样式" current={current ?? ""} colour={colour} all={() => <div className="chalklee-look-choices-all">
      <div className="chalklee-box-style-thumbs">{none}</div>
      {sections.map(section => (
        <section key={section.title} className="chalklee-inspector-section" aria-label={section.title}>
          <header><strong>{section.title}</strong></header>
          {section.groups.map(group => (
            <div key={group.title} className="chalklee-box-style-group" role="group" aria-label={group.title || section.title}>
              {group.title ? <small>{group.title}</small> : null}
              <div className="chalklee-box-style-thumbs">{group.thumbs.map(thumbButton)}</div>
            </div>
          ))}
        </section>
      ))}
    </div>}>
      {none}
      {thumbs.map(thumbButton)}
    </ChalkLeeLookChoices>
  </div>;
}

/** A framed type's name, the title its blocks print: written down and kept on Enter or leaving the field. */
export function TypeNameRow({ value, onChange, placeholder = "不印标题" }: { value: string; onChange(name: string): void; placeholder?: string }) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) setDraft(value); }, [value]);
  const commit = () => { if (draft.trim() !== value) onChange(draft); };
  return <div className="chalklee-property-row">
    <span>名称</span>
    <input ref={input} type="text" className="chalklee-style-text" maxLength={20} aria-label="名称" value={draft} placeholder={placeholder}
      onChange={event => setDraft(event.currentTarget.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); commit(); input.current?.blur(); }
        if (event.key === "Escape") { event.preventDefault(); setDraft(value); input.current?.blur(); }
      }} />
  </div>;
}
