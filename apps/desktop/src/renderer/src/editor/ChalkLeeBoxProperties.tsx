import { chalkLeeFrameNumberSample, type ChalkLeeBoxFrame, type ChalkLeeBoxStyle, type ChalkLeeTextAppearance } from "@chalklee/format";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { ArrowUp, BookmarkPlus, ChevronRight, CircleCheck, Ellipsis, Hash, ListOrdered, PencilLine, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CHALKLEE_BOX_PRESET_GROUPS, CHALKLEE_BOX_PRESETS, CHALKLEE_FRAMELESS_STYLE, chalkLeeBoxPresetStyleName } from "../../../shared/document/boxPresets";
import { chalkLeeBoxStyleShows } from "../../../shared/document/blockKinds";
import { CHALKLEE_BOX_STYLE_NAME_LIMIT } from "../../../shared/document/boxStyleCheck";
import { chalkLeeSavedBoxStyleName, type SavedBoxStyle } from "../../../shared/document/savedBoxStyle";
import { chalkLeeTemplateCalled } from "../../../shared/document/layouts";
import { CHALKLEE_SOLUTION_PRESETS, chalkLeeBoxSolutionPreset } from "../../../shared/document/solutionPresets";
import { AppContextMenu, type AppContextMenuItem } from "../ui/AppContextMenu";
import { AppSelect } from "../ui/AppSelect";
import { RailSectionIcon } from "../ui/RailSectionIcon";
import { SettingsSwitch } from "../settings/settingsControls";
import { chalkLeeBoxNumberFormatTransaction, chalkLeeBoxLookTransaction, chalkLeeBoxNumbering, chalkLeeBoxNumberingTransaction, chalkLeeBoxSolutionsTransaction, chalkLeeBoxTitleWord, type ChalkLeeBoxNumberFormat } from "./boxNumbering";
import { CHALKLEE_BOX_STYLE_PREVIEW_NAME, chalkLeeApplyBoxStyleToKindTransaction, chalkLeeApplyBoxStyleTransaction, chalkLeeBoxLookForKindTransaction, chalkLeeBoxStylesCss, chalkLeeRestoreBoxLookTransaction, type ChalkLeeBoxStyleChoice } from "./boxStyles";
import { chalkLeeRenameBoxKindTransaction, findChalkLeeBox } from "./extensions/boxNodes";
import { chalkLeeBoxKindMembers, chalkLeeBoxKindReader, chalkLeeBoxStyleTitle, chalkLeeQuestionFrameStyles, chalkLeeTemplateBoxStyles } from "./boxKinds";
import { useChalkLeeInspector } from "./inspectorContext";
import { useChalkLeeTypesetHost, useChalkLeeSubpageLayPage } from "./InspectorSubpage";
import { ChalkLeeKindScope } from "./ChalkLeeKindScope";
import { SavedLookTile } from "./ChalkLeeSavedLooks";
import { ChalkLeeLookChoices } from "./ChalkLeeLookStrip";
import { ChalkLeeStyleParts } from "./ChalkLeeStyleParts";
import { ChalkLeeAlignRow, ChalkLeeParagraphRoomRows, NumberRow } from "./ChalkLeeParagraphRows";
import { ChalkLeeLineHeightRow, ChalkLeeWordRows, ToggleRow, type ChalkLeeWordsPatch } from "./ChalkLeeWordRows";
import { chalkLeeStylePatchProblem, type ChalkLeeStylePatch } from "./paragraphStyleEdits";
import { chalkLeeApplyStyle } from "./styleSteps";
import { useChalkLeeShownLook } from "./shownLook";
import { CHALKLEE_BOX_END_ROOM_PT, CHALKLEE_BOX_SIDE_ROOM_PT, chalkLeeFrameWithRoom, type ChalkLeeFrameRoom } from "./frameCustomization";
import { chalkLeeBlockTextWith } from "../../../shared/document/blockText";
import { chalkLeeDocumentPalette, chalkLeeInColour, chalkLeeMainColour, chalkLeeShippedInPalette } from "../../../shared/document/palettes";
import { chalkLeeCategoryFirstNumber, chalkLeeCategoryNameIn } from "./questionCategories";
import { chalkLeeBoxLabel, chalkLeeBoxStyle, chalkLeeBoxStyleAppearance, chalkLeeBoxStyleName, type ChalkLeeEditorLayout } from "./layoutAppearance";

const GALLERY = "chalklee-box-style-gallery";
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

/** A small box drawn with the same markup and CSS as on the paper, with grey lines for its content, or what is given. */
export function BoxStylePaper({ styleKey, title, style, children }: { styleKey: string; title: string; style: ChalkLeeBoxStyle; children?: ReactNode }) {
  const { runtimeStyle, runtimeFrame } = chalkLeeBoxStyleAppearance(style);
  return (
    <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
      <section className="chalklee-box" data-chalklee-box="" data-box-style={styleKey}
        data-question-frame={runtimeFrame?.labelPosition ?? "top-left"} data-frame-design={runtimeFrame?.design}
        style={runtimeStyle ?? undefined}>
        <span className="chalklee-frame-decoration" data-chalklee-frame-decoration="" />
        {/* No title (普通题's frame) is drawn as the paper draws it: without the gap a title would leave in the line. */}
        {title ? <span className="chalklee-question-frame-label" data-chalklee-frame-label="" data-label-style={runtimeFrame?.labelStyle ?? "plain"}>
          <span className="chalklee-question-frame-label-text">{title}</span>
        </span> : null}
        <div className="chalklee-box-content">{children ?? <><i /><i /><i /></>}</div>
      </section>
    </span>
  );
}

/** A thumbnail with its "…" menu. Hover preview is debounced so sweeping across a grid does not thrash the paper. */
function BoxStyleThumb({ thumb, renaming, onPick, onPreview, onMenu, onRename }: {
  thumb: Thumb; renaming: boolean;
  onPick(): void; onPreview(style: ChalkLeeBoxStyle | null): void;
  /** None where the look has nothing to do with it but to take it. */
  onMenu?(x: number, y: number): void; onRename(name: string | null): void;
}) {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const previewLater = (style: ChalkLeeBoxStyle | null) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => onPreview(style), 100);
  };
  const cancelPreview = () => { window.clearTimeout(timer.current); onPreview(null); };
  return (
    <div className="chalklee-box-style-thumb-cell">
      <button type="button" className="chalklee-box-style-thumb" aria-pressed={thumb.current} title={thumb.shown}
        onMouseEnter={() => previewLater(thumb.choice.style)} onMouseLeave={() => previewLater(null)}
        onFocus={event => { if (event.currentTarget.matches(":focus-visible")) previewLater(thumb.choice.style); }} onBlur={() => previewLater(null)}
        onClick={() => { cancelPreview(); onPick(); }}
        onContextMenu={(event) => { event.preventDefault(); onMenu?.(event.clientX, event.clientY); }}
        onKeyDown={(event) => {
          if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          onMenu?.(rect.left, rect.bottom);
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
      {onMenu ? <button type="button" className="chalklee-box-style-thumb-more" aria-label={`${thumb.shown}的操作`} title="更多操作"
        onClick={(event) => { const rect = event.currentTarget.getBoundingClientRect(); onMenu(rect.left, rect.bottom + 2); }}>
        <Ellipsis size={12} />
      </button> : null}
    </div>
  );
}

/** Describe a style in a sentence; ChalkLee AI designs it for the selected box, cover, contents, header or footer. */
// Longest first; the gradient star beside the field already says it goes to ChalkLee AI.
const ASK_PLACEHOLDERS = ["描述想要的样式，让 ChalkLee AI 设计", "让 ChalkLee AI 设计样式", "描述想要的样式", "描述样式"];

export function ChalkLeeStyleAskBar({ onAsk, placeholders = ASK_PLACEHOLDERS, label = "描述想要的样式，由 ChalkLee AI 设计", scope }: {
  onAsk(text: string): void;
  placeholders?: readonly string[];
  label?: string;
  /** Short scope badge shown in the pinned footer bar so the teacher always sees what ChalkLee AI will adjust. */
  scope?: string;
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
      {scope ? <span className="chalklee-ask-scope" title={`当前作用范围：${scope}`}>{scope}</span> : null}
      <input ref={inputRef} value={text} aria-label={label} placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Escape" && text) { event.preventDefault(); event.stopPropagation(); setText(""); } }} />
      <button type="submit" aria-label="交给 ChalkLee AI" title="交给 ChalkLee AI" disabled={!text.trim()}><ArrowUp size={14} /></button>
    </form>
  );
}

export function ChalkLeeStyleAsk({ onAsk, placeholders = ASK_PLACEHOLDERS, label = "描述想要的样式，由 ChalkLee AI 设计", scope, inline = false }: {
  onAsk(text: string): void;
  placeholders?: readonly string[];
  label?: string;
  /** Short name of the current target, shown as a scope pill in the pinned footer. */
  scope?: string;
  /** Render inline even inside the pinned-footer typeset pane. */
  inline?: boolean;
}) {
  const typesetHost = useChalkLeeTypesetHost();
  const subpageLayPage = useChalkLeeSubpageLayPage();
  const pinned = Boolean(typesetHost?.pinnedAsk && !inline);
  const id = useId();
  const askRef = useRef(onAsk);
  askRef.current = onAsk;
  const stableAsk = useCallback((wish: string) => askRef.current(wish), []);

  useEffect(() => {
    if (!pinned || !typesetHost) return;
    return typesetHost.registerAsk({ id, layPage: subpageLayPage ?? undefined, scope, label, placeholders, onAsk: stableAsk });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned, typesetHost?.registerAsk, id, stableAsk]);

  useEffect(() => {
    if (!pinned || !typesetHost) return;
    typesetHost.updateAsk({ id, layPage: subpageLayPage ?? undefined, scope, label, placeholders, onAsk: stableAsk });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned, typesetHost?.updateAsk, id, subpageLayPage, scope, label, placeholders, stableAsk]);

  if (pinned) return null;
  return <ChalkLeeStyleAskBar onAsk={onAsk} placeholders={placeholders} label={label} />;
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

/** The styles a page's thumbnails draw, in the groups 全部 lists them in. */
type ThumbGroup = { title: string; kind: "template" | "document" | "mine" | "preset"; thumbs: Thumb[] };
/** A frame as it is chosen: how it looks, apart from how it numbers and how the words in it are written. */
const frameLookOf = ({ text: _text, basedOn: _from, appliesTo: _words, spaceBeforePt: _before, spaceAfterPt: _after, ...style }: ChalkLeeBoxStyle) => drawnLookOf(style);
const FRAMELESS = { name: "box.mine-none", style: CHALKLEE_FRAMELESS_STYLE };

/**
 * A kind of framed block's page — 方法, 学习目标 — in 排版, or one of a template's: the template's looks to take whole,
 * then its parts, the frame, the name and the words. `scope` changes the block picked alone. Results show in the
 * editor's notice.
 */
export function ChalkLeeBoxProperties({ editor, boxId, templateName, kind = false, scope, body, css, onOpenCategory, onPreview, onNotice }: {
  editor: Editor; boxId: string;
  /** The template the document is in, whose styles the page starts with. */
  templateName?: string;
  /** 排版: the page of the block's whole kind. A template's page is of the one block that shows the style. */
  kind?: boolean;
  /** Whether the page changes the block picked alone; not offered where it is the only one of its kind. */
  scope?: { alone: boolean; onAlone(alone: boolean): void };
  /** The body text as shown and the template's CSS, which the words in a frame follow until set. */
  body: ChalkLeeTextAppearance;
  css?: string;
  /** Opens a kind of question's page, where the number a block prints for its question is written. */
  onOpenCategory?(category: number): void;
  onPreview(style: ChalkLeeBoxStyle | null): void;
  onNotice(text: string): void;
}) {
  const box = findChalkLeeBox(editor.state.doc, boxId);
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const boxKind = box ? chalkLeeBoxKindReader(editor.state.doc)(box.node.attrs) : null;
  const name = boxKind?.name ?? "", group = boxKind?.group ?? "knowledge";
  const changed = box?.node.attrs.ownStyle === true;
  const alone = Boolean(kind && scope?.alone);
  // Nothing stays previewed once the box is no longer the one shown here.
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => () => previewRef.current(null), []);
  const inspector = useChalkLeeInspector();
  const template = Boolean(inspector.template);
  const [saved, setSaved] = useSavedBoxStyles();
  const [menu, setMenu] = useState<{ thumb: Thumb; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const shown = useChalkLeeShownLook(editor, box ? `.chalklee-box[data-node-id="${boxId.replace(/["\\]/g, "\\$&")}"] > .chalklee-box-content p` : null);

  const currentName = box ? chalkLeeBoxStyleName(layout, box.node.attrs.styleRef) : null;
  const ownStyles = layout?.boxStyles, defaultName = layout?.boxStyleRef;
  const designCss = (editor.state.doc.attrs.runtimeDesign as { css?: string } | null)?.css;
  const palette = useMemo(() => chalkLeeDocumentPalette(designCss), [designCss]);
  const currentStyle = currentName ? ownStyles?.[currentName] : undefined;
  // 样式: the template's looks for such blocks, the one this kind has or was changed from among them.
  const looks = useMemo<Thumb[]>(() => {
    if (!kind) return [];
    const list = chalkLeeTemplateBoxStyles(layout, group);
    if (list.length < 2 && list[0]?.ref !== currentStyle?.basedOn && currentName === list[0]?.ref) return [];
    return list.map(({ ref, name: title }, index) => ({ key: `look-${index}`, title, shown: title, choice: { name: ref, style: ownStyles![ref] }, current: ref === currentName || ref === currentStyle?.basedOn }));
  }, [kind, layout, group, ownStyles, currentName, currentStyle?.basedOn]);
  const groups = useMemo<ThumbGroup[]>(() => {
    let index = 0, found = false;
    const look = frameLookOf(currentStyle ?? chalkLeeBoxStyle(layout, null));
    // One look is in use: where two would be the same, the first of them.
    const thumb = (choice: ChalkLeeBoxStyleChoice, title: string, savedStyle?: SavedBoxStyle): Thumb => {
      const current = !found && frameLookOf(choice.style) === look;
      found ||= current;
      return { key: `thumb-${index++}`, title, shown: title, choice, current, saved: savedStyle };
    };
    // Match saved frames first so the active one stays visible after saving it.
    const mine = [...(saved ?? [])].reverse().map(item => thumb(savedChoice(item), item.name, item));
    // A template's other styles are frames to start from too; a document's kinds take them whole, as 样式.
    const others = template ? chalkLeeTemplateBoxStyles(layout).map(({ ref, name: title }) => thumb({ name: ref, style: ownStyles![ref] }, title)) : [];
    const copied = new Set(mine.map(item => frameLookOf(item.choice.style)));
    const presets = CHALKLEE_BOX_PRESET_GROUPS.map(title => ({ title, kind: "preset" as const, thumbs: [
        // Only the blocks with 正文 may be set as the words round them are: knowledge can always be told from 正文.
        ...title === CHALKLEE_BOX_PRESET_GROUPS[0] && group === "body" ? [thumb(FRAMELESS, "无")] : [],
        // In the document's colours, as everything else put in it is.
        ...CHALKLEE_BOX_PRESETS.filter(preset => preset.group === title).map(preset => thumb({ name: chalkLeeBoxPresetStyleName(preset.id), style: chalkLeeShippedInPalette(preset.style, palette) }, preset.name))
      ].filter(item => !copied.has(frameLookOf(item.choice.style))) }));
    // A hand-edited frame without a preset still needs a selected thumbnail.
    const inDocument = !found && currentStyle && currentName ? [thumb({ name: currentName, style: currentStyle }, "本文档")] : [];
    return [
      ...(mine.length ? [{ title: "我的样式", kind: "mine" as const, thumbs: mine }] : []),
      ...(inDocument.length ? [{ title: "本文档", kind: "document" as const, thumbs: inDocument }] : []),
      ...(others.length ? [{ title: "本模板", kind: "template" as const, thumbs: others }] : []),
      ...presets.filter(item => item.thumbs.length)
    ];
  }, [saved, currentStyle, currentName, ownStyles, template, layout, group, palette]);
  // Scope each thumbnail to its gallery.
  const galleryCss = useMemo(() => chalkLeeBoxStylesCss(
    Object.fromEntries([...looks, ...groups.flatMap(item => item.thumbs)].map(thumb => [thumb.key, thumb.choice.style])),
    `.${GALLERY}`, { keepControls: false }), [looks, groups]);
  if (!box) return null;

  const library = window.chalkLee;
  const fail = (action: string) => (error: unknown) => onNotice(`无法${action}：${error instanceof Error ? error.message : String(error)}`);
  const apply = (transaction: Transaction | null) => chalkLeeApplyStyle(editor, transaction);
  const pick = (choice: ChalkLeeBoxStyleChoice) => apply(kind && !alone ? chalkLeeApplyBoxStyleToKindTransaction(editor.state, boxId, choice)
    : chalkLeeApplyBoxStyleTransaction(editor.state, boxId, choice, alone));
  // A frame changes the frame: the words in it stay as they are written, and the kind is still of its template's style.
  const framed = (choice: ChalkLeeBoxStyleChoice): ChalkLeeBoxStyleChoice => {
    const { text: _text, basedOn: _from, appliesTo: _words, ...style } = choice.style;
    const from = template ? undefined : currentStyle?.basedOn ?? (currentName && chalkLeeTemplateBoxStyles(layout).some(item => item.ref === currentName) ? currentName : undefined);
    return { name: choice.name, style: { ...structuredClone(style), ...currentStyle?.text ? { text: currentStyle.text } : {}, ...from ? { basedOn: from } : {} } };
  };
  const ownLook = (style: ChalkLeeBoxStyle): ChalkLeeBoxStyle => { const { basedOn: _from, appliesTo: _words, ...rest } = style; return rest; };
  const isSaved = (style: ChalkLeeBoxStyle | undefined) => Boolean(style) && (saved ?? []).some(item => frameLookOf(item.style) === frameLookOf(style!));
  const canSaveCurrent = Boolean(saved && currentStyle && !isSaved(currentStyle));
  const numbering = editor.isEditable && !alone ? chalkLeeBoxNumbering(editor.state, boxId) : null;
  // The 编号 row reads as the box's own title would (变式1-1), and the 答案解析 row is for boxes holding questions.
  const word = chalkLeeBoxTitleWord(chalkLeeBoxLabel(layout, box.node.attrs)) || currentStyle?.frame?.label || "例";
  const solutions = chalkLeeBoxSolutionPreset(currentStyle?.css);
  const solutionsValue = solutions === "document" ? FOLLOW_DOCUMENT : solutions?.id ?? CUSTOM;
  const solutionOptions = [
    { value: FOLLOW_DOCUMENT, label: "跟随全文" },
    ...(solutions === null ? [{ value: CUSTOM, label: "自定义", disabled: true }] : []),
    ...CHALKLEE_SOLUTION_PRESETS.map(preset => ({ value: preset.id, label: preset.name }))
  ];
  const sections = [
    ...groups.filter(item => item.kind !== "preset").map(item => ({ title: item.title, groups: [item] })),
    { title: "预设样式", groups: groups.filter(item => item.kind === "preset") }
  ].filter(section => section.groups.length);

  // The frame in use in a colour of the teacher's own.
  const boxMain = currentStyle ? chalkLeeMainColour(currentStyle) : null;
  const boxColour = currentStyle && boxMain ? { value: null, shown: boxMain, onChange: (color: string | null) => {
    if (color) apply(chalkLeeBoxLookTransaction(editor.state, boxId, style => chalkLeeInColour(style, color), alone));
  } } : null;
  const save = (title: string, style: ChalkLeeBoxStyle) => library?.saveBoxStyle({ name: title, style: ownLook(style) })
    .then(items => { setSaved(items); onNotice(`已保存到我的样式：${items[items.length - 1]?.name ?? title}`); }).catch(fail("保存"));
  const remove = (item: SavedBoxStyle) => library?.deleteBoxStyle(item.id)
    .then(items => { setSaved(items); onNotice(`已从我的样式删除“${item.name}”，用过它的文档不受影响`); }).catch(fail("删除"));
  const rename = (item: SavedBoxStyle, next: string | null) => {
    setRenaming(null);
    if (next === null || next.trim() === item.name) return;
    library?.renameBoxStyle(item.id, next).then(setSaved).catch(fail("改名"));
  };
  const menuItems = (thumb: Thumb): AppContextMenuItem[] => [
    ...(library && !thumb.saved && !isSaved(thumb.choice.style) ? [{ value: "save", label: "保存到我的样式", icon: <BookmarkPlus size={14} />, onSelect: () => void save(thumb.title, thumb.choice.style) }] : []),
    ...(thumb.saved ? [
      { value: "rename", label: "改名", icon: <PencilLine size={14} />, onSelect: () => setRenaming(thumb.saved!.id) },
      { value: "delete", label: "删除", icon: <Trash2 size={14} />, tone: "danger" as const, onSelect: () => void remove(thumb.saved!) }
    ] : [])
  ];
  const thumbOf = (thumb: Thumb, choose: (choice: ChalkLeeBoxStyleChoice) => void) => {
    const onMenu = menuItems(thumb).length ? (x: number, y: number) => setMenu({ thumb, x, y }) : undefined;
    return <BoxStyleThumb key={thumb.key} thumb={thumb} onPreview={style => onPreview(style && framedPreview(style))}
      renaming={Boolean(thumb.saved) && renaming === thumb.saved!.id} onPick={() => choose(thumb.choice)} onMenu={onMenu}
      onRename={next => thumb.saved && rename(thumb.saved, next)} />;
  };
  const framedPreview = (style: ChalkLeeBoxStyle) => looks.some(thumb => thumb.choice.style === style) ? style : framed({ name: "", style }).style;
  const frameOf = (thumb: Thumb) => thumbOf(thumb, choice => pick(framed(choice)));
  const currentLook = looks.find(thumb => thumb.current);
  const text = currentStyle?.text ?? {};
  const words = (patch: ChalkLeeWordsPatch | ChalkLeeStylePatch) => apply(chalkLeeBoxLookTransaction(editor.state, boxId, style => {
    const { text: _text, ...rest } = style, next = chalkLeeBlockTextWith(style.text, patch);
    return next ? { ...rest, text: next } : rest;
  }, alone));
  const members = kind && boxKind ? chalkLeeBoxKindMembers(editor.state.doc, boxKind.key).length : 1;
  const styleChanged = Boolean(currentLook && currentLook.choice.name !== currentName);
  const changedParts = new Set(currentLook && styleChanged ? [
    ...frameLookOf(currentLook.choice.style) === frameLookOf(currentStyle ?? chalkLeeBoxStyle(layout, null)) ? [] : ["外框"],
    ...lookOf(currentLook.choice.style.text) === lookOf(currentStyle?.text) ? [] : ["文字"]
  ] : []);
  const partOf = alone ? "这一处" : name;
  const framePart = () => <div className={`${GALLERY} chalklee-look-choices-host`}>
    <ChalkLeeLookChoices title="外框" firstGroup={sections[0]?.title} label={`${name}的外框`} colour={boxColour} saved={isSaved(currentStyle)}
      onSave={canSaveCurrent ? () => void save(name, currentStyle!) : undefined}
      settings={currentStyle ? <FrameRoomRows name={name} style={currentStyle} onChange={room => apply(chalkLeeBoxLookTransaction(editor.state, boxId, style => chalkLeeFrameWithRoom(style, room), alone))} /> : null} all={() => <div className="chalklee-look-choices-all">
      {/* 我的样式 and 预设样式 are sections like the rest of the right pane; the presets' groups are captions inside. */}
      {sections.map(section => (
        <section key={section.title} className="chalklee-inspector-section" aria-label={section.title}>
          {section !== sections[0] ? <header><strong>{section.title}</strong></header> : null}
          {section.groups.map(item => (
            <div key={item.title} className="chalklee-box-style-group" role="group" aria-label={item.title}>
              {item.kind === "preset" ? <small>{item.title}</small> : null}
              <div className="chalklee-box-style-thumbs">
                {item.thumbs.map(frameOf)}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>}>
      {sections.flatMap(section => section.groups.flatMap(item => item.thumbs.map(frameOf)))}
    </ChalkLeeLookChoices>
  </div>;
  const namePart = kind && !alone || numbering ? <section className="chalklee-inspector-section" aria-label="名称">
    <div className="chalklee-property-card chalklee-box-numbering">
      {kind && !alone && boxKind ? <TypeNameRow value={boxKind.word} placeholder="名称" onChange={next => apply(chalkLeeRenameBoxKindTransaction(editor.state, boxKind.key, next))} /> : null}
      {numbering ? <>
        {/* Around a single question, the number is the question's: its kind gives it, and the block can print it as its title. */}
        {numbering.questions === 1 ? <div className="chalklee-property-row" title="标题处印里面这道题的题号，如例1；题号由题目的种类编">
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>标题显示题号</span>
          <SettingsSwitch label="标题显示题号" checked={numbering.on} onChange={on => apply(chalkLeeBoxNumberingTransaction(editor.state, boxId, on))} />
        </div> : <div className="chalklee-property-row" title="这一种从 1 起编号，如方法1、方法2">
          <ListOrdered size={16} strokeWidth={1.75} aria-hidden="true" /><span>单独编号</span>
          <SettingsSwitch label="单独编号" checked={numbering.on} onChange={on => apply(chalkLeeBoxNumberingTransaction(editor.state, boxId, on))} />
        </div>}
        {numbering.category !== null ? <button type="button" className="chalklee-property-row chalklee-property-link" disabled={!onOpenCategory}
          title="编号写法在题目的种类里改" onClick={() => onOpenCategory?.(numbering.category!)}>
          <Hash size={16} strokeWidth={1.75} aria-hidden="true" /><span>题号</span>
          <small>{chalkLeeCategoryNameIn(editor.state.doc, numbering.category)}　{chalkLeeCategoryFirstNumber(editor.state.doc, numbering.category)}</small>
          {onOpenCategory ? <ChevronRight size={14} aria-hidden="true" /> : null}
        </button>
        : numbering.on && numbering.questions !== 1 ? <div className="chalklee-property-row" title="1-1 接着前一个单独编号的编，如例1后的变式1-1、变式1-2">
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
      </> : null}
    </div>
  </section> : null;
  const wordPart = () => <>
    <section className="chalklee-inspector-section" aria-label="框内文字">
      <header>
        <strong>框内文字</strong>
        {Object.keys(text).length ? <button type="button" className="chalklee-property-action" title="去掉这里的文字和段落设置，跟正文一样"
          onClick={() => words(Object.fromEntries(Object.keys(text).map(key => [key, null])))}>恢复成正文</button> : null}
      </header>
      <div className="chalklee-property-card">
        <ChalkLeeWordRows name={name} look={text} shown={shown} body={body} css={css} onPatch={words} />
      </div>
    </section>
    <section className="chalklee-inspector-section" aria-label="段落">
      <header><strong>段落</strong></header>
      <div className="chalklee-property-card">
        <ChalkLeeAlignRow name={name} look={text} shown={shown?.align ?? null} onPatch={words} />
        <ChalkLeeLineHeightRow name={name} look={text} shown={shown} body={body} onPatch={words} />
        <ChalkLeeParagraphRoomRows name={name} look={text} sizePt={text.fontSizePt ?? shown?.sizePt ?? body.fontSizePt} onPatch={patch => { if (!chalkLeeStylePatchProblem(patch)) words(patch); }} />
      </div>
    </section>
  </>;

  const gallery = looks.length ? <div className={`${GALLERY} chalklee-look-choices-host`}>
    <ChalkLeeLookChoices title={`${chalkLeeTemplateCalled(templateName ?? "")}的样式`} detail={currentLook ? styleChanged ? "已改" : null : "自定义"} label={`${name}的样式`}>
      {looks.map(thumb => thumbOf(thumb, pick))}
    </ChalkLeeLookChoices>
  </div> : null;
  // A kind opens with its whole look so the pinned assistant can address it before a part is chosen.
  const overview = kind && !alone ? <>{gallery}{namePart}</> : null;
  return (
    <div className="chalklee-question-settings chalklee-question-settings-panel chalklee-box-style-panel" role="group" aria-label={`${name}的样式`}
      onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
      {kind && scope && (members > 1 || changed) ? <ChalkLeeKindScope name={name} one="只这一处" alone={alone} changed={changed} onAlone={scope.onAlone}
        onRestore={() => apply(chalkLeeRestoreBoxLookTransaction(editor.state, boxId))}
        onForAll={() => { apply(chalkLeeBoxLookForKindTransaction(editor.state, boxId)); scope.onAlone(false); }} /> : null}
      {inspector.askAssistant ? <ChalkLeeStyleAsk scope={alone ? "只这一处" : kind ? `全部${name}` : name} onAsk={wish => inspector.askAssistant?.(alone ? `只给这一处“${name}”设计样式：${wish}` : `给${kind ? `文档里所有“${name}”` : `“${name}”`}设计一个新样式：${wish}`)} /> : null}
      {galleryCss ? <style>{galleryCss}</style> : null}
      {overview ? null : gallery}
      <ChalkLeeStyleParts label={looks.length ? "分项调整" : null} overview={overview} page={kind || template ? "document" : "selection"} ask={!alone} onLeave={() => onPreview(null)}
        restore={currentLook && styleChanged && !alone ? { name: currentLook.title, onRestore: () => pick(currentLook.choice) } : null} parts={[
          { key: "frame", name: "外框", value: groups.flatMap(item => item.thumbs).find(thumb => thumb.current)?.shown ?? currentLook?.shown ?? "自定义",
            changed: changedParts.has("外框"), page: { title: `${partOf}的外框`, content: framePart } },
          { key: "words", name: "文字和段落", changed: changedParts.has("文字"), page: { title: `${partOf}的文字和段落`, content: wordPart } }
        ]} />
      {overview ? null : namePart}
      {menu ? <AppContextMenu x={menu.x} y={menu.y} label={`${menu.thumb.shown}的操作`} items={menuItems(menu.thumb)} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}

/** A badge (胶囊's 例 1): no frame, only the number set apart in the margin, which prints no 【】 round it. */
export function chalkLeeBoxStyleIsBadge(style: ChalkLeeBoxStyle | undefined) {
  return /frame-bracket\][^}]*display: none/.test(style?.css ?? "");
}

/** What a frame in the document is called among the frames for questions. */
const frameTitle = (layout: ChalkLeeEditorLayout | null, name: string, style: ChalkLeeBoxStyle, classNames: ReadonlyMap<string, string>) =>
  classNames.get(drawnLookOf(style)) ?? style.name ?? (style.frame?.label || (name === layout?.boxStyleRef ? "默认" : "未命名"));
/** The template's frames for its kinds of question by their look, the first of two alike. */
const classFrameNames = (classFrames: ReadonlyArray<{ name: string; style: ChalkLeeBoxStyle }> | undefined) =>
  new Map([...classFrames ?? []].reverse().map(item => [drawnLookOf(item.style), item.name]));

/** The frame a kind of question is drawn in now, as its thumbnail is called: 二类, 浅底; 无 without one. */
export function chalkLeeFrameTitleIn(layout: ChalkLeeEditorLayout | null, name: string | null, classFrames?: ReadonlyArray<{ name: string; style: ChalkLeeBoxStyle }>): string {
  const style = name ? layout?.boxStyles?.[name] : undefined;
  return name && style ? frameTitle(layout, name, style, classFrameNames(classFrames)) : "无";
}

/**
 * The frames a kind of question can be drawn in: none, or one from the document, 我的样式 or the
 * presets. A frame's title is the question's own (整体代入求值), so the thumbnails show it as 小标题; a badge, which
 * would be only an empty title, is not offered: how a number looks is the class's 题号.
 */
export function ChalkLeeFrameGallery({ editor, current, classFrames, onPick }: {
  editor: Editor;
  /** The frames of the template's styles for questions, called as the styles are: 二类. */
  classFrames?: ReadonlyArray<{ name: string; style: ChalkLeeBoxStyle }>;
  /** The style the class is drawn in now; null for none. */
  current: string | null;
  onPick(choice: ChalkLeeBoxStyleChoice | null): void;
}) {
  const layout = editor.state.doc.attrs.runtimeLayout as ChalkLeeEditorLayout | null;
  const [saved, setSaved] = useSavedBoxStyles();
  const [error, setError] = useState("");
  const change = (request: Promise<SavedBoxStyle[]>) => {
    setError("");
    void request.then(setSaved).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  const ownStyles = layout?.boxStyles;
  const designCss = (editor.state.doc.attrs.runtimeDesign as { css?: string } | null)?.css;
  const palette = useMemo(() => chalkLeeDocumentPalette(designCss), [designCss]);
  const sections = useMemo(() => {
    let index = 0;
    const thumb = (choice: ChalkLeeBoxStyleChoice, title: string, savedStyle?: SavedBoxStyle) =>
      ({ key: `frame-${index++}`, title, choice, current: choice.name === current, saved: savedStyle });
    // The document's own frames, each look once: a template copies a look under several names (例 and 例 numbered).
    const ownLooks = new Map<string, ReturnType<typeof thumb>>();
    const forQuestions = chalkLeeQuestionFrameStyles(layout);
    const classNames = classFrameNames(classFrames);
    for (const [name, style] of Object.entries(ownStyles ?? {})) {
      if (name.startsWith(CHALKLEE_BOX_STYLE_PREVIEW_NAME)) continue;
      // One that draws nothing is 无.
      if (name !== current && (chalkLeeBoxStyleIsBadge(style) || !chalkLeeBoxStyleShows(style))) continue;
      // What the template has for 知识要点 and 注意 is for them; a question has those meant for one, and the default.
      if (name !== current && name !== layout?.boxStyleRef && !forQuestions.has(name) && style.frame?.label?.trim()) continue;
      const item = thumb({ name, style }, frameTitle(layout, name, style, classNames));
      const look = drawnLookOf(style);
      if (!ownLooks.has(look) || item.current) ownLooks.set(look, item);
    }
    const mine = [...(saved ?? [])].reverse().filter(item => !chalkLeeBoxStyleIsBadge(item.style)).map(item => {
      const entry = thumb(savedChoice(item), item.name, item);
      entry.current = Boolean(ownLooks.get(drawnLookOf(item.style))?.current);
      ownLooks.delete(drawnLookOf(item.style));
      return entry;
    });
    const own = [...ownLooks.values()];
    const copied = new Set([...mine, ...own].map(item => drawnLookOf(item.choice.style)));
    const fresh = (items: ReturnType<typeof thumb>[]) => items.filter(item => !copied.has(drawnLookOf(item.choice.style)));
    return [
      ...(mine.length ? [{ title: "我的样式", groups: [{ title: "", thumbs: mine }] }] : []),
      ...(own.length ? [{ title: "本文档", groups: [{ title: "", thumbs: own }] }] : []),
      { title: "预设样式", groups: CHALKLEE_BOX_PRESET_GROUPS.map(group => ({ title: group,
        thumbs: fresh(CHALKLEE_BOX_PRESETS.filter(preset => preset.group === group).map(preset => thumb({ name: chalkLeeBoxPresetStyleName(preset.id), style: chalkLeeShippedInPalette(preset.style, palette) }, preset.name))) })) }
    ];
  }, [saved, current, ownStyles, layout, classFrames, palette]);
  const css = useMemo(() => chalkLeeBoxStylesCss(Object.fromEntries(sections.flatMap(section => section.groups.flatMap(group => group.thumbs)).map(item => [item.key, item.choice.style])),
    `.${GALLERY}`, { keepControls: false }), [sections]);
  const thumbs = sections.flatMap(section => section.groups.flatMap(group => group.thumbs));
  const none = <button type="button" className="chalklee-box-style-thumb" aria-pressed={!current} title="不加外框" onClick={() => onPick(null)}>
    <span className="chalklee-box-style-thumb-paper" aria-hidden="true">
      <section className="chalklee-box" style={{ border: 0, background: "none" }}><div className="chalklee-box-content"><i /><i /><i /></div></section>
    </span>
    <small>无</small>
  </button>;
  const thumbButton = (item: (typeof thumbs)[number]) => {
    const paper = <BoxStylePaper styleKey={item.key} title="小标题" style={item.choice.style} />;
    const entry = item.saved;
    return entry ? <SavedLookTile key={entry.id} name={entry.name} current={item.current} onPick={() => onPick(item.choice)}
      onRename={next => change(window.chalkLee.renameBoxStyle(entry.id, next))}
      onDelete={() => change(window.chalkLee.deleteBoxStyle(entry.id))}>{paper}</SavedLookTile>
      : <button key={item.key} type="button" className="chalklee-box-style-thumb" aria-pressed={item.current} title={item.title}
        onClick={() => onPick(item.choice)}>{paper}<small>{item.title}</small></button>;
  };
  const active = thumbs.find(item => item.current);
  const save = (item: NonNullable<typeof active>) => {
    const { basedOn, appliesTo, text, ...style } = item.choice.style;
    change(window.chalkLee.saveBoxStyle({ name: item.title, style }));
  };
  // The look in use in a colour of the teacher's own, kept in the document beside the one it came from.
  const currentStyle = current ? ownStyles?.[current] : undefined;
  const main = currentStyle ? chalkLeeMainColour(currentStyle) : null;
  const colour = currentStyle && main ? { value: null, shown: main, onChange: (color: string | null) => color && onPick({ name: current!, style: chalkLeeInColour(currentStyle, color) }) } : null;
  return <div className={`${GALLERY} chalklee-look-choices-host`}>
    {css ? <style>{css}</style> : null}
    <ChalkLeeLookChoices title="外框" firstGroup={sections[0]?.title} label="外框" colour={colour} saved={Boolean(active?.saved)}
      onSave={saved && active && !active.saved ? () => save(active) : undefined}
      settings={currentStyle ? <FrameRoomRows name="外框" style={currentStyle} onChange={room => onPick({ name: current!, style: chalkLeeFrameWithRoom(currentStyle, room) })} /> : null} all={() => <div className="chalklee-look-choices-all">
      {sections.map(section => (
        <section key={section.title} className="chalklee-inspector-section" aria-label={section.title}>
          {section !== sections[0] ? <header><strong>{section.title}</strong></header> : null}
          {section.groups.map(group => (
            <div key={group.title} className="chalklee-box-style-group" role="group" aria-label={group.title || section.title}>
              {group.title ? <small>{group.title}</small> : null}
              <div className="chalklee-box-style-thumbs">
                {section.title === "预设样式" && group === section.groups[0] ? none : null}
                {group.thumbs.map(thumbButton)}
              </div>
            </div>
          ))}
        </section>
      ))}
    </div>}>
      {none}
      {thumbs.map(thumbButton)}
    </ChalkLeeLookChoices>
    {error ? <span role="alert">{error}</span> : null}
  </div>;
}

/** 间距 of a frame: the room round the words in it, how far it stands from what is above and below, and whether its words line up with the body text. */
function FrameRoomRows({ name, style, onChange }: { name: string; style: ChalkLeeBoxStyle; onChange(room: ChalkLeeFrameRoom): void }) {
  const row = (label: string, value: number | undefined, unset: number | string, set: (value: number | null) => void) =>
    <NumberRow key={label} label={label} name={name} field="" value={value} placeholder={String(unset)} limit={72} onPatch={() => {}} onValue={next => set(next === null ? null : Math.min(72, next))} />;
  return <section className="chalklee-inspector-section" aria-label="间距">
    <header><strong>间距</strong></header>
    <div className="chalklee-property-card">
      {row("左右内边距", style.paddingPt?.left, CHALKLEE_BOX_SIDE_ROOM_PT, sidePt => onChange({ sidePt: sidePt ?? CHALKLEE_BOX_SIDE_ROOM_PT }))}
      {row("上下内边距", style.paddingPt?.bottom, CHALKLEE_BOX_END_ROOM_PT, endPt => onChange({ endPt: endPt ?? CHALKLEE_BOX_END_ROOM_PT }))}
      {row("与上文距离", style.spaceBeforePt, "默认", spaceBeforePt => onChange({ spaceBeforePt }))}
      {row("与下文距离", style.spaceAfterPt, "默认", spaceAfterPt => onChange({ spaceAfterPt }))}
      <ToggleRow label="文字与正文对齐" checked={style.textFlush === true} onChange={textFlush => onChange({ textFlush })} />
    </div>
  </section>;
}

/** A framed type's name, the title its blocks print: written down and kept on Enter or leaving the field. */
export function TypeNameRow({ value, onChange, placeholder = "不印标题", label = "名称", maxLength = 20 }: { value: string; onChange(name: string): void; placeholder?: string; label?: string; maxLength?: number }) {
  const [draft, setDraft] = useState(value);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (document.activeElement !== input.current) setDraft(value); }, [value]);
  const commit = () => { if (draft.trim() !== value) onChange(draft); };
  return <div className="chalklee-property-row">
    <span>{label}</span>
    <input ref={input} type="text" className="chalklee-style-text" maxLength={maxLength} aria-label={label} value={draft} placeholder={placeholder}
      onChange={event => setDraft(event.currentTarget.value)} onBlur={commit}
      onKeyDown={event => {
        if (event.key === "Enter") { event.preventDefault(); commit(); input.current?.blur(); }
        if (event.key === "Escape") { event.preventDefault(); setDraft(value); input.current?.blur(); }
      }} />
  </div>;
}
