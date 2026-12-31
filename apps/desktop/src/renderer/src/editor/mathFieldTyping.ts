import type { MathfieldElement } from "mathlive";
import { CHALKLEE_ARC_CLASS, mathFieldSource } from "../../../shared/document/mathLatex";
import arcCss from "../styles/app/math-arc.css?raw";
import { CHALKLEE_MATH_INLINE_SHORTCUTS, mathEnterStep, mathFractionToTakeBack, mathNumberBoxEnding, mathNumberBoxToLeave, mathRowEndsWithComma, mathSpaceStep, mathTimesSign, type MathTypingAtom, type MathTypingRows } from "./mathTyping";

/** The input mode, the atoms around the caret and the offsets between them. */
interface MathTypingModel {
  mode: MathfieldElement["mode"];
  position: number;
  anchor: number;
  readonly selectionIsCollapsed: boolean;
  readonly parentEnvironment?: MathTypingRows;
  at(offset: number): MathTypingAtom;
  offsetOf(atom: MathTypingAtom): number;
  deleteAtoms?(range: [number, number]): void;
}

/** The field's model, which the public API does not show; null if a later version keeps it elsewhere. */
function typingModel(field: MathfieldElement): MathTypingModel | null {
  const model = (field as unknown as { _mathfield?: { model?: MathTypingModel } })._mathfield?.model;
  return model && typeof model.at === "function" && typeof model.offsetOf === "function" ? model : null;
}

const plain = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey;
const MODIFIER_KEYS = new Set(["Shift", "Meta", "Control", "Alt", "CapsLock", "Fn"]);

let arcSheet: CSSStyleSheet | null | undefined;

/**
 * Sets how letters and numbers are typed in a field: no letters turn into symbols unasked, and x^10 stays one exponent.
 * A box not written in yet is a plain square, as boxes are drawn on paper. An arc over letters and the △ right before
 * a triangle's letters are drawn as on the paper (shownMathLatex), still written \frown and \triangle.
 */
export function configureChalkLeeMathTyping(field: MathfieldElement) {
  field.inlineShortcuts = CHALKLEE_MATH_INLINE_SHORTCUTS;
  field.smartSuperscript = false;
  field.mathModeSpace = "";
  field.placeholderSymbol = "\u25A1";
  const drawn = (def: string) => ({ def, args: 0, expand: false, captureSelection: true });
  field.macros = { ...field.macros, frown: drawn(`\\class{${CHALKLEE_ARC_CLASS}}{\\char"2322}`), triangle: drawn("\\mathord{\\vartriangle}") };
  const root = field.shadowRoot;
  try {
    if (arcSheet === undefined) { arcSheet = new CSSStyleSheet(); arcSheet.replaceSync(arcCss); }
    if (root && arcSheet && !root.adoptedStyleSheets.includes(arcSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, arcSheet];
  } catch { arcSheet = null; }
}

/**
 * Selects from `anchor` to `focus` as a drag in the field does: a fraction, a root or a script whose every part is
 * passed over is taken whole.
 */
export function selectChalkLeeMathRange(field: MathfieldElement, anchor: number, focus: number) {
  const model = (field as unknown as { _mathfield?: { model?: { extendSelectionTo?: (anchor: number, focus: number) => void; selection?: { ranges: [number, number][] } } } })._mathfield?.model;
  let range: [number, number] = anchor <= focus ? [anchor, focus] : [focus, anchor];
  if (model?.extendSelectionTo) {
    model.extendSelectionTo(anchor, focus);
    range = model.selection?.ranges[0] ?? range;
  }
  // Set through the field, which draws it.
  field.selection = { ranges: [range], direction: focus < anchor ? "backward" : "forward" };
}

/**
 * Typing in a field, read on `host` ahead of the field so later listeners there see what was done: Space ends the box the caret is in and, in none, leaves the formula (`leave`, told whether a number ending the formula was left with it); a number written
 * up, down, under a bar or under a root is done once something else is typed, and Backspace right then takes that
 * back into the box; Enter in a system of equations adds a row. Returns the cleanup.
 */
export function attachChalkLeeMathTyping(field: MathfieldElement, host: HTMLElement, leave: (afterNumber: boolean) => void): () => void {
  /** The box last left by typing, until the next key: Backspace then takes the character typed back into it. */
  let left: { owner: MathTypingAtom; branch: string; char: string; start: number; end: number; value: string | null } | null = null;
  /** A box taken back into keeps what is typed until Space ends it. */
  let held: { owner: MathTypingAtom; branch: string } | null = null;
  /** The key typed before this one, for two slashes in a row. */
  let previousKey: string | null = null;

  /**
   * Puts the caret at the end of a box; a box not written in yet shows a placeholder, as before a piecewise
   * function's comma, chosen so that what is typed takes its place.
   */
  const selectBoxEnd = (atoms: readonly MathTypingAtom[]) => {
    const model = typingModel(field), end = atoms[atoms.length - 1];
    if (!model || !end) return;
    const empty = atoms.findIndex(atom => atom.type === "placeholder");
    if (empty > 0) field.selection = { ranges: [[model.offsetOf(atoms[empty - 1]), model.offsetOf(atoms[empty])]], direction: "forward" };
    else field.position = model.offsetOf(end);
  };
  const keydown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || field.mode !== "math" || !event.composedPath().includes(field)) return;
    const model = typingModel(field);
    if (!model) return;
    const last = left, previous = previousKey;
    if (!MODIFIER_KEYS.has(event.key)) { left = null; previousKey = event.key; }

    if (event.key === "/" && plain(event)) {
      const fraction = mathFractionToTakeBack(model.at(Math.max(model.position, model.anchor)), previous);
      const before = fraction?.leftSibling, above = fraction?.branch("above") ?? [];
      if (fraction && before) {
        event.preventDefault();
        const numerator = above.length > 1 ? field.getValue(model.offsetOf(above[0]), model.offsetOf(above[above.length - 1]), "latex") : "";
        field.selection = { ranges: [[model.offsetOf(before), model.offsetOf(fraction)]], direction: "forward" };
        field.insert(`${numerator}\\parallel `, { format: "latex", insertionMode: "replaceSelection", selectionMode: "after", feedback: false });
        previousKey = null;
        return;
      }
    }

    if (event.key === "Backspace" && plain(event) && last?.value != null && model.selectionIsCollapsed
      && field.position === last.end && field.getValue() === last.value) {
      event.preventDefault();
      field.selection = { ranges: [[last.start, last.end]], direction: "forward" };
      field.executeCommand("deleteBackward");
      const atoms = last.owner.branch(last.branch);
      if (!atoms?.length) return;
      field.position = model.offsetOf(atoms[atoms.length - 1]);
      held = { owner: last.owner, branch: last.branch };
      field.executeCommand(["typedText", last.char, { simulateKeystroke: true }]);
      return;
    }

    if (event.key === " " && plain(event) && !event.shiftKey) {
      event.preventDefault();
      // Space held down ends the box it was pressed in, not every box in turn.
      if (event.repeat) return;
      const kept = held;
      held = null;
      if (!model.selectionIsCollapsed) { field.position = Math.max(model.position, model.anchor); return; }
      const step = mathSpaceStep(model.at(model.position), kept);
      if (step.kind === "leave") { leave(step.afterNumber === true); return; }
      if (step.kind === "after") { field.position = model.offsetOf(step.owner); return; }
      selectBoxEnd(step.kind === "cell" ? step.cell : step.owner.branch(step.branch) ?? []);
      return;
    }

    const rows = model.parentEnvironment;
    const enter = event.key === "Enter" && plain(event) && !event.shiftKey && rows ? mathEnterStep(model.at(Math.max(model.position, model.anchor)), rows) : null;
    if (enter && rows) {
      event.preventDefault();
      if (enter.kind === "add-row") {
        const row = rowOf(model.at(Math.max(model.position, model.anchor)), rows);
        field.executeCommand("addRowAfter");
        // A value written before its condition with a comma: the new row has its comma too, after an empty box.
        if (row !== null && mathRowEndsWithComma(rows, row)) field.insert("#?,", { format: "latex", selectionMode: "placeholder", feedback: false });
      }
      else if (enter.kind === "next-row") selectBoxEnd(enter.cell);
      else { field.executeCommand("removeRow"); field.position = model.offsetOf(rows); }
      return;
    }

    if (event.key === "*" && plain(event) && mathTimesSign(field.getValue()) === "\\cdot") {
      event.preventDefault();
      leaveNumberBox(field);
      field.insert("\\cdot", { format: "latex", feedback: false });
      return;
    }

    if (event.key.length === 1 && plain(event) && model.selectionIsCollapsed) {
      const box = mathNumberBoxToLeave(model.at(model.position), event.key, held);
      if (!box) return;
      field.position = model.offsetOf(box.owner);
      left = { ...box, char: event.key, start: model.position, end: -1, value: null };
    }
  };
  // The character typed after leaving a box is in once the field says so; Backspace right after takes it back.
  const input = () => {
    if (!left || left.value !== null) return;
    left.end = field.position;
    left.value = field.getValue();
  };
  host.addEventListener("keydown", keydown, true);
  field.addEventListener("input", input);
  return () => {
    host.removeEventListener("keydown", keydown, true);
    field.removeEventListener("input", input);
  };
}

/** The row of `rows` an atom is in, or null. */
function rowOf(atom: MathTypingAtom, rows: MathTypingRows): number | null {
  let child = atom;
  while (child.parent && child.parent !== rows) child = child.parent;
  return child.parent === rows && Array.isArray(child.parentBranch) ? (child.parentBranch as readonly [number, number])[0] : null;
}

/**
 * Leaves the number the caret ends in a box, as typing anything else after it would: what the tools write after x²,
 * a₁ or ½ goes after it, not into its box.
 */
export function leaveNumberBox(field: MathfieldElement) {
  const model = typingModel(field);
  if (!model?.selectionIsCollapsed) return;
  const box = mathNumberBoxEnding(model.at(model.position));
  if (box) field.position = model.offsetOf(box.owner);
}

/** The element MathLive takes keys through: an editable span, written into each field's shadow root. */
const KEYBOARD_SINK = /<span contenteditable=true role=textbox ([^>]*\bpart=keyboard-sink\b[^>]*)><\/span>/;

/**
 * Formulas are typed in letters. Fields take their keys through a password input instead, for which the system
 * turns Chinese and other input methods off while it has the focus and back on once it leaves, so pinyin never
 * composes into a formula and nothing needs switching by hand. Call before any field is created.
 */
export function typeMathInLetters(element: typeof MathfieldElement) {
  const create = element.createHTML;
  element.createHTML = (html: string) => create(html.replace(KEYBOARD_SINK, "<input type=password $1>"));
}

/** An empty brace may already be on the paper, with empty rows from a template or a converted array. */
function emptySystem(latex: string) {
  const source = mathFieldSource(latex).replace(/\s+|\\q?quad\b/g, "");
  return /^\\begin\{cases\}(?:\\\\)?\\end\{cases\}$/.test(source)
    || /^\\left(?:\\\{|\\lbrace)(?:\\begin\{array\}\{[lcr]\}(?:\\\\)?\\end\{array\})?\\right\.$/.test(source);
}

/**
 * Choosing another length on an empty underline replaces the line. Choosing a pair in an empty system
 * fills that system, without nesting a second brace. Leave written expressions and explicit selections alone.
 */
export function selectMathBlank(field: MathfieldElement, kind: "line" | "pair") {
  const model = typingModel(field);
  if (!model || (!model.selectionIsCollapsed && !selectedBoxMode(field, model))) return;
  for (let atom: MathTypingAtom | undefined = model.at(model.position); atom?.parent; atom = atom.parent) {
    if (!atom.leftSibling) continue;
    const from = model.offsetOf(atom.leftSibling), to = model.offsetOf(atom);
    const source = field.getValue(from, to, "latex-without-placeholders").trim();
    const matches = kind === "line" ? /^\\underline\{(?:\s*\\q?quad\s*)+\}$/.test(source)
      : emptySystem(source);
    if (matches) {
      field.selection = { ranges: [[from, to]], direction: "forward" };
      return;
    }
  }
}

/** A text box is a placeholder too, but its LaTeX includes the surrounding \text. */
function selectedBoxMode(field: MathfieldElement, model = typingModel(field)) {
  const { ranges } = field.selection;
  if (ranges.length !== 1 || ranges[0][1] - ranges[0][0] !== 1) return null;
  if (model) {
    const atom = model.at(ranges[0][1]);
    if (atom?.type !== "placeholder") return null;
    return atom.mode === "text" ? "text" : "math";
  }
  const latex = field.getValue(field.selection, "latex");
  return latex === "\\text{\\placeholder{}}" ? "text" : latex === "\\placeholder{}" ? "math" : null;
}

/**
 * Keeps a field's password input in step: words written in a formula are typed with the input method again, what
 * the field has read is cleared, and copying, which a password input refuses, is let through for the field to give
 * the formula. `host` hears keys ahead of the field. Returns the cleanup.
 */
export function attachLetterKeyboard(field: MathfieldElement, host: HTMLElement): () => void {
  const sink = field.shadowRoot?.querySelector<HTMLInputElement>("input.ML__keyboard-sink");
  if (!sink) return () => {};
  let composingText = false, replacingTextBox = false;
  const follow = (event?: Event) => {
    // Removing the box and updating the composition both briefly put the caret on the preceding math atom.
    if (event && field.mode === "math" && (composingText || replacingTextBox)) { event.preventDefault(); return; }
    const type = field.mode === "text" ? "text" : "password";
    if (sink.type !== type) sink.type = type;
  };
  const selectionChanged = () => {
    const model = typingModel(field);
    const box = selectedBoxMode(field, model);
    // MathLive follows a collapsed caret's mode only. Its public mode setter converts a selection into
    // literal text and adds an undo step. Keep the box selected for the first character to replace.
    if (box && model) model.mode = box;
    follow();
    // Clearing a placeholder selects the sink's DOM contents. Restore its own caret before the first key.
    if (!composingText && (sink.type === "password" || replacingTextBox) && !sink.value && field.selectionIsCollapsed && field.shadowRoot?.activeElement === sink) {
      sink.setSelectionRange(0, 0);
    }
    replacingTextBox = false;
  };
  const clear = (event: Event) => { if (!(event as InputEvent).isComposing) sink.value = ""; };
  const composing = () => {
    composingText = field.mode === "text";
    const model = typingModel(field);
    if (!composingText || !model?.deleteAtoms || selectedBoxMode(field, model) !== "text") return;
    // Composition normally deletes the whole structure if its only content is selected. Replace just
    // the placeholder, as MathLive does for a printable key, so the fraction or root around it survives.
    sink.textContent = "";
    model.deleteAtoms(field.selection.ranges[0]);
  };
  const composed = () => {
    composingText = false;
    window.setTimeout(() => { if (!composingText) sink.value = ""; });
  };
  const keydown = (event: KeyboardEvent) => {
    if (!event.composedPath().includes(field)) return;
    replacingTextBox = event.key.length === 1 && plain(event) && field.mode === "text" && selectedBoxMode(field) === "text";
    if (!(event.metaKey || event.ctrlKey) || event.altKey || !["c", "x"].includes(event.key.toLowerCase())) return;
    if (sink.type !== "password") return;
    sink.type = "text";
    sink.value = " ";
    sink.select();
    window.setTimeout(() => { sink.value = ""; follow(); });
  };
  selectionChanged();
  sink.addEventListener("input", clear);
  field.addEventListener("compositionstart", composing, true);
  sink.addEventListener("compositionend", composed);
  field.addEventListener("mode-change", follow);
  field.addEventListener("selection-change", selectionChanged);
  host.addEventListener("keydown", keydown, true);
  return () => {
    sink.removeEventListener("input", clear);
    field.removeEventListener("compositionstart", composing, true);
    sink.removeEventListener("compositionend", composed);
    field.removeEventListener("mode-change", follow);
    field.removeEventListener("selection-change", selectionChanged);
    host.removeEventListener("keydown", keydown, true);
  };
}

let emptyBoxSheet: CSSStyleSheet | null | undefined;

/**
 * Shows the caret in an empty box: the field selects the box it moves into, so that what is typed takes its place,
 * and draws no caret there. The box the caret is in is drawn in the caret's color, with the caret blinking in it, as
 * the caret blinks between letters. Every caret in the field is the text's: a straight line a pixel wide. Returns
 * the cleanup.
 */
export function showCaretInEmptyBox(field: MathfieldElement): () => void {
  const root = field.shadowRoot;
  try {
    if (emptyBoxSheet === undefined) {
      emptyBoxSheet = new CSSStyleSheet();
      emptyBoxSheet.replaceSync(`
        :is(.ML__caret, .ML__text-caret, .ML__latex-caret)::after { --_caret-width: 1px; border-radius: 0; }
        :host(.chalklee-in-empty-box) .ML__focused .ML__selected[data-atom-id] { position: relative; color: var(--caret-color); opacity: 1; }
        :host(.chalklee-in-empty-box) .ML__focused .ML__selected[data-atom-id]:not(:empty)::after {
          content: ""; position: absolute; left: 50%; top: 50%; height: .6em; transform: translate(-50%, -50%);
          border-left: 1px solid var(--caret-color);
          animation: ML__caret-blink 1.05s step-end forwards infinite;
        }
        :host(.chalklee-in-empty-box) .ML__selection { background: transparent !important; }`);
    }
    if (root && emptyBoxSheet && !root.adoptedStyleSheets.includes(emptyBoxSheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, emptyBoxSheet];
  } catch { emptyBoxSheet = null; }
  const follow = () => {
    field.classList.toggle("chalklee-in-empty-box", selectedBoxMode(field) !== null);
  };
  follow();
  field.addEventListener("selection-change", follow);
  field.addEventListener("input", follow);
  return () => {
    field.removeEventListener("selection-change", follow);
    field.removeEventListener("input", follow);
    field.classList.remove("chalklee-in-empty-box");
  };
}

/** A power, an index or both. */
export type MathScript = "superscript" | "subscript" | "both";
/** What a power or an index is written on when it is written after it: not an operator, a comma, an opening bracket, a word or nothing. */
const SCRIPT_BASES = new Set(["mord", "mclose", "leftright", "surd", "genfrac", "accent", "overunder", "operator", "mop", "subsup", "box", "placeholder"]);

/**
 * Writes a power or an index on what is just before the caret, as typing ^ or _ does: x then a power is x², not x and
 * an empty base. Returns false where there is nothing to write it on, or a selection, for the empty base or the
 * selection to take it.
 */
export function writeScript(field: MathfieldElement, script: MathScript): boolean {
  const model = typingModel(field);
  if (!model?.selectionIsCollapsed || field.mode !== "math") return false;
  const base = model.at(model.position);
  if (!SCRIPT_BASES.has(base.type) || base.mode === "text") return false;
  if (script !== "both") { field.executeCommand(script === "superscript" ? "moveToSuperscript" : "moveToSubscript"); return true; }
  if (base.branch("superscript") || base.branch("subscript")) return false;
  field.insert("_{#?}^{#?}", { format: "latex", selectionMode: "placeholder", focus: true, feedback: false });
  return true;
}

/** A mark written over letters: a vector, an arc or a bar. */
export type MathOverMark = "vector" | "arc" | "bar";
const OVER_MARKS: Record<MathOverMark, (letters: number) => string> = {
  vector: letters => letters === 1 ? "\\vec{#@}" : "\\overrightarrow{#@}",
  arc: () => "\\overset{\\frown}{#@}",
  bar: () => "\\overline{#@}"
};

/**
 * Writes a mark over what is selected, or else over the letters just typed: AB becomes the vector AB and a the
 * vector a, as a vector is written by hand after its name. With no letters before the caret, the mark waits for them.
 */
export function writeOverLetters(field: MathfieldElement, mark: MathOverMark) {
  const model = typingModel(field);
  let letters = 0;
  if (model?.selectionIsCollapsed) {
    const caret = model.at(model.position);
    for (let offset = model.position; offset > 0; offset--) {
      const atom = model.at(offset);
      if (atom.parent !== caret.parent || atom.parentBranch !== caret.parentBranch || atom.type !== "mord" || !/^[A-Za-z]$/.test(atom.value ?? "")
        || atom.branch("superscript") || atom.branch("subscript")) break;
      letters++;
    }
    if (letters) field.selection = { ranges: [[model.position - letters, model.position]], direction: "forward" };
  }
  const latex = OVER_MARKS[mark](model?.selectionIsCollapsed === false && !letters ? 2 : letters || 1);
  field.insert(letters || model?.selectionIsCollapsed === false ? latex : latex.replace("#@", "#?"), { mode: "math", format: "latex", selectionMode: letters ? "after" : "placeholder", focus: true, feedback: false });
}

/** After a mark written up, such as a degree sign, the caret goes on beside it rather than up in it. */
export function leaveRaisedMark(field: MathfieldElement) {
  const model = typingModel(field);
  if (model?.selectionIsCollapsed && model.at(model.position).parentBranch === "superscript") field.executeCommand("moveAfterParent");
}

/** The lowercase letters typed just before the caret in the same box: a name of something to write, perhaps. */
export function lettersBeforeCaret(field: MathfieldElement): { letters: string; start: number; end: number } | null {
  const model = typingModel(field);
  if (!model?.selectionIsCollapsed || field.mode !== "math") return null;
  const caret = model.at(model.position);
  let letters = "", offset = model.position;
  for (; offset > 0; offset--) {
    const atom = model.at(offset);
    if (atom.parent !== caret.parent || atom.parentBranch !== caret.parentBranch || atom.type !== "mord" || !/^[a-z]$/.test(atom.value ?? "")
      || atom.branch("superscript") || atom.branch("subscript")) break;
    letters = atom.value + letters;
  }
  return letters ? { letters, start: offset, end: model.position } : null;
}

/** Writes what the letters at `run` name in their place: a symbol or structure, or a mark over the letters before. */
export function writeNamed(field: MathfieldElement, run: { start: number; end: number }, named: { latex: string; over?: MathOverMark }) {
  field.selection = { ranges: [[run.start, run.end]], direction: "forward" };
  if (named.over) { field.executeCommand("deleteBackward"); writeOverLetters(field, named.over); return; }
  field.insert(named.latex, { format: "latex", selectionMode: "placeholder", focus: true, feedback: false });
  if (named.latex.startsWith("^") && !named.latex.includes("#")) leaveRaisedMark(field);
  // Words written in a formula are done once in: what is typed next is mathematics again.
  if (field.mode !== "math" && !named.latex.includes("#")) field.mode = "math";
}
