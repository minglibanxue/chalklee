import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { Check, ChevronDown, Code2, Star, X } from "lucide-react";
import { convertLatexToMarkup, type MathfieldElement } from "mathlive";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { chalkLeeInlineMathEditingKey, chalkLeeInlineMathEditingPlugin, chalkLeeInlineMathSelectedSource } from "./inlineMathEditing";
import { chalkLeeHoldSpaceKey, chalkLeeHoldSpacePlugin } from "./mathHoldSpace";
import { attachChalkLeeMathTyping, attachLetterKeyboard, configureChalkLeeMathTyping, leaveRaisedMark, lettersBeforeCaret, typeMathInLetters, writeNamed, writeOverLetters, type MathOverMark } from "./mathFieldTyping";
import { chalkLeeMathSuggestionsAfter, chalkLeeMathTypingHint, type ChalkLeeMathSuggestion } from "./mathSuggestions";
import { keepMathFavorite, readMathFavorites, writeMathFavorites } from "./mathFavorites";
import {
  CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, CHALKLEE_MATH_EDIT_REQUEST_EVENT, CHALKLEE_MATH_HOST_ATTRIBUTE, CHALKLEE_PENDING_EDITOR_DRAFT_EVENT,
  chalkLeeInlineMathKeyAction, chalkLeeMathCommitTransaction, chalkLeeMathDraftIsPending, chalkLeeMathEditorKeyAction, chalkLeeMathEditorShouldStopKeyPropagation, chalkLeeMathPopoverPosition,
  chalkLeeMathTarget, mapChalkLeeMathTarget, readChalkLeeMathFieldValue, setChalkLeeMathFieldValue,
  type ChalkLeeMathCaret, type ChalkLeeMathEditRequest, type ChalkLeeMathOpeningKey, type ChalkLeeMathTarget
} from "./mathEditing";

// The stylesheet serves the bundled fonts. Set this before creating a math field. Fields make no sounds.
const mathField = globalThis.customElements?.get("math-field") as typeof MathfieldElement | undefined;
if (mathField) { mathField.fontsDirectory = null; mathField.soundsDirectory = null; typeMathInLetters(mathField); }

/** `inPlace`: an inline formula, written in the line itself; `replaced`: selected text the new formula starts from and replaces. */
type Session = { key: string; target: ChalkLeeMathTarget; initialLatex: string; inPlace: boolean; replaced: { from: number; to: number } | null };

/** One editor per document, outside paper zoom and ProseMirror's editable DOM. */
/** `toolbar`: where a formula written in the line shows its tools, over the editor's text tools; without it they float above the line. */
export function ChalkLeeMathEditingHost({ editor, active, toolbar = null, onSave, onNotice }: {
  editor: Editor; active: boolean; toolbar?: HTMLElement | null; onSave(): void; onNotice(message: string): void;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const draftRef = useRef("");
  const readDraftRef = useRef<(() => string) | null>(null);
  const callbacks = useRef({ finish, open });
  callbacks.current = { finish, open };

  function notify(pending: boolean, key = sessionRef.current?.key) {
    if (key && !editor.isDestroyed) editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_PENDING_EDITOR_DRAFT_EVENT, { detail: { key, pending } }));
  }

  /** `then`: Backspace or Delete, going on deleting into the text beside the formula once it is done. */
  function finish(apply: boolean, focus: boolean, value = readDraftRef.current?.() ?? draftRef.current, side: "after" | "before" = "after", then?: ChalkLeeMathOpeningKey) {
    const current = sessionRef.current;
    if (!current || editor.isDestroyed) return;
    sessionRef.current = null;
    setSession(null);
    // A formula emptied is removed, as deleting its last character in the line would.
    const transaction = apply ? chalkLeeMathCommitTransaction(editor.state, current.target, value, focus, { side, removeEmpty: true }) : null;
    if (transaction) {
      transaction.setMeta(chalkLeeInlineMathEditingKey, null);
      editor.view.dispatch(focus ? transaction.scrollIntoView() : transaction);
      if (transaction.docChanged) editor.view.dispatch(closeHistory(editor.state.tr));
      if (then) editor.commands.keyboardShortcut(then);
    } else {
      if (apply && value.trim()) onNotice("原公式位置已变化，请重新选择位置后编辑");
      const clear = editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, null);
      if (focus) {
        const target = current.target;
        const node = target.kind === "edit" ? editor.state.doc.nodeAt(target.position) : null;
        // Leaving a formula in the line puts the caret beside it, so typing goes on instead of replacing it; Escape
        // leaves it selected, to be deleted or copied whole.
        const selection = target.kind === "edit" && node?.type.name === target.nodeType
          ? current.inPlace && apply ? TextSelection.create(editor.state.doc, side === "before" ? target.position : target.position + node.nodeSize)
            : NodeSelection.create(editor.state.doc, target.position)
          : target.bookmark.resolve(editor.state.doc);
        clear.setSelection(selection);
      }
      if (chalkLeeInlineMathEditingKey.getState(editor.state) || focus) editor.view.dispatch(clear);
    }
    notify(false, current.key);
    if (focus) window.requestAnimationFrame(() => { if (!editor.isDestroyed && activeRef.current) editor.view.focus(); });
  }

  function open(request: ChalkLeeMathEditRequest) {
    if (!active) return;
    finish(true, false);
    // Asking for a formula while one is selected edits it instead of writing a new one over it.
    const selection = editor.state.selection;
    if (request.kind === "insert-inline" && selection instanceof NodeSelection && selection.node.type.name === "mathInline") request = { kind: "edit", position: selection.from };
    const target = chalkLeeMathTarget(editor.state, request);
    if (!target) return;
    const inPlace = target.kind === "insert-inline" || (target.kind === "edit" && target.nodeType === "mathInline");
    // Text selected before asking for a formula is its starting source, as when a formula was typed as plain text.
    const selected = inPlace && target.kind === "insert-inline" ? chalkLeeInlineMathSelectedSource(editor.state) : null;
    const initialLatex = target.kind === "edit" ? target.originalLatex : selected?.text ?? "";
    const next = { key: `math_${crypto.randomUUID()}`, target, initialLatex, inPlace, replaced: selected ? { from: selected.from, to: selected.to } : null };
    draftRef.current = initialLatex;
    sessionRef.current = next;
    setSession(next);
  }

  // The field written in the line is shown by a decoration; nothing enters the document until the formula is done.
  useLayoutEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(chalkLeeInlineMathEditingPlugin(() => activeRef.current));
    // Space held in the text starts a formula there, unless one is open already.
    editor.registerPlugin(chalkLeeHoldSpacePlugin(() => activeRef.current && !sessionRef.current, () => callbacks.current.open({ kind: "insert-inline" })));
    const dom = editor.view.dom;
    dom.setAttribute(CHALKLEE_MATH_HOST_ATTRIBUTE, "");
    return () => {
      dom.removeAttribute(CHALKLEE_MATH_HOST_ATTRIBUTE);
      if (!editor.isDestroyed) editor.unregisterPlugin([chalkLeeInlineMathEditingKey, chalkLeeHoldSpaceKey]);
    };
  }, [editor]);

  useLayoutEffect(() => {
    const dom = editor.view.dom;
    const request = (event: Event) => callbacks.current.open((event as CustomEvent<ChalkLeeMathEditRequest>).detail);
    const flush = () => callbacks.current.finish(true, active);
    const map = ({ transaction }: { transaction: Transaction }) => {
      const current = sessionRef.current;
      if (!current || !transaction.docChanged) return;
      const target = mapChalkLeeMathTarget(current.target, transaction);
      if (target) current.target = target;
      else callbacks.current.finish(false, false);
    };
    dom.addEventListener(CHALKLEE_MATH_EDIT_REQUEST_EVENT, request);
    dom.addEventListener(CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, flush);
    editor.on("transaction", map);
    return () => {
      dom.removeEventListener(CHALKLEE_MATH_EDIT_REQUEST_EVENT, request);
      dom.removeEventListener(CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, flush);
      editor.off("transaction", map);
    };
  }, [editor, active]);

  useEffect(() => { if (!active) callbacks.current.finish(true, false); }, [active]);

  if (!session) return null;
  const target = session.target;
  if (session.inPlace) {
    return <InlineMathSession key={session.key} editor={editor} toolbar={toolbar} sessionKey={session.key} initialLatex={session.initialLatex}
      editing={target.kind === "edit"} replaced={session.replaced} caret={target.kind === "edit" ? target.caret ?? "end" : "end"}
      openingKey={target.kind === "edit" ? target.key : undefined}
      position={() => {
        const current = sessionRef.current?.target;
        if (!current) return null;
        return current.kind === "edit" ? current.position : current.bookmark.resolve(editor.state.doc).from;
      }}
      readDraftRef={readDraftRef}
      onChange={value => {
        if (sessionRef.current?.key !== session.key) return;
        draftRef.current = value;
        notify(chalkLeeMathDraftIsPending(value, session.initialLatex));
      }}
      onCommit={(value, focus, side, then) => finish(true, focus, value, side, then)} onCancel={() => finish(false, true)} onSave={onSave} />;
  }
  const inline = target.kind === "insert-inline" || (target.kind === "edit" && target.nodeType === "mathInline");
  return <MathEditorPanel key={session.key} initialLatex={session.initialLatex} inline={inline} inserting={target.kind !== "edit"} readDraftRef={readDraftRef}
    getAnchor={() => {
      const current = sessionRef.current?.target;
      if (!current || editor.isDestroyed) return null;
      if (current.kind === "edit") {
        const dom = editor.view.nodeDOM(current.position) as HTMLElement | null;
        if (dom?.getBoundingClientRect) return dom.getBoundingClientRect();
      }
      const position = current.kind === "insert-block" ? current.position : current.bookmark.resolve(editor.state.doc).from;
      return editor.view.coordsAtPos(position);
    }}
    getText={() => {
      const current = sessionRef.current?.target;
      if (!current || editor.isDestroyed) return null;
      if (current.kind === "edit") {
        const dom = editor.view.nodeDOM(current.position);
        if (dom instanceof Element) return dom;
      }
      const position = current.kind === "insert-block" ? current.position : current.bookmark.resolve(editor.state.doc).from;
      const { node } = editor.view.domAtPos(position);
      return node instanceof Element ? node : node.parentElement;
    }}
    onChange={value => {
      if (sessionRef.current?.key !== session.key) return;
      draftRef.current = value;
      notify(chalkLeeMathDraftIsPending(value, session.initialLatex));
    }}
    onCommit={(value, focus) => finish(true, focus, value)} onCancel={() => finish(false, true)} onSave={onSave} />;
}

/** Structures to write into; `over` marks letters already typed instead, in the line. */
const structures: { label: string; preview: string; latex: string; over?: MathOverMark; more?: boolean; markup: string }[] = [
  { label: "分数", preview: "\\frac{a}{b}", latex: "\\frac{#0}{#?}" },
  { label: "根式", preview: "\\sqrt{x}", latex: "\\sqrt{#0}" },
  { label: "上标", preview: "x^n", latex: "#0^{#?}" },
  { label: "下标", preview: "a_n", latex: "#0_{#?}" },
  { label: "绝对值", preview: "\\left|x\\right|", latex: "\\left|#0\\right|" },
  { label: "方程组", preview: "\\begin{cases}x\\\\y\\end{cases}", latex: "\\begin{cases}#0\\\\#?\\end{cases}" },
  { label: "向量", preview: "\\overrightarrow{AB}", latex: "\\overrightarrow{#0}", over: "vector" as const },
  { label: "弧", preview: "\\overset{\\frown}{AB}", latex: "\\overset{\\frown}{#0}", over: "arc" as const, more: true },
  { label: "上划线", preview: "\\overline{x}", latex: "\\overline{#0}", over: "bar" as const, more: true }
].map(item => ({ ...item, markup: convertLatexToMarkup(item.preview) }));

/** A button's name, and how to type what it writes without it. */
function withHint(label: string, latex: string) {
  const hint = chalkLeeMathTypingHint(latex);
  return hint ? `${label}　打 ${hint}` : label;
}

/** Symbols, the most used first: the line shows as many as fit and the rest are a click away. */
const symbols = [
  ["角", "\\angle", "∠"], ["乘号", "\\times", "×"], ["度", "^{\\circ}", "°"], ["圆周率", "\\pi", "π"], ["三角形", "\\triangle", "△"],
  ["小于等于", "\\le", "≤"], ["垂直", "\\perp", "⊥"], ["大于等于", "\\ge", "≥"], ["所以", "\\therefore", "∴"], ["属于", "\\in", "∈"],
  ["除号", "\\div", "÷"], ["点乘", "\\cdot", "⋅"], ["阿尔法", "\\alpha", "α"], ["箭头", "\\to", "→"], ["平行", "\\parallel", "∥"], ["西塔", "\\theta", "θ"],
  ["无穷大", "\\infty", "∞"], ["斐", "\\varphi", "φ"], ["不等于", "\\ne", "≠"], ["因为", "\\because", "∵"], ["约等于", "\\approx", "≈"],
  ["全等", "\\cong", "≌"], ["相似", "\\backsim", "∽"], ["正负", "\\pm", "±"], ["兰姆达", "\\lambda", "λ"], ["德尔塔", "\\Delta", "Δ"],
  ["贝塔", "\\beta", "β"], ["欧米伽", "\\omega", "ω"], ["缪", "\\mu", "μ"], ["交集", "\\cap", "∩"], ["并集", "\\cup", "∪"],
  ["包含于", "\\subseteq", "⊆"], ["不属于", "\\notin", "∉"], ["空集", "\\varnothing", "∅"], ["推出", "\\Rightarrow", "⇒"], ["等价于", "\\Leftrightarrow", "⇔"],
  ["圆", "\\odot", "⊙"], ["求和", "\\sum_{#?}^{#?}", "∑"], ["积分", "\\int_{#?}^{#?}", "∫"]
];

let mathFacesSheet: CSSStyleSheet | null | undefined;

/**
 * A field being edited sets its words in the faces of the text the formula is in, and so Chinese written outside
 * \text, as the formula shows it once it is done (`chineseAsText`): the field's own math faces, in its shadow root,
 * have no Chinese and would leave it to the system's sans-serif.
 */
function withTextFaces(field: MathfieldElement, text: Element | null) {
  if (!text) return;
  const faces = getComputedStyle(text).fontFamily;
  field.style.setProperty("--text-font-family", faces);
  field.style.setProperty("--chalklee-chinese-font", faces);
  try {
    if (mathFacesSheet === undefined) {
      mathFacesSheet = new CSSStyleSheet();
      mathFacesSheet.replaceSync(".ML__cmr, .ML__mathbf { font-family: KaTeX_Main, var(--chalklee-chinese-font, serif); } .ML__mathit { font-family: KaTeX_Math, var(--chalklee-chinese-font, serif); }");
    }
    const root = field.shadowRoot;
    if (root && mathFacesSheet && !root.adoptedStyleSheets.includes(mathFacesSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, mathFacesSheet];
  } catch { mathFacesSheet = null; }
}

function MathEditorPanel({ initialLatex, inline, inserting, readDraftRef, getAnchor, getText, onChange, onCommit, onCancel, onSave }: {
  initialLatex: string; inline: boolean; inserting: boolean;
  readDraftRef: MutableRefObject<(() => string) | null>;
  getAnchor(): { left: number; top: number; bottom: number } | null;
  /** The text the formula is in, for its faces. */
  getText(): Element | null;
  onChange(value: string): void; onCommit(value: string, focus: boolean): void; onCancel(): void; onSave(): void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<MathfieldElement | null>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);
  const sourceToggleRef = useRef<HTMLButtonElement>(null);
  const lastSurface = useRef<"visual" | "source">("visual");
  const syncedVisual = useRef({ source: initialLatex, canonical: "" });
  const [draft, setDraft] = useState(initialLatex);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  const current = useRef({ draft, getAnchor, onCommit, onCancel, readDraft });
  current.current = { draft, getAnchor, onCommit, onCancel, readDraft };
  const id = useRef(`chalklee-math-${crypto.randomUUID()}`).current;

  function readDraft() {
    if (lastSurface.current === "source" && sourceRef.current) return sourceRef.current.value;
    if (!fieldRef.current) return current.current.draft;
    const value = readChalkLeeMathFieldValue(fieldRef.current);
    // Merely opening a formula must not normalize or discard its original source.
    return value === syncedVisual.current.canonical ? syncedVisual.current.source : value;
  }

  function syncVisual(value: string) {
    if (!fieldRef.current) return;
    setChalkLeeMathFieldValue(fieldRef.current, value);
    syncedVisual.current = { source: value, canonical: readChalkLeeMathFieldValue(fieldRef.current) };
  }

  const change = (value: string) => { current.current.draft = value; setDraft(value); onChange(value); };
  const names = useMathNameList(() => change(readDraft()));
  useLayoutEffect(() => {
    const panel = panelRef.current, field = fieldRef.current;
    if (!panel || !field) return;
    readDraftRef.current = () => current.current.readDraft();
    panel.popover = "manual";
    panel.showPopover();
    field.mathVirtualKeyboardPolicy = "manual";
    field.menuItems = [];
    field.popoverPolicy = "off";
    field.setAttribute("placeholder", "\\text{输入公式}");
    configureChalkLeeMathTyping(field);
    withTextFaces(field, getText());
    syncVisual(initialLatex);
    const position = () => {
      const anchor = current.current.getAnchor();
      if (!anchor) return;
      const rect = chalkLeeMathPopoverPosition(anchor, { width: window.innerWidth, height: window.innerHeight }, panel.offsetHeight || 340);
      Object.assign(panel.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, maxHeight: `${rect.maxHeight}px` });
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(panel) && !names.contains(path)) current.current.onCommit(current.current.readDraft(), false);
    };
    document.addEventListener("pointerdown", outside, true);
    const focusOut = (event: Event) => {
      event.preventDefault();
      if ((event as CustomEvent<{ direction: string }>).detail.direction === "backward") panel.querySelector<HTMLButtonElement>(".chalklee-math-more-symbols")?.focus();
      else sourceToggleRef.current?.focus();
    };
    field.addEventListener("focus-out", focusOut);
    // Space outside every box is done, as Enter is; both are read after the typing rules, which may take them.
    const done = () => { if (!inserting || current.current.readDraft().trim()) current.current.onCommit(current.current.readDraft(), true); };
    const detachNames = names.attach(field, panel);
    const detachTyping = attachChalkLeeMathTyping(field, panel, done);
    const detachKeyboard = attachLetterKeyboard(field, panel);
    const keys = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.composedPath().includes(field)) return;
      if (field.mode === "latex" && !event.metaKey && !event.ctrlKey) return;
      const action = chalkLeeMathEditorKeyAction(event, "visual");
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      if (action === "cancel") current.current.onCancel(); else done();
    };
    panel.addEventListener("keydown", keys, true);
    const frame = window.requestAnimationFrame(() => { field.focus(); field.position = field.lastOffset; });
    return () => {
      readDraftRef.current = null;
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      document.removeEventListener("pointerdown", outside, true);
      field.removeEventListener("focus-out", focusOut);
      detachNames();
      detachTyping();
      detachKeyboard();
      panel.removeEventListener("keydown", keys, true);
      if (panel.matches(":popover-open")) panel.hidePopover();
    };
  }, []);

  function insert(latex: string) {
    const field = fieldRef.current;
    if (!field) return;
    // Source mode keeps its own text selection; visual mode keeps MathLive's cursor.
    if (lastSurface.current === "source" && sourceRef.current) {
      const source = sourceRef.current;
      const from = source.selectionStart, to = source.selectionEnd;
      const selected = source.value.slice(from, to);
      const fragment = latex.replace(/#0/g, () => selected).replace(/#\?/g, "");
      const value = source.value.slice(0, from) + fragment + source.value.slice(to);
      change(value);
      syncVisual(value);
      window.requestAnimationFrame(() => {
        source.focus();
        const empty = fragment.indexOf("{}");
        const caret = from + (empty >= 0 ? empty + 1 : fragment.length);
        source.setSelectionRange(caret, caret);
      });
      return;
    }
    field.insert(latex, { format: "latex", selectionMode: "placeholder", focus: true, feedback: false });
    change(readDraft());
  }

  return <><div ref={panelRef} id={id} className="chalklee-math-editor" role="dialog" aria-labelledby={`${id}-title`}
    onBlur={event => {
      if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as globalThis.Node)) onCommit(readDraft(), false);
    }}
    onKeyDownCapture={event => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
        event.preventDefault(); event.stopPropagation(); onSave();
      }
    }}
    onKeyDown={event => {
      if (chalkLeeMathEditorShouldStopKeyPropagation(event.nativeEvent)) event.stopPropagation();
      if (event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.preventDefault(); onCancel();
      }
    }}>
    <div className="chalklee-math-editor-header">
      <strong id={`${id}-title`}>{inserting ? "插入公式" : "编辑公式"}</strong>
      <span className="chalklee-math-kind">{inline ? "行内公式" : "独立公式"}</span>
      <button type="button" className="chalklee-math-close" aria-label="取消公式编辑" title="取消（Esc）" onClick={onCancel}><X size={16} /></button>
    </div>
    <div className="chalklee-math-structures" role="group" aria-label="常用公式结构">
      {structures.map(item => <button key={item.label} type="button" aria-label={`插入${item.label}`} title={withHint(item.label, item.latex)}
        onMouseDown={event => event.preventDefault()} onClick={() => insert(item.latex)}>
        <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: item.markup }} /><span>{item.label}</span>
      </button>)}
    </div>
    <div className="chalklee-math-symbols" role="group" aria-label="常用数学符号">
      {symbols.slice(0, symbolsOpen ? symbols.length : 10).map(([label, latex, glyph]) => <button key={label} type="button" aria-label={`插入${label}`} title={withHint(label, latex)}
        onMouseDown={event => event.preventDefault()} onClick={() => insert(latex)}>{glyph}</button>)}
      <button type="button" className="chalklee-math-more-symbols" aria-label={symbolsOpen ? "收起更多符号" : "更多数学符号"} aria-expanded={symbolsOpen}
        onMouseDown={event => event.preventDefault()} onClick={() => setSymbolsOpen(!symbolsOpen)}><ChevronDown size={14} /></button>
    </div>
    {symbolsOpen ? <MathFavorites formula={draft} onInsert={insert} /> : null}
    <math-field ref={element => { fieldRef.current = element as MathfieldElement | null; }}
      aria-label="可视化公式输入" aria-describedby={`${id}-hint`} tabIndex={0}
      onFocus={() => { lastSurface.current = "visual"; }}
      onInput={() => change(readDraft())} />
    <div className="chalklee-math-input-hint" id={`${id}-hint`}>空格跳出分数、根号和上下标，打拼音可找符号</div>
    <button ref={sourceToggleRef} type="button" className="chalklee-math-source-toggle" aria-expanded={sourceOpen} aria-controls={`${id}-source`}
      onClick={() => {
        setSourceOpen(!sourceOpen);
        window.requestAnimationFrame(() => { if (!sourceOpen) sourceRef.current?.focus(); else fieldRef.current?.focus(); });
      }}><Code2 size={14} />LaTeX 源码<ChevronDown size={13} /></button>
    {sourceOpen ? <label className="chalklee-math-latex-source" id={`${id}-source`}>
      <textarea ref={sourceRef} aria-label="LaTeX 源码" spellCheck={false} autoCapitalize="off" autoComplete="off" rows={3} value={draft}
        onFocus={() => { lastSurface.current = "source"; }}
        onChange={event => { change(event.target.value); syncVisual(event.target.value); }}
        onKeyDown={event => {
          const action = chalkLeeMathEditorKeyAction(event.nativeEvent, "source");
          if (!action) return;
          event.preventDefault(); event.stopPropagation();
          if (action === "cancel") onCancel(); else if (!inserting || draft.trim()) onCommit(event.currentTarget.value, true);
        }} />
    </label> : null}
    <div className="chalklee-math-editor-actions">
      <span>{sourceOpen ? "⌘/Ctrl+Enter 完成" : "Enter 完成"}，Esc 取消</span>
      <button type="button" onClick={onCancel}>取消</button>
      <button ref={doneRef} type="button" className="primary" disabled={inserting && !draft.trim()} onClick={() => onCommit(readDraft(), true)}><Check size={14} />完成</button>
    </div>
  </div>{names.list}</>;
}

/**
 * An inline formula written where it stands in the line: the math field takes the formula's place on the paper, at
 * the paper's size, and its structures and symbols take the place of the text tools in the editor's toolbar, or float
 * above it where there is no toolbar. Typing follows the formula typing rules and a list of names under the caret. Enter, Space outside every box, Tab or
 * an arrow key past either end goes back to the text on that side; Escape leaves the formula as it was, selected;
 * Backspace or Delete in an empty field removes it, and at the field's end goes on deleting in the text.
 * `openingKey`: the Backspace or Delete that reached the formula from the text, deleting its character once open.
 */
function InlineMathSession({ editor, toolbar, sessionKey, initialLatex, editing, replaced, caret, openingKey, position, readDraftRef, onChange, onCommit, onCancel, onSave }: {
  editor: Editor; toolbar: HTMLElement | null; sessionKey: string; initialLatex: string; editing: boolean; replaced: { from: number; to: number } | null; caret: ChalkLeeMathCaret;
  openingKey?: ChalkLeeMathOpeningKey;
  position(): number | null;
  readDraftRef: MutableRefObject<(() => string) | null>;
  onChange(value: string): void; onCommit(value: string, focus: boolean, side?: "after" | "before", then?: ChalkLeeMathOpeningKey): void; onCancel(): void; onSave(): void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const [wrapper] = useState(() => {
    const element = document.createElement("span");
    element.className = "chalklee-inline-math-editing";
    element.contentEditable = "false";
    element.append(document.createElement("math-field"));
    return element;
  });
  const field = wrapper.firstElementChild as MathfieldElement;
  const lastSurface = useRef<"visual" | "source">("visual");
  const synced = useRef({ source: initialLatex, canonical: "" });
  const [draft, setDraft] = useState(initialLatex);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [symbolsOpen, setSymbolsOpen] = useState(false);
  // The editor's toolbar, when it shows, holds the tools; they float above the line only where there is none.
  const [slot] = useState(() => toolbar?.isConnected && toolbar.parentElement?.getClientRects().length ? toolbar : null);
  const names = useMathNameList(() => change(readDraft()));
  const moreOpen = useRef(symbolsOpen);
  moreOpen.current = symbolsOpen;
  const current = useRef({ draft, onCommit, onCancel, onSave, onChange, readDraft });
  current.current = { draft, onCommit, onCancel, onSave, onChange, readDraft };

  function readDraft() {
    if (lastSurface.current === "source" && sourceRef.current) return sourceRef.current.value;
    const value = readChalkLeeMathFieldValue(field);
    // Opening a formula must not rewrite its source; an untouched field keeps it as written.
    return value === synced.current.canonical ? synced.current.source : value;
  }
  function syncVisual(value: string) {
    setChalkLeeMathFieldValue(field, value);
    synced.current = { source: value, canonical: readChalkLeeMathFieldValue(field) };
  }
  const change = (value: string) => { current.current.draft = value; setDraft(value); current.current.onChange(value); };

  useLayoutEffect(() => {
    const bar = barRef.current;
    const at = position();
    if (!bar || at === null) return;
    // The field is configured once it is in the line: MathLive works only on a mounted field.
    editor.view.dispatch(editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, { key: sessionKey, position: at, editing, replaced, element: wrapper }));
    if (!wrapper.isConnected) { current.current.onCancel(); return; }
    try {
      field.mathVirtualKeyboardPolicy = "manual";
      field.menuItems = [];
      field.popoverPolicy = "off";
      field.setAttribute("aria-label", editing ? "编辑公式" : "输入公式");
      field.setAttribute("placeholder", "\\text{公式}");
      configureChalkLeeMathTyping(field);
      // Words in the formula keep the face of the line around it while it is edited, as they show once it is done.
      withTextFaces(field, wrapper);
      syncVisual(initialLatex);
    } catch { current.current.onCancel(); return; }
    readDraftRef.current = () => current.current.readDraft();

    const shown = (element: Element | null | undefined): element is Element => Boolean(element?.getClientRects().length);
    const place = slot ? () => {
      // Over the text tools, from after the file, history and insert tools to the paper's modes.
      const box = slot.parentElement?.getBoundingClientRect();
      if (!box) return;
      const before = [".chalklee-toolbar-add-group", ".chalklee-toolbar-history-group", ".chalklee-toolbar-file-group"]
        .map(selector => slot.parentElement?.querySelector(selector)).find(shown);
      const after = slot.parentElement?.querySelector(".chalklee-toolbar-mode-group");
      const left = before ? before.getBoundingClientRect().right - box.left + 2 : 10;
      const right = shown(after) ? box.right - after.getBoundingClientRect().left : 10;
      Object.assign(bar.style, { left: `${left}px`, right: `${right}px` });
      // The list opening below stays inside the toolbar's width, which clips what passes it.
      bar.style.setProperty("--chalklee-math-panel-room", `${Math.max(0, box.width - right - 8)}px`);
    } : () => {
      if (!wrapper.isConnected) return;
      const rect = wrapper.getBoundingClientRect(), height = bar.offsetHeight, width = bar.offsetWidth, gap = 8, margin = 8;
      const above = rect.top - gap - height;
      const top = above >= margin ? above : Math.min(rect.bottom + gap, window.innerHeight - margin - height);
      const left = Math.max(margin, Math.min(rect.left - 6, window.innerWidth - margin - width));
      Object.assign(bar.style, { top: `${top}px`, left: `${left}px` });
    };
    if (!slot) {
      bar.popover = "manual";
      bar.showPopover();
    }
    const resize = new ResizeObserver(place);
    resize.observe(slot?.parentElement ?? wrapper);
    resize.observe(bar);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);

    const leave = (side: "after" | "before", then?: ChalkLeeMathOpeningKey) => current.current.onCommit(current.current.readDraft(), true, side, then);
    const detachNames = names.attach(field, wrapper);
    const detachTyping = attachChalkLeeMathTyping(field, wrapper, () => leave("after"));
    const detachKeyboard = attachLetterKeyboard(field, wrapper);
    // Keys are read before the field acts on them, so Backspace and Delete see the formula as it was.
    // Deleting on from the text through the formula goes on into the text once nothing of the formula is left.
    let deletingThrough = openingKey ?? null;
    const keys = (event: KeyboardEvent) => {
      if (event.key !== deletingThrough && !["Shift", "Meta", "Control", "Alt"].includes(event.key)) deletingThrough = null;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); current.current.onSave(); return; }
      if (event.defaultPrevented || (field.mode === "latex" && event.key !== "Escape")) return;
      const collapsed = field.selectionIsCollapsed;
      const action = chalkLeeInlineMathKeyAction(event, {
        empty: !readChalkLeeMathFieldValue(field).trim(), atStart: collapsed && field.position === 0, atEnd: collapsed && field.position === field.lastOffset
      });
      if (!action) return;
      event.preventDefault();
      // Escape closes the open list of symbols first; the formula is cancelled only by the next.
      if (action === "cancel" && moreOpen.current) setSymbolsOpen(false);
      else if (action === "cancel") current.current.onCancel();
      else if (action === "remove") current.current.onCommit("", true, "before");
      else if (action === "remove-forward") current.current.onCommit("", true, "after");
      else if (action === "delete-before") leave("before", "Backspace");
      else if (action === "delete-after") leave("after", "Delete");
      else leave("after");
    };
    // The document's own shortcuts stay out of the formula.
    const isolate = (event: KeyboardEvent) => event.stopPropagation();
    const moveOut = (event: Event) => {
      event.preventDefault();
      leave((event as CustomEvent<{ direction?: string }>).detail?.direction === "backward" ? "before" : "after");
    };
    const focusOut = (event: Event) => {
      event.preventDefault();
      leave((event as CustomEvent<{ direction?: string }>).detail?.direction === "backward" ? "before" : "after");
    };
    const input = () => {
      lastSurface.current = "visual";
      change(readDraft());
      if (deletingThrough && !readChalkLeeMathFieldValue(field).trim()) current.current.onCommit("", true, deletingThrough === "Backspace" ? "before" : "after");
    };
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(wrapper) && !path.includes(bar) && !names.contains(path)) current.current.onCommit(current.current.readDraft(), false);
    };
    wrapper.addEventListener("keydown", keys, true);
    wrapper.addEventListener("keydown", isolate);
    field.addEventListener("move-out", moveOut);
    field.addEventListener("focus-out", focusOut);
    field.addEventListener("input", input);
    document.addEventListener("pointerdown", outside, true);
    const frame = window.requestAnimationFrame(() => {
      place();
      field.focus();
      const clicked = typeof caret === "object" ? field.getOffsetFromPoint(caret.x, caret.y) : -1;
      field.position = caret === "start" ? 0 : clicked >= 0 ? clicked : field.lastOffset;
      if (!openingKey) return;
      // Reached from the text by deleting: its one character goes, and the formula with it once nothing is left.
      field.executeCommand(openingKey === "Backspace" ? "deleteBackward" : "deleteForward");
      if (deletingThrough && !readChalkLeeMathFieldValue(field).trim()) current.current.onCommit("", true, openingKey === "Backspace" ? "before" : "after");
    });
    return () => {
      readDraftRef.current = null;
      window.cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      detachTyping();
      detachKeyboard();
      detachNames();
      wrapper.removeEventListener("keydown", keys, true);
      wrapper.removeEventListener("keydown", isolate);
      field.removeEventListener("move-out", moveOut);
      field.removeEventListener("focus-out", focusOut);
      field.removeEventListener("input", input);
      document.removeEventListener("pointerdown", outside, true);
      if (bar.matches?.(":popover-open")) bar.hidePopover();
      if (!editor.isDestroyed && chalkLeeInlineMathEditingKey.getState(editor.state)?.key === sessionKey) {
        editor.view.dispatch(editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, null));
      }
    };
  }, []);

  function insert(latex: string) {
    if (lastSurface.current === "source" && sourceRef.current) {
      const source = sourceRef.current;
      const from = source.selectionStart, to = source.selectionEnd;
      const fragment = latex.replace(/#0/g, () => source.value.slice(from, to)).replace(/#\?/g, "");
      const value = source.value.slice(0, from) + fragment + source.value.slice(to);
      change(value);
      syncVisual(value);
      window.requestAnimationFrame(() => {
        source.focus();
        const empty = fragment.indexOf("{}");
        const at = from + (empty >= 0 ? empty + 1 : fragment.length);
        source.setSelectionRange(at, at);
      });
      return;
    }
    field.insert(latex, { format: "latex", selectionMode: "placeholder", focus: true, feedback: false });
    change(readDraft());
  }

  function write(item: (typeof structures)[number]) {
    if (item.over && lastSurface.current !== "source") { writeOverLetters(field, item.over); change(readDraft()); }
    else insert(item.latex);
    setSymbolsOpen(false);
  }
  function writeSymbol(latex: string) {
    insert(latex);
    if (latex.startsWith("^") && !latex.includes("#") && lastSurface.current !== "source") { leaveRaisedMark(field); change(readDraft()); }
  }
  const toggleSource = () => {
    const open = !sourceOpen;
    setSourceOpen(open);
    setSymbolsOpen(false);
    if (!open) { lastSurface.current = "visual"; window.requestAnimationFrame(() => field.focus()); }
    else window.requestAnimationFrame(() => sourceRef.current?.focus());
  };
  const structureButton = (item: (typeof structures)[number]) => <button key={item.label} type="button" className="chalklee-inline-math-structure" aria-label={`插入${item.label}`} title={withHint(item.label, item.latex)}
    onClick={() => write(item)}><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: item.markup }} /></button>;
  const symbolButton = ([label, latex, glyph]: string[]) => <button key={label} type="button" aria-label={`插入${label}`} title={withHint(label, latex)} onClick={() => writeSymbol(latex)}>{glyph}</button>;
  const source = <textarea ref={sourceRef} className="chalklee-inline-math-source" aria-label="LaTeX 源码" spellCheck={false} autoCapitalize="off" autoComplete="off" rows={2} value={draft}
    onFocus={() => { lastSurface.current = "source"; }}
    onChange={event => { change(event.target.value); syncVisual(event.target.value); }}
    onKeyDown={event => {
      const action = chalkLeeMathEditorKeyAction(event.nativeEvent, "source");
      if (!action) return;
      event.preventDefault();
      if (action === "cancel") onCancel(); else onCommit(event.currentTarget.value, true);
    }} />;
  const sourceToggle = <button type="button" className="chalklee-inline-math-source-toggle" aria-pressed={sourceOpen} aria-label="LaTeX 源码" title="LaTeX 源码"
    onClick={toggleSource}><Code2 size={15} strokeWidth={1.9} /></button>;
  const barProps = {
    ref: barRef, role: "toolbar",
    onMouseDown: (event: React.MouseEvent) => { if (!(event.target instanceof HTMLTextAreaElement)) event.preventDefault(); },
    onKeyDown: (event: React.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); onSave(); }
      event.stopPropagation();
    }
  };

  const list = names.list;
  if (slot) {
    // In the toolbar: the structures and as many symbols as fit; all of them, and the source, open below.
    return <>{list}{createPortal(<div {...barProps} className="chalklee-math-toolbar" aria-label="公式工具">
      <div className="chalklee-math-toolbar-items">
        {structures.filter(item => !item.more).map(structureButton)}
        <i className="chalklee-toolbar-separator" aria-hidden="true" />
        {symbols.map(symbolButton)}
      </div>
      <button type="button" className="chalklee-inline-math-more" aria-label="更多结构与符号" title="更多" aria-expanded={symbolsOpen}
        onClick={() => { setSymbolsOpen(!symbolsOpen); setSourceOpen(false); }}><ChevronDown size={15} strokeWidth={1.9} /></button>
      <i className="chalklee-toolbar-separator" aria-hidden="true" />
      {sourceToggle}
      {symbolsOpen ? <div className="chalklee-math-toolbar-panel" role="group" aria-label="更多结构与符号">
        <div className="chalklee-inline-math-bar-row">{structures.map(structureButton)}</div>
        <div className="chalklee-inline-math-bar-row">{symbols.map(symbolButton)}</div>
        <MathFavorites formula={draft} onInsert={latex => { insert(latex); setSymbolsOpen(false); }} />
      </div> : null}
      {sourceOpen ? <div className="chalklee-math-toolbar-panel">{source}</div> : null}
    </div>, slot)}</>;
  }

  return <>{list}<div {...barProps} className="chalklee-inline-math-bar" aria-label="公式结构与符号">
    <div className="chalklee-inline-math-bar-row">
      {structures.filter(item => !item.more || symbolsOpen).map(structureButton)}
      <span className="chalklee-inline-math-bar-divider" aria-hidden="true" />
      {symbols.slice(0, symbolsOpen ? symbols.length : 10).map(symbolButton)}
      <button type="button" className="chalklee-inline-math-more" aria-label={symbolsOpen ? "收起更多符号" : "更多数学符号"} title={symbolsOpen ? "收起" : "更多符号"} aria-expanded={symbolsOpen}
        onClick={() => setSymbolsOpen(!symbolsOpen)}><ChevronDown size={15} strokeWidth={1.9} /></button>
      <span className="chalklee-inline-math-bar-divider" aria-hidden="true" />
      {sourceToggle}
    </div>
    {symbolsOpen ? <MathFavorites formula={draft} onInsert={insert} /> : null}
    {sourceOpen ? source : null}
  </div></>;
}

/**
 * The list of what the letters typed in a formula may name, under the caret. It takes its keys before the field and
 * its typing rules: Space, Enter or Tab writes the highlighted name, the arrows choose, Esc keeps the letters.
 */
function useMathNameList(onWritten: () => void) {
  const [suggest, setSuggest] = useState<MathSuggesting | null>(null);
  const state = useRef<{ shown: MathSuggesting | null; field: MathfieldElement | null; onWritten: () => void }>({ shown: null, field: null, onWritten });
  state.current.onWritten = onWritten;
  const listRef = useRef<HTMLDivElement>(null);
  const show = (next: MathSuggesting | null) => { state.current.shown = next; setSuggest(next); };
  const pick = (index: number) => {
    const { shown, field } = state.current;
    if (!shown?.items[index] || !field) return;
    show(null);
    writeNamed(field, shown.run, shown.items[index].item);
    state.current.onWritten();
  };
  function attach(field: MathfieldElement, host: HTMLElement) {
    state.current.field = field;
    let dismissed: string | null = null, frame = 0;
    const refresh = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const letters = lettersBeforeCaret(field);
        const { skip, items } = letters && letters.letters !== dismissed ? chalkLeeMathSuggestionsAfter(letters.letters) : { skip: 0, items: [] };
        if (!letters || !items.length) { if (state.current.shown) show(null); return; }
        const run = { letters: letters.letters, start: letters.start + skip, end: letters.end };
        const caret = field.shadowRoot?.querySelector(".ML__caret")?.getBoundingClientRect() ?? field.getBoundingClientRect();
        show({ run, items, active: items[0].exact ? 0 : -1, left: caret.left, top: caret.bottom + 6 });
      });
    };
    const keys = (event: KeyboardEvent) => {
      const shown = state.current.shown;
      if (!shown || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || !event.composedPath().includes(field)) return;
      const count = shown.items.length;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault(); event.stopImmediatePropagation();
        show({ ...shown, active: event.key === "ArrowDown" ? (shown.active + 1) % count : shown.active <= 0 ? count - 1 : shown.active - 1 });
      } else if ((event.key === " " || event.key === "Enter" || event.key === "Tab") && shown.active >= 0) {
        event.preventDefault(); event.stopImmediatePropagation();
        pick(shown.active);
      } else if (event.key === "Escape") {
        event.preventDefault(); event.stopImmediatePropagation();
        dismissed = shown.run.letters;
        show(null);
      }
    };
    host.addEventListener("keydown", keys, true);
    field.addEventListener("input", refresh);
    field.addEventListener("selection-change", refresh);
    return () => {
      window.cancelAnimationFrame(frame);
      host.removeEventListener("keydown", keys, true);
      field.removeEventListener("input", refresh);
      field.removeEventListener("selection-change", refresh);
    };
  }
  return {
    attach,
    contains: (path: EventTarget[]) => Boolean(listRef.current && path.includes(listRef.current)),
    list: suggest ? <MathSuggestionList listRef={listRef} suggest={suggest} onPick={pick} /> : null
  };
}

/** The formulas kept at hand on this computer: a click writes one in; the star keeps the formula being written. */
function MathFavorites({ formula, onInsert }: { formula: string; onInsert(latex: string): void }) {
  const [list, setList] = useState(() => readMathFavorites());
  const update = (next: string[]) => { setList(next); writeMathFavorites(next); };
  const value = formula.trim(), kept = list.includes(value);
  return <div className="chalklee-math-favorites" role="group" aria-label="常用公式">
    <span className="chalklee-math-favorites-title">常用</span>
    {list.map(latex => <span key={latex} className="chalklee-math-favorite">
      <button type="button" title={latex} aria-label={`插入常用公式 ${latex}`} onMouseDown={event => event.preventDefault()} onClick={() => onInsert(latex)}>
        <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: favoriteMarkup(latex) }} />
      </button>
      <button type="button" className="chalklee-math-favorite-remove" aria-label="从常用中去掉" title="从常用中去掉"
        onMouseDown={event => event.preventDefault()} onClick={() => update(list.filter(item => item !== latex))}><X size={12} strokeWidth={2} /></button>
    </span>)}
    <button type="button" className="chalklee-math-favorite-keep" disabled={!value || kept} title={kept ? "已在常用中" : undefined}
      onMouseDown={event => event.preventDefault()} onClick={() => update(keepMathFavorite(list, value))}><Star size={14} strokeWidth={1.9} />加入常用</button>
  </div>;
}

const favoriteMarkups = new Map<string, string>();
function favoriteMarkup(latex: string) {
  let markup = favoriteMarkups.get(latex);
  if (markup === undefined) {
    try { markup = convertLatexToMarkup(latex); } catch { markup = latex; }
    favoriteMarkups.set(latex, markup);
  }
  return markup;
}

/** The names the letters typed may mean, at the caret; the highlighted one is written with Space or Enter. */
type MathSuggesting = { run: { letters: string; start: number; end: number }; items: { item: ChalkLeeMathSuggestion; exact: boolean }[]; active: number; left: number; top: number };

const suggestionMarkup = new Map<ChalkLeeMathSuggestion, string>();
const suggestionGlyph = (item: ChalkLeeMathSuggestion) => {
  let markup = suggestionMarkup.get(item);
  if (markup === undefined) {
    markup = item.preview === "" ? "" : convertLatexToMarkup(item.preview ?? item.latex.replace(/#\?/g, "\\placeholder{}"));
    suggestionMarkup.set(item, markup);
  }
  return markup;
};

function MathSuggestionList({ listRef, suggest, onPick }: { listRef: MutableRefObject<HTMLDivElement | null>; suggest: MathSuggesting; onPick(index: number): void }) {
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.popover = "manual";
    list.showPopover();
    return () => { if (list.matches(":popover-open")) list.hidePopover(); };
  }, []);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const margin = 8, height = list.offsetHeight, width = list.offsetWidth;
    const top = suggest.top + height + margin > window.innerHeight ? Math.max(margin, suggest.top - height - 30) : suggest.top;
    Object.assign(list.style, { left: `${Math.max(margin, Math.min(suggest.left - 8, window.innerWidth - width - margin))}px`, top: `${top}px` });
  });
  return <div ref={listRef} className="chalklee-math-suggestions" role="listbox" aria-label="可以写的公式" onMouseDown={event => event.preventDefault()}>
    {suggest.items.map(({ item }, index) => <div key={item.label} role="option" aria-selected={index === suggest.active} className="chalklee-math-suggestion"
      onClick={() => onPick(index)}>
      <span className="chalklee-math-suggestion-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: suggestionGlyph(item) }} />
      <span>{item.label}</span>
      {index === suggest.active ? <kbd>空格</kbd> : null}
    </div>)}
  </div>;
}
