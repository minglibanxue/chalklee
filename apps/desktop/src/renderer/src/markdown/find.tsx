import { createRoot } from "react-dom/client";
import { Facet, type EditorState, type Line, type Text } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { forceParsing, syntaxTree } from "@codemirror/language";
import { EditorView, type Panel } from "@codemirror/view";
import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, searchPanelOpen, setSearchQuery } from "@codemirror/search";
import { FindBar, findTypesNotice, type FindCount, type FindTypes } from "../editor/ChalkLeeFindBar";
import { findPatternSource } from "../../../shared/document/findPattern";
import { isBlockStyle, setLinesBlockStyle, type MarkdownBlockStyle } from "./formatting";
import { previewBlocks } from "./livePreview";
import { BLOCK_OPTIONS } from "./MarkdownToolbar";

/** What the teacher typed for each query this module made; CodeMirror's own queries come from a selection. */
const typed = new WeakMap<SearchQuery, { text: string; regexp: boolean }>();
const COUNT_LIMIT = 10_000;
type Found = { from: number; to: number };
const countedMatches = new WeakMap<Text, { query: string; regexp: boolean; matches: Found[] }>();

/** Where the find bar says what it did. */
export const markdownFindNotice = Facet.define<(notice: string) => void, (notice: string) => void>({ combine: values => values[0] ?? (() => undefined) });

/** Nothing between two characters is nothing to show or replace. */
const someText = (match: string) => match.length > 0;

/**
 * The teacher's text as a search that matches the way ChalkLee's find does: case and full-width letters and digits do
 * not matter. The replacement is taken as it is written, but that $1 in a regular expression's is its first group.
 */
export function findQuery(text: string, replacement = "", regexp = false): SearchQuery {
  if (regexp) {
    // One that is not whole yet finds nothing.
    const query = new SearchQuery({ search: findPatternSource(text) ?? "", regexp: true, literal: true, replace: replacement, test: someText });
    typed.set(query, { text, regexp });
    return query;
  }
  const pattern = Array.from(text, character => {
    const code = character.codePointAt(0)!, half = code >= 0xff01 && code <= 0xff5e ? code - 0xfee0 : code;
    if (half < 0x21 || half > 0x7e) return character;
    return `[${String.fromCharCode(half).replace(/[\\\]\[^-]/, "\\$&")}${String.fromCharCode(half + 0xfee0)}]`;
  }).join("");
  const query = new SearchQuery({ search: pattern, regexp: true, literal: true, replace: replacement.replace(/\$/g, "$$$$") });
  typed.set(query, { text, regexp });
  return query;
}

/** Every place the text matches, up to a limit. */
function foundIn(state: EditorState, text: string, regexp: boolean): Found[] {
  // Moving the selection leaves the document unchanged. Keep only its latest query.
  const counted = countedMatches.get(state.doc);
  if (counted?.query === text && counted.regexp === regexp) return counted.matches;
  const matches: Found[] = [], query = findQuery(text, "", regexp);
  if (query.valid) {
    const cursor = query.getCursor(state);
    while (matches.length < COUNT_LIMIT) {
      const next = cursor.next();
      if (next.done) break;
      // Some search cursors reuse the match object.
      matches.push({ from: next.value.from, to: next.value.to });
    }
  }
  countedMatches.set(state.doc, { query: text, regexp, matches });
  return matches;
}

/** How many places match, and which of them is selected (-1 when the caret is elsewhere). */
export function findCount(state: EditorState, text: string, regexp = false): FindCount {
  if (!text) return { total: 0, current: -1 };
  const matches = foundIn(state, text, regexp);
  const { from, to } = state.selection.main;
  let low = 0, high = matches.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (matches[middle].from < from) low = middle + 1;
    else high = middle;
  }
  const match = matches[low];
  return { total: matches.length, current: match?.from === from && match.to === to ? low : -1 };
}

const NOT_TEXT = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "ProcessingInstructionBlock"]);

/** The lines the places are on, as setting them to a heading or body text takes them; code, tables and formulas stay. */
export function findLines(state: EditorState, places: readonly Found[], style: MarkdownBlockStyle): { change: Line[]; same: number; fixed: number } {
  const blocks = previewBlocks(state), tree = syntaxTree(state);
  const found = { change: [] as Line[], same: 0, fixed: 0 };
  let last = 0;
  for (const place of places) {
    const line = state.doc.lineAt(place.from);
    if (line.number === last) continue;
    last = line.number;
    let fixed = blocks.some(block => block.from <= line.from && line.to <= block.to);
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(place.from, 1); node && !fixed; node = node.parent) fixed = NOT_TEXT.has(node.name);
    if (fixed) found.fixed += 1;
    else if (isBlockStyle(line, style)) found.same += 1;
    else found.change.push(line);
  }
  return found;
}

const focusers = new WeakMap<EditorView, () => void>();
const MATCH_MARGIN = { y: "nearest", yMargin: 64 } as const;

/** CodeMirror's search, shown as the ChalkLee find bar floating over the top right of the text. */
function findPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "markdown-find";
  const root = createRoot(dom);
  let text = "", regexp = false, seen: SearchQuery | null = null, focusRequest = 0, count: FindCount = { total: 0, current: -1 };
  const editable = () => view.state.facet(EditorView.editable) && !view.state.readOnly;
  /** Searches the text and, as in ChalkLee, selects the first match at or after the caret. */
  const find = (value: string, expression: boolean) => {
    text = value; regexp = expression;
    const query = findQuery(value, "", regexp), at = view.state.selection.main.from;
    let first: { from: number; to: number } | null = null, after: { from: number; to: number } | null = null;
    if (query.valid) for (let cursor = query.getCursor(view.state), next = cursor.next(); !next.done; next = cursor.next()) {
      first ??= next.value;
      if (next.value.from >= at) { after = next.value; break; }
    }
    const match = after ?? first;
    view.dispatch({ effects: match ? [setSearchQuery.of(query), EditorView.scrollIntoView(match.from, MATCH_MARGIN)] : setSearchQuery.of(query),
      ...match ? { selection: { anchor: match.from, head: match.to } } : {}, userEvent: "select.search" });
  };
  /** A query CodeMirror made from the selection on opening becomes the teacher's text; it is short and on one line. */
  const adopt = (state: EditorState) => {
    const query = getSearchQuery(state);
    if (query === seen) return false;
    seen = query;
    const own = typed.get(query);
    if (own) ({ text, regexp } = own);
    else {
      regexp = false;
      text = query.search.length <= 80 && !/[\r\n]/.test(query.search) ? query.search : text;
      queueMicrotask(() => { if (searchPanelOpen(view.state)) view.dispatch({ effects: setSearchQuery.of(findQuery(text)) }); });
    }
    return true;
  };
  const types: FindTypes = {
    options: BLOCK_OPTIONS, initial: "heading-1", fixedIn: "代码、公式或表格",
    found(value, all) {
      const places = foundIn(view.state, text, regexp);
      const { change, same, fixed } = findLines(view.state, all ? places : places.slice(count.current, count.current + 1), value as MarkdownBlockStyle);
      // With the caret away from every match, the button goes to the next one first.
      return { change: !all && count.current < 0 ? 1 : change.length, same, fixed };
    },
    onSet(value, all) {
      if (!editable() || !text) return;
      if (!all && count.current < 0) { findNext(view); return; }
      // The whole note is read, so code and tables far down are known.
      forceParsing(view, view.state.doc.length, 500);
      const { state } = view, places = foundIn(state, text, regexp);
      const found = findLines(state, all ? places : places.slice(count.current, count.current + 1), value as MarkdownBlockStyle);
      if (!found.change.length) return;
      view.dispatch({ ...setLinesBlockStyle(state, found.change, value as MarkdownBlockStyle), annotations: isolateHistory.of("full") });
      if (all) state.facet(markdownFindNotice)(findTypesNotice(BLOCK_OPTIONS.find(option => option.value === value)!.label, { change: found.change.length, fixed: found.fixed }, types.fixedIn));
      else {
        view.dispatch({ selection: { anchor: view.state.doc.lineAt(view.state.selection.main.to).to } });
        findNext(view);
      }
    }
  };
  const render = () => root.render(<FindBar query={text} regexp={regexp} editable={editable()} focusRequest={focusRequest} count={count} types={types} onQuery={find}
    onStep={direction => (direction > 0 ? findNext : findPrevious)(view)}
    onReplace={(replacement, all) => {
      if (!editable() || !text) return;
      view.dispatch({ effects: setSearchQuery.of(findQuery(text, replacement, regexp)) });
      (all ? replaceAll : replaceNext)(view);
    }}
    onClose={() => closeSearchPanel(view)} />);
  focusers.set(view, () => { focusRequest++; render(); });
  return {
    dom, top: true,
    mount() { adopt(view.state); count = findCount(view.state, text, regexp); render(); },
    update(update) {
      if (adopt(update.state) || update.docChanged || update.selectionSet || update.startState.readOnly !== update.state.readOnly) { count = findCount(update.state, text, regexp); render(); }
    },
    destroy() { focusers.delete(view); queueMicrotask(() => root.unmount()); }
  };
}

/** ⌘F: opens the bar with the selected words, or brings the keyboard back to it. */
export function openFind(view: EditorView) {
  if (!searchPanelOpen(view.state)) { openSearchPanel(view); return; }
  const { from, to } = view.state.selection.main, selected = view.state.sliceDoc(from, to);
  // The match the bar selected itself is no new text to look for.
  const own = typed.get(getSearchQuery(view.state)), onMatch = own && findCount(view.state, own.text, own.regexp).current >= 0;
  if (!onMatch && selected && selected.length <= 80 && !/[\r\n]/.test(selected)) view.dispatch({ effects: setSearchQuery.of(findQuery(selected)) });
  focusers.get(view)?.();
}

export const markdownFind = search({ top: true, literal: true, createPanel: findPanel,
  scrollToMatch: range => EditorView.scrollIntoView(range, MATCH_MARGIN) });

/** Where these words are written the `occurrence`-th time, counted from 0, spacing aside; the first time when written fewer times. */
export function markdownTextRange(source: string, text: string, occurrence = 0): { from: number; to: number } | null {
  const wanted = text.replace(/\s/g, "");
  if (!wanted) return null;
  const places: number[] = [];
  let joined = "";
  for (let at = 0; at < source.length; at++) if (!/\s/.test(source[at]!)) { joined += source[at]; places.push(at); }
  let found = joined.indexOf(wanted);
  for (let skipped = 0; found >= 0 && skipped < occurrence; skipped++) found = joined.indexOf(wanted, found + 1);
  if (found < 0) found = joined.indexOf(wanted);
  return found < 0 ? null : { from: places[found]!, to: places[found + wanted.length - 1]! + 1 };
}
