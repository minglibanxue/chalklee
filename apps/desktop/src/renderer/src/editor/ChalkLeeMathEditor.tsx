import { extendFormulaDrag } from "./formulaDrag";
import { hideManualPopover, showManualPopover } from "../ui/manualPopover";
import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { NodeSelection, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { convertLatexToMarkup, type MathfieldElement } from "mathlive";
import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { chalkLeeInlineMathEditingKey, chalkLeeInlineMathEditingPlugin, chalkLeeInlineMathSelectedSource } from "./inlineMathEditing";
import { chalkLeeMathLeftKey, chalkLeeMathLeftPlugin } from "./mathLeft";
import { attachChalkLeeMathTyping, attachLetterKeyboard, configureChalkLeeMathTyping, leaveNumberBox, leaveRaisedMark, lettersBeforeCaret, selectChalkLeeMathRange, selectMathBlank, showCaretInEmptyBox, writeNamed, writeOverLetters, writeScript } from "./mathFieldTyping";
import { chalkLeeMathSuggestionsAfter, type ChalkLeeMathSuggestion } from "./mathSuggestions";
import { chalkLeeMathHeldClasses } from "./mathPunctuation";
import { MathTools, type MathToolsList } from "./MathTools";
import type { MathToolEntry } from "./mathToolEntries";
import {
  CHALKLEE_FLUSH_PENDING_EDITOR_DRAFTS_EVENT, CHALKLEE_MATH_EDIT_REQUEST_EVENT, CHALKLEE_MATH_HOST_ATTRIBUTE, CHALKLEE_PENDING_EDITOR_DRAFT_EVENT,
  blockFormulaSpace, chalkLeeInlineMathKeyAction, chalkLeeMathCommitTransaction, chalkLeeMathDraftIsPending, chalkLeeMathEditorKeyAction,
  chalkLeeMathTarget, mapChalkLeeMathTarget, readChalkLeeMathFieldValue, setChalkLeeMathFieldValue,
  type ChalkLeeMathCaret, type ChalkLeeMathEditRequest, type ChalkLeeMathOpeningKey, type ChalkLeeMathTarget
} from "./mathEditing";
import { chalkLeeElementScale } from "./viewport";
import { standingFormulaAlign } from "../../../shared/document/mathLatex";
import "./mathFieldSetup";

/** `replaced`: selected text the new formula starts from and replaces. */
type Session = { key: string; target: ChalkLeeMathTarget; initialLatex: string; replaced: { from: number; to: number } | null };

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
  /** Typed beside a formula left a moment ago, to be written at its end once it is open again; then written in at once. */
  const typedAhead = useRef("");
  const typeIn = useRef<((text: string) => void) | null>(null);
  const readDraftRef = useRef<(() => string) | null>(null);
  const callbacks = useRef({ finish, open });
  callbacks.current = { finish, open };

  function notify(pending: boolean, key = sessionRef.current?.key) {
    if (key && !editor.isDestroyed) editor.view.dom.dispatchEvent(new CustomEvent(CHALKLEE_PENDING_EDITOR_DRAFT_EVENT, { detail: { key, pending } }));
  }

  /**
   * `then`: Backspace or Delete, going on deleting into the text beside the formula once it is done. `afterNumber`:
   * left with Space from a number ending it, which the next key may still go on with. `onItsLine`: a formula on a
   * line of its own left past one end, the caret going on beside it on its line.
   */
  function finish(apply: boolean, focus: boolean, value = readDraftRef.current?.() ?? draftRef.current, side: "after" | "before" = "after", then?: ChalkLeeMathOpeningKey, afterNumber = false, onItsLine = false) {
    const current = sessionRef.current;
    if (!current || editor.isDestroyed) return;
    sessionRef.current = null;
    typedAhead.current = "";
    setSession(null);
    // A formula emptied is removed, as deleting its last character in the line would.
    const line = onItsLine && current.target.kind === "edit"
      ? { onItsLine: blockFormulaSpace((editor.view.nodeDOM(current.target.position) as HTMLElement | null)?.querySelector("[data-chalklee-block-math]")) } : {};
    const transaction = apply ? chalkLeeMathCommitTransaction(editor.state, current.target, value, focus, { side, removeEmpty: true, ...line }) : null;
    if (transaction) {
      transaction.setMeta(chalkLeeInlineMathEditingKey, null);
      editor.view.dispatch(focus ? transaction.scrollIntoView() : transaction);
      if (transaction.docChanged) editor.view.dispatch(closeHistory(editor.state.tr));
      if (then) editor.commands.keyboardShortcut(then);
      else if (afterNumber && focus && side === "after" && editor.state.selection.$from.nodeBefore?.type.name === "mathInline") {
        editor.view.dispatch(editor.state.tr.setMeta(chalkLeeMathLeftKey, { at: editor.state.selection.from, reopened: false }));
      }
    } else {
      if (apply && value.trim()) onNotice("原公式位置已变化，请重新选择位置后编辑");
      const clear = editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, null);
      if (focus) {
        const target = current.target;
        const node = target.kind === "edit" ? editor.state.doc.nodeAt(target.position) : null;
        // Leaving a formula puts the caret beside it, so typing goes on instead of replacing it; Escape leaves it
        // selected, to be deleted or copied whole.
        const beside = (at: number) => {
          const $at = editor.state.doc.resolve(at);
          return $at.parent.inlineContent ? TextSelection.create(editor.state.doc, at) : Selection.near($at, side === "before" ? -1 : 1);
        };
        const selection = target.kind === "edit" && node?.type.name === target.nodeType
          ? apply ? beside(side === "before" ? target.position : target.position + node.nodeSize) : NodeSelection.create(editor.state.doc, target.position)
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
    // Text selected before asking for a formula is its starting source, as when a formula was typed as plain text.
    const selected = target.kind === "insert-inline" ? chalkLeeInlineMathSelectedSource(editor.state) : null;
    const initialLatex = target.kind === "edit" ? target.originalLatex : selected?.text ?? "";
    const next = { key: `math_${crypto.randomUUID()}`, target, initialLatex, replaced: selected ? { from: selected.from, to: selected.to } : null };
    draftRef.current = initialLatex;
    sessionRef.current = next;
    setSession(next);
  }

  // The field written in the line is shown by a decoration; nothing enters the document until the formula is done.
  useLayoutEffect(() => {
    if (editor.isDestroyed) return;
    editor.registerPlugin(chalkLeeInlineMathEditingPlugin(() => activeRef.current));
    // The key just after Space left a formula ending in a number may still be the formula's.
    editor.registerPlugin(chalkLeeMathLeftPlugin({
      reopen(position, text) {
        typedAhead.current = text;
        callbacks.current.open({ kind: "edit", position, caret: "end" });
        if (!sessionRef.current) typedAhead.current = "";
        return Boolean(sessionRef.current);
      },
      typeAhead(text) { if (typeIn.current) typeIn.current(text); else typedAhead.current += text; }
    }));
    const dom = editor.view.dom;
    dom.setAttribute(CHALKLEE_MATH_HOST_ATTRIBUTE, "");
    return () => {
      dom.removeAttribute(CHALKLEE_MATH_HOST_ATTRIBUTE);
      if (!editor.isDestroyed) editor.unregisterPlugin([chalkLeeInlineMathEditingKey, chalkLeeMathLeftKey]);
    };
  }, [editor]);

  useLayoutEffect(() => {
    const dom = editor.view.dom;
    // Opened at once, before the next frame: the click that opens a formula has selected it, and until the field is
    // marked on the paper the formula would show its outline and buttons (inlineMathEditing.ts).
    const request = (event: Event) => flushSync(() => callbacks.current.open((event as CustomEvent<ChalkLeeMathEditRequest>).detail));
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
  const node = target.kind === "edit" ? editor.state.doc.nodeAt(target.position) : null;
  const row = target.kind === "edit" && target.nodeType === "blockMath" ? editor.view.nodeDOM(target.position) : null;
  const aligned = row instanceof HTMLElement && row.hasAttribute("data-equals-sign");
  const block = target.kind === "insert-block" || (target.kind === "edit" && target.nodeType === "blockMath")
    ? { align: aligned ? "left" : standingFormulaAlign(node?.attrs ?? {}), margin: aligned ? getComputedStyle(row).marginLeft : undefined } : null;
  return <MathSession key={session.key} editor={editor} toolbar={toolbar} sessionKey={session.key} initialLatex={session.initialLatex}
    editing={target.kind === "edit"} block={block} replaced={session.replaced} caret={target.kind === "edit" ? target.caret ?? "end" : "end"}
    openingKey={target.kind === "edit" ? target.key : undefined}
    takeTypedAhead={() => { const typed = typedAhead.current; typedAhead.current = ""; return typed; }}
    onTypedAhead={write => { typeIn.current = write; }}
    position={() => {
      const current = sessionRef.current?.target;
      if (!current) return null;
      return current.kind === "insert-inline" ? current.bookmark.resolve(editor.state.doc).from : current.position;
    }}
    readDraftRef={readDraftRef}
    onChange={value => {
      if (sessionRef.current?.key !== session.key) return;
      draftRef.current = value;
      notify(chalkLeeMathDraftIsPending(value, session.initialLatex));
    }}
    onCommit={(value, focus, side, then, afterNumber, onItsLine) => finish(true, focus, value, side, then, afterNumber, onItsLine)} onCancel={() => finish(false, true)} onSave={onSave} />;
}

let mathFacesSheet: CSSStyleSheet | null | undefined;

/**
 * A field being edited sets its words in the faces of the text the formula is in, and so Chinese written outside
 * \text, as the formula shows it once it is done (`chineseAsText`): the field's own math faces, in its shadow root,
 * have no Chinese and would leave it to the system's sans-serif. Letters and numbers take the text's faces too where
 * the paper sets them so (公式字体, images.css).
 */
function withTextFaces(field: MathfieldElement, text: Element | null) {
  if (!text) return;
  const faces = getComputedStyle(text).fontFamily;
  field.style.setProperty("--text-font-family", faces);
  field.style.setProperty("--chalklee-chinese-font", faces);
  field.toggleAttribute("data-text-letters", text.closest<HTMLElement>(".chalklee-paper")?.dataset.mathFont === "text");
  try {
    if (mathFacesSheet === undefined) {
      mathFacesSheet = new CSSStyleSheet();
      const latin = 'var(--chalklee-latin-font, "Times New Roman")', chinese = "var(--chalklee-chinese-font, serif)";
      mathFacesSheet.replaceSync(`.ML__cmr, .ML__mathbf { font-family: KaTeX_Main, ${chinese}; } .ML__mathit { font-family: KaTeX_Math, ${chinese}; }
        :host([data-text-letters]) :is(.ML__cmr, .ML__mathbf) { font-family: ${latin}, KaTeX_Main, ${chinese}; }
        :host([data-text-letters]) .ML__mathit { font-family: ${latin}, KaTeX_Math, ${chinese}; font-style: italic; }`);
    }
    const root = field.shadowRoot;
    if (root && mathFacesSheet && !root.adoptedStyleSheets.includes(mathFacesSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, mathFacesSheet];
  } catch { mathFacesSheet = null; }
}

/**
 * Opened, a formula leaves the text around it where it was: what the field draws higher, lower or wider than the
 * formula it takes the place of stands out of its box instead of moving the line. Both are measured from the baseline,
 * the foot of MathLive's strut. A formula going on over lines has no one box to keep to.
 */
function keepLineOf(formula: Element | null | undefined, field: MathfieldElement, blockLine: HTMLElement | null) {
  const measure = (box: Element, strut: Element | null | undefined) => {
    const height = strut ? Number.parseFloat(getComputedStyle(strut).height) : 0;
    if (!strut || !height) return null;
    const outer = box.getBoundingClientRect(), foot = strut.getBoundingClientRect(), scale = foot.height / height;
    return { above: (foot.bottom - outer.top) / scale, below: (outer.bottom - foot.bottom) / scale, width: outer.width / scale };
  };
  if (!formula || formula.querySelector("[data-broken]")) return;
  // A standalone formula's padding belongs to the whole line. For inline math the field itself carries it.
  const shown = measure(formula, formula.querySelector(".ML__strut"));
  const drawn = measure(blockLine ?? field, field.shadowRoot?.querySelector(".ML__strut"));
  if (!shown || !drawn) return;
  const keep = (side: "marginTop" | "marginBottom" | "marginRight", room: number) => { if (Math.abs(room) > .05) field.style[side] = `${room.toFixed(2)}px`; };
  keep("marginTop", shown.above - drawn.above);
  keep("marginBottom", shown.below - drawn.below);
  if (!blockLine) keep("marginRight", shown.width - drawn.width);
}

/** The smallest a formula shown going on over lines of text is drawn in one line to write it; one longer scrolls in its field. */
const SMALLEST_IN_LINE = .6;

/**
 * A formula wider than its line stays on the paper while it is written: it is made smaller to fit the line, as the
 * paper shows one on a line of its own. `line` is what holds the formula: its own line, or the paragraph it is in.
 */
function fitToLine(field: MathfieldElement, line: Element | null | undefined, inline: boolean) {
  const rect = line?.getClientRects()[0], drawn = field.shadowRoot?.querySelector(".ML__latex");
  if (!line || !rect || !drawn) return;
  const scale = chalkLeeElementScale(line), style = getComputedStyle(line), px = (value: string) => Number.parseFloat(value) || 0;
  // A formula in the line has 2px either side of it, in the field as on the paper.
  const available = rect.width / scale - px(style.paddingLeft) - px(style.paddingRight) - Math.max(0, px(style.textIndent)) - (inline ? 4 : 0);
  field.style.zoom = "";
  field.style.maxWidth = "none";
  const width = drawn.getBoundingClientRect().width / scale;
  const wanted = available > 0 && width > available ? Math.floor(available / width * 1000) / 1000 : 1;
  const zoom = inline ? Math.max(wanted, SMALLEST_IN_LINE) : wanted;
  field.style.zoom = zoom < 1 ? String(zoom) : "";
  field.style.maxWidth = zoom > wanted ? `${(available / zoom).toFixed(2)}px` : zoom < 1 ? "none" : "";
}

/**
 * A formula written where it stands on the paper: the math field takes the formula's place, at the paper's size, in
 * the line for one in the text or on a line of its own, aligned as the formula is, for one standing alone. Its tools
 * take the place of the text tools in the editor's toolbar, or float above it where there is no toolbar. Typing
 * follows the formula typing rules and a list of names under the caret. Enter, Space outside every box, Tab, an arrow
 * key past either end or “完成” goes back to the text on that side; Escape leaves the formula as it was, selected;
 * Backspace or Delete in an empty field removes it, and in the line, at the field's end, goes on deleting in the text.
 * `openingKey`: the Backspace or Delete that reached the formula from the text, deleting its character once open.
 */
function MathSession({ editor, toolbar, sessionKey, initialLatex, editing, block, replaced, caret, openingKey, takeTypedAhead, onTypedAhead, position, readDraftRef, onChange, onCommit, onCancel, onSave }: {
  editor: Editor; toolbar: HTMLElement | null; sessionKey: string; initialLatex: string; editing: boolean;
  /** A formula on a line of its own, with its alignment. */
  block: { align: string; margin?: string } | null;
  replaced: { from: number; to: number } | null; caret: ChalkLeeMathCaret;
  openingKey?: ChalkLeeMathOpeningKey;
  /** What was typed after the formula to go on with it, taken once to be written at its end. */
  takeTypedAhead(): string;
  /** Where what is still typed after it goes once the field is open, until the session ends. */
  onTypedAhead(write: ((text: string) => void) | null): void;
  position(): number | null;
  readDraftRef: MutableRefObject<(() => string) | null>;
  onChange(value: string): void; onCommit(value: string, focus: boolean, side?: "after" | "before", then?: ChalkLeeMathOpeningKey, afterNumber?: boolean, onItsLine?: boolean): void; onCancel(): void; onSave(): void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  const [wrapper] = useState(() => {
    const element: HTMLElement = document.createElement(block ? "div" : "span");
    // Drawn out of sight first: the formula shows as it is until the field has drawn it (see `shown`).
    element.className = `${block ? "chalklee-block-math-editing" : "chalklee-inline-math-editing"} is-drawing`;
    if (block) { element.style.textAlign = block.align; element.style.marginLeft = block.margin ?? ""; }
    element.contentEditable = "false";
    element.dataset.latex = initialLatex;
    element.append(document.createElement("math-field"));
    return element;
  });
  const field = wrapper.firstElementChild as MathfieldElement;
  const lastSurface = useRef<"visual" | "source">("visual");
  const synced = useRef({ source: initialLatex, canonical: "" });
  const [draft, setDraft] = useState(initialLatex);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [list, setList] = useState<MathToolsList | null>(null);
  const [history, setHistory] = useState({ canUndo: false, canRedo: false });
  // The editor's toolbar, when it shows, holds the tools; they float above the formula only where there is none.
  const [slot] = useState(() => toolbar?.isConnected && toolbar.parentElement?.getClientRects().length ? toolbar : null);
  const names = useMathNameList(() => change(readDraft()));
  const listOpen = useRef(list);
  listOpen.current = list;
  const sourceOpenRef = useRef(sourceOpen);
  sourceOpenRef.current = sourceOpen;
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
  // The formula's height follows what is written in it, as on the paper (公式行距, math.css).
  const change = (value: string) => { current.current.draft = value; wrapper.dataset.latex = value; field.style.marginRight = ""; setDraft(value); current.current.onChange(value); };

  useLayoutEffect(() => {
    const bar = barRef.current;
    const at = position();
    if (!bar || at === null) return;
    // Held to the marks beside it, as the formula is, so that neither changes lines as it opens.
    if (!block) {
      const { doc } = editor.state;
      wrapper.classList.add(...chalkLeeMathHeldClasses(doc.resolve(at).nodeBefore, doc.resolve(replaced?.to ?? (editing ? at + 1 : at)).nodeAfter));
    }
    // The field is configured once it is on the paper: MathLive works only on a mounted field.
    editor.view.dispatch(editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, { key: sessionKey, position: at, editing, replaced, element: wrapper }));
    if (!wrapper.isConnected) { current.current.onCancel(); return; }
    try {
      field.mathVirtualKeyboardPolicy = "manual";
      field.menuItems = [];
      field.popoverPolicy = "off";
      field.setAttribute("aria-label", editing ? "编辑公式" : "输入公式");
      field.setAttribute("placeholder", "\\text{公式}");
      configureChalkLeeMathTyping(field);
      // Words in the formula keep the face of the text around it while it is edited, as they show once it is done.
      withTextFaces(field, wrapper);
      syncVisual(initialLatex);
    } catch { current.current.onCancel(); return; }
    readDraftRef.current = () => current.current.readDraft();

    const place = slot ? () => {
      // Take the whole editor toolbar while writing a formula so the document's buttons stay out of the way.
      Object.assign(bar.style, { left: "0px", right: "0px" });
    } : () => {
      if (!wrapper.isConnected) return;
      const target = block ? wrapper.querySelector("math-field") ?? wrapper : wrapper;
      const rect = target.getBoundingClientRect(), height = bar.offsetHeight, width = bar.offsetWidth, gap = 8, margin = 8;
      const above = rect.top - gap - height;
      const top = above >= margin ? above : Math.min(rect.bottom + gap, window.innerHeight - margin - height);
      const left = Math.max(margin, Math.min(rect.left - 6, window.innerWidth - margin - width));
      Object.assign(bar.style, { top: `${top}px`, left: `${left}px` });
    };
    if (!slot) {
      showManualPopover(bar);
    }
    // In place before it is first drawn.
    place();
    const resize = new ResizeObserver(place);
    resize.observe(slot?.parentElement ?? field);
    resize.observe(bar);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);

    const shownFormula = () => {
      const now = chalkLeeInlineMathEditingKey.getState(editor.state);
      return now?.key === sessionKey && editing
        ? (editor.view.nodeDOM(now.position) as HTMLElement | null)?.querySelector("[data-chalklee-inline-math], [data-chalklee-block-math]") : null;
    };
    // The line of a formula of its own is the formula's until the field takes its place.
    const fit = () => fitToLine(field, !block ? wrapper.closest("p, h1, h2, h3, h4, h5, h6, .chalklee-answer-line")
      : wrapper.classList.contains("is-drawing") ? shownFormula() ?? wrapper.parentElement : wrapper, !block);
    const written = new ResizeObserver(() => { if (!wrapper.classList.contains("is-drawing")) fit(); });

    const leave = (side: "after" | "before", then?: ChalkLeeMathOpeningKey, afterNumber = false, onItsLine = false) => current.current.onCommit(current.current.readDraft(), true, side, then, afterNumber, onItsLine);
    const detachNames = names.attach(field, wrapper);
    const detachTyping = attachChalkLeeMathTyping(field, wrapper, afterNumber => leave("after", undefined, afterNumber));
    const detachKeyboard = attachLetterKeyboard(field, wrapper);
    const detachEmptyBox = showCaretInEmptyBox(field);
    // Keys are read before the field acts on them, so Backspace and Delete see the formula as it was.
    // Deleting on from the text through the formula goes on into the text once nothing of the formula is left.
    let deletingThrough = openingKey ?? null;
    const keys = (event: KeyboardEvent) => {
      if (event.key !== deletingThrough && !["Shift", "Meta", "Control", "Alt"].includes(event.key)) deletingThrough = null;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); current.current.onSave(); return; }
      if (event.defaultPrevented || (field.mode === "latex" && event.key !== "Escape")) return;
      const collapsed = field.selectionIsCollapsed;
      // A formula on a line of its own keeps Backspace and Delete at its ends: there are no words beside it to go on into.
      const action = chalkLeeInlineMathKeyAction(event, {
        empty: !readChalkLeeMathFieldValue(field).trim(), atStart: !block && collapsed && field.position === 0, atEnd: !block && collapsed && field.position === field.lastOffset
      });
      if (!action) return;
      event.preventDefault();
      // Escape closes an open list or the LaTeX source first; the formula is cancelled only by the next.
      if (action === "cancel" && (listOpen.current || sourceOpenRef.current)) { setList(null); setSourceOpen(false); }
      else if (action === "cancel") current.current.onCancel();
      else if (action === "remove") current.current.onCommit("", true, "before");
      else if (action === "remove-forward") current.current.onCommit("", true, "after");
      else if (action === "delete-before") leave("before", "Backspace");
      else if (action === "delete-after") leave("after", "Delete");
      else leave("after");
    };
    // The document's own shortcuts stay out of the formula.
    const isolate = (event: KeyboardEvent) => event.stopPropagation();
    // Left, or up from a formula on a line of its own, goes to the text before it.
    const sideOf = (event: Event) => {
      const direction = (event as CustomEvent<{ direction?: string }>).detail?.direction;
      return direction === "backward" || (block && direction === "upward") ? "before" : "after";
    };
    // Left or right past an end of a formula on a line of its own goes on beside it on its line, as in the text.
    const moveOut = (event: Event) => {
      event.preventDefault();
      const direction = (event as CustomEvent<{ direction?: string }>).detail?.direction;
      leave(sideOf(event), undefined, false, Boolean(block) && (direction === "forward" || direction === "backward"));
    };
    const focusOut = (event: Event) => { event.preventDefault(); leave(sideOf(event)); };
    const input = () => {
      if (listOpen.current) setList(null);
      lastSurface.current = "visual";
      change(readDraft());
      if (deletingThrough && !readChalkLeeMathFieldValue(field).trim()) current.current.onCommit("", true, deletingThrough === "Backspace" ? "before" : "after");
    };
    const undoable = () => setHistory({ canUndo: field.canUndo(), canRedo: field.canRedo() });
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (path.includes(field) && event.button === 0 && event.pointerType === "mouse" && !event.shiftKey) {
        // The active field captures the pointer and may suppress the synthetic mouse events.
        dragging = null;
        watchDrag(true);
      } else if (!path.includes(wrapper) && !path.includes(bar) && !names.contains(path)) current.current.onCommit(current.current.readDraft(), false);
    };
    wrapper.addEventListener("keydown", keys, true);
    wrapper.addEventListener("keydown", isolate);
    field.addEventListener("move-out", moveOut);
    field.addEventListener("focus-out", focusOut);
    field.addEventListener("input", input);
    field.addEventListener("undo-state-change", undoable);
    document.addEventListener("pointerdown", outside, true);
    // Opened by a drag on the formula: what is dragged over is selected once the field is drawn, the selection
    // following the pointer until it is let go, as a drag in the field does.
    let dragging = typeof caret === "object" && caret.from ? { from: caret.from, to: { x: caret.x, y: caret.y }, anchor: -1, drawn: false } : null;
    const followDrag = () => {
      if (!dragging?.drawn) return;
      const { from, to } = dragging;
      if (dragging.anchor < 0) dragging.anchor = field.getOffsetFromPoint(from.x, from.y, { bias: 0 });
      const focus = field.getOffsetFromPoint(to.x, to.y, { bias: to.x < from.x ? -1 : to.x > from.x ? 1 : 0 });
      if (dragging.anchor >= 0 && focus >= 0) selectChalkLeeMathRange(field, dragging.anchor, focus);
    };
    let watching: AbortController | undefined;
    const stopDrag = () => watching?.abort();
    const drag = (event: MouseEvent) => {
      const released = event.type === "mouseup" || event.type === "pointerup" || !(event.buttons & 1);
      const now = chalkLeeInlineMathEditingKey.getState(editor.state);
      if (now?.key === sessionKey && now.editing) {
        const bounds = (now.shown ? field : shownFormula())?.getBoundingClientRect();
        // Tolerate a little vertical drift when selecting a numerator or superscript.
        if (bounds?.width && (event.clientX < bounds.left - 4 || event.clientX > bounds.right + 4
          || event.clientY < bounds.top - 6 || event.clientY > bounds.bottom + 6)) {
          stopDrag();
          // End the field's own pointer tracking before unmounting it. Otherwise its
          // outstanding move/up listener can run against an already detached field.
          if (event instanceof PointerEvent) {
            const captured = event.composedPath().find(el => el instanceof Element && el.hasPointerCapture(event.pointerId));
            captured?.dispatchEvent(new PointerEvent("pointercancel", { pointerId: event.pointerId, bubbles: true }));
          }
          current.current.onCommit(current.current.readDraft(), false);
          extendFormulaDrag(editor, now.position, event);
          return;
        }
      }
      if (!dragging) {
        if (released) stopDrag();
        return;
      }
      dragging.to = { x: event.clientX, y: event.clientY };
      followDrag();
      if (!released) return;
      stopDrag();
      // A drag confined to the field leaves its selection in the formula.
      const { selection, doc } = editor.state;
      if (now?.key === sessionKey && now.editing && !(selection instanceof NodeSelection && selection.from === now.position)) {
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(doc, now.position)));
      }
    };
    function watchDrag(captured: boolean) {
      stopDrag();
      watching = new AbortController();
      const options = { capture: true, signal: watching.signal };
      window.addEventListener(captured ? "pointermove" : "mousemove", drag, options);
      window.addEventListener(captured ? "pointerup" : "mouseup", drag, options);
      window.addEventListener("blur", stopDrag, { signal: watching.signal });
      window.addEventListener("pointercancel", stopDrag, options);
    }
    if (dragging) watchDrag(false);
    // The field draws the formula in the next frame, before this: it then takes the formula's place in one step.
    const frame = window.requestAnimationFrame(() => {
      const now = chalkLeeInlineMathEditingKey.getState(editor.state);
      fit();
      keepLineOf(shownFormula(), field, block ? wrapper : null);
      written.observe(field);
      wrapper.classList.remove("is-drawing");
      if (now?.key === sessionKey) editor.view.dispatch(editor.state.tr.setMeta(chalkLeeInlineMathEditingKey, { ...now, shown: true }));
      place();
      field.focus();
      const clicked = typeof caret === "object" ? field.getOffsetFromPoint(caret.x, caret.y) : -1;
      field.position = caret === "start" ? 0 : clicked >= 0 ? clicked : field.lastOffset;
      if (dragging) { dragging.drawn = true; followDrag(); }
      // Reached from the text by going on with it: what was typed there is written at its end.
      const typeAhead = (text: string) => { for (const char of text) field.executeCommand(["typedText", char, { simulateKeystroke: true }]); };
      onTypedAhead(typeAhead);
      const typed = takeTypedAhead();
      if (typed) { typeAhead(typed); return; }
      if (!openingKey) return;
      // Reached from the text by deleting: its one character goes, and the formula with it once nothing is left.
      field.executeCommand(openingKey === "Backspace" ? "deleteBackward" : "deleteForward");
      if (deletingThrough && !readChalkLeeMathFieldValue(field).trim()) current.current.onCommit("", true, openingKey === "Backspace" ? "before" : "after");
    });
    return () => {
      readDraftRef.current = null;
      onTypedAhead(null);
      window.cancelAnimationFrame(frame);
      stopDrag();
      resize.disconnect();
      written.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      detachTyping();
      detachKeyboard();
      detachEmptyBox();
      detachNames();
      wrapper.removeEventListener("keydown", keys, true);
      wrapper.removeEventListener("keydown", isolate);
      field.removeEventListener("move-out", moveOut);
      field.removeEventListener("focus-out", focusOut);
      field.removeEventListener("input", input);
      field.removeEventListener("undo-state-change", undoable);
      document.removeEventListener("pointerdown", outside, true);
      hideManualPopover(bar);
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
    field.insert(latex, { mode: "math", format: "latex", selectionMode: "placeholder", focus: true, feedback: false });
    change(readDraft());
  }
  function write(entry: MathToolEntry) {
    const visual = lastSurface.current !== "source";
    // What the tools write after a number in a box goes after it, as anything typed there would.
    if (visual) leaveNumberBox(field);
    if (entry.blank && visual) selectMathBlank(field, entry.blank);
    if (entry.over && visual) { writeOverLetters(field, entry.over); change(readDraft()); return; }
    if (entry.script && visual && writeScript(field, entry.script)) { change(readDraft()); return; }
    insert(entry.latex);
    // A mark raised after a letter, as the degree sign, leaves the caret back on the line to go on writing.
    if (visual && entry.latex.startsWith("^") && !entry.latex.includes("#")) { leaveRaisedMark(field); change(readDraft()); }
  }
  const step = (command: "undo" | "redo") => {
    field.executeCommand(command);
    lastSurface.current = "visual";
    change(readDraft());
    setHistory({ canUndo: field.canUndo(), canRedo: field.canRedo() });
  };
  const toggleSource = () => {
    const open = !sourceOpen;
    setSourceOpen(open);
    if (!open) { lastSurface.current = "visual"; window.requestAnimationFrame(() => field.focus()); }
    else window.requestAnimationFrame(() => sourceRef.current?.focus());
  };
  const source = <textarea ref={sourceRef} className="chalklee-math-source" aria-label="LaTeX 源码" spellCheck={false} autoCapitalize="off" autoComplete="off" rows={3} value={draft}
    onFocus={() => { lastSurface.current = "source"; }}
    onChange={event => { change(event.target.value); syncVisual(event.target.value); }}
    onKeyDown={event => {
      const action = chalkLeeMathEditorKeyAction(event.nativeEvent, "source");
      if (!action) return;
      event.preventDefault();
      if (action === "cancel") onCancel(); else onCommit(event.currentTarget.value, true);
    }} />;
  const tools = <MathTools placement={slot ? "toolbar" : "floating"} formula={draft}
    history={slot ? { ...history, undo: () => step("undo"), redo: () => step("redo") } : undefined}
    source={{ open: sourceOpen, toggle: toggleSource, editor: source }}
    list={list} onList={setList} onWrite={write}
    onDone={() => onCommit(readDraft(), true, "after")} />;
  const barProps = {
    ref: barRef,
    onKeyDown: (event: React.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") { event.preventDefault(); onSave(); }
      event.stopPropagation();
    }
  };

  // In the toolbar, over the document's tools while the formula is written; otherwise above the formula.
  if (slot) return <>{names.list}{createPortal(<div {...barProps} className="chalklee-math-toolbar">{tools}</div>, slot)}</>;
  return <>{names.list}<div {...barProps} className="chalklee-inline-math-bar">{tools}</div></>;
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
    showManualPopover(list);
    return () => hideManualPopover(list);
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
