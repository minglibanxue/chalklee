import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { Bookmark, CheckCheck, ChevronDown, ChevronRight, ChevronUp, Pilcrow, Regex, Replace, ReplaceAll, Search, Star, X } from "lucide-react";
import { MAX_FIND_PRESET_QUERY_LENGTH, type FindPreset } from "../../../shared/settings/findPresets";
import { AppSelect } from "../ui/AppSelect";
import type { AppSelectOption } from "../ui/appSelectBehavior";
import { chalkLeePlainTypeOptions } from "./blockTypeMenu";
import { findPatternSource } from "../../../shared/document/findPattern";
import { chalkLeeFindClearTransaction, chalkLeeFindKey, chalkLeeFindStepTransaction, chalkLeeFindTransaction, chalkLeeFoundParagraphs, chalkLeeFoundParagraphsTransaction, chalkLeeReplaceTransaction, type ChalkLeeFindMatch } from "./findReplace";
import { paperViewport } from "./paperViewport";

export type FindCount = { total: number; current: number };

/** The types the paragraphs found can be set to, each as a whole. */
export type FindTypes = {
  options: readonly AppSelectOption[];
  /** The type offered first. */
  initial: string;
  /** How many paragraphs would change, are of the type already, and can have no type. */
  found(value: string, all: boolean): { change: number; same: number; fixed: number };
  onSet(value: string, all: boolean): void;
  /** Where a paragraph can have no type: 题目、外框或表格. */
  fixedIn: string;
};

/** What setting the paragraphs of every match did, for the editor's notice. */
export const findTypesNotice = (label: string, { change, fixed }: { change: number; fixed: number }, fixedIn: string) =>
  `已把 ${change} 段设为${label}${fixed ? `，${fixedIn}里的 ${fixed} 段不变` : ""}，可撤销`;

/** Why a button to set paragraphs does nothing here; null when it does. */
function typesBlocked(types: FindTypes, value: string, label: string, all: boolean): string | null {
  const { change, same, fixed } = types.found(value, all);
  if (change || !same && !fixed) return null;
  const which = all ? "找到的段落" : "这一段";
  if (!fixed) return `${which}已是${label}`;
  return same ? "没有需要设置的段落" : `${which}在${types.fixedIn}里，不能设置`;
}

/**
 * The find bar both editors share: the editor owns the query and the matches; the bar shows them, steps and replaces.
 * `focusRequest` changes each time ⌘F asks for the bar, which then takes the keyboard.
 */
export function FindBar({ query, regexp, editable = true, focusRequest, count, types, onQuery, onStep, onReplace, onClose }: {
  query: string;
  /** The query is a regular expression. */
  regexp: boolean;
  /** Off, the words can only be found, not replaced or set. */
  editable?: boolean;
  focusRequest: number;
  count: FindCount;
  types: FindTypes;
  onQuery(query: string, regexp: boolean): void;
  onStep(direction: 1 | -1): void;
  onReplace(replacement: string, all: boolean): void;
  onClose(): void;
}) {
  const [replacement, setReplacement] = useState("");
  const [expanded, setReplacing] = useState(false);
  const replacing = expanded && editable;
  const [type, setType] = useState(types.initial);
  const inputRef = useRef<HTMLInputElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const presetsApi = typeof window !== "undefined" && typeof window.chalkLee?.listFindPresets === "function" ? window.chalkLee : undefined;
  const [presets, setPresets] = useState<FindPreset[]>([]);
  const [presetError, setPresetError] = useState("");
  const presetRequest = useRef(0);

  const returnFromPresets = () => {
    const active = document.activeElement;
    if (active?.closest(".chalklee-find-presets") && barRef.current?.contains(active)) inputRef.current?.focus();
  };

  // Ignore a late list response after a more recent save or deletion.
  const updatePresets = useCallback(async (pending: Promise<FindPreset[]>) => {
    const request = ++presetRequest.current;
    try {
      const list = await pending;
      if (request !== presetRequest.current) return;
      setPresets(list);
      setPresetError("");
      if (!list.length) returnFromPresets();
    } catch (error) {
      if (request !== presetRequest.current) return;
      returnFromPresets();
      setPresetError((error instanceof Error ? error.message : "常用搜索操作失败，请重试。")
        .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""));
    }
  }, []);
  const refreshPresets = useCallback(() => {
    if (presetsApi) void updatePresets(presetsApi.listFindPresets());
  }, [presetsApi, updatePresets]);

  useEffect(refreshPresets, [refreshPresets, focusRequest]);
  useEffect(() => { setPresetError(""); }, [query, regexp]);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  // A button with nothing left to do turns off and would drop the keyboard, Esc with it: the words take it back.
  useEffect(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLButtonElement && focused.disabled && barRef.current?.contains(focused)) inputRef.current?.focus();
  });

  const keys = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
  };
  // The caret may sit away from every match, as after clicking into the text: then only the total is known.
  const invalidQuery = regexp && findPatternSource(query) === null;
  const shown = !query ? "" : invalidQuery ? "写法有误" : !count.total ? "无结果" : count.current >= 0 ? `${count.current + 1}/${count.total}` : `${count.total} 处`;
  const typeLabel = types.options.find(option => option.value === type)?.label ?? "";
  const blocked = replacing && count.total ? { one: typesBlocked(types, type, typeLabel, false), all: typesBlocked(types, type, typeLabel, true) } : null;
  const cannotSave = !query.trim() ? "输入查找内容后可存为常用" : invalidQuery ? "正则表达式写法有误"
    : query.length > MAX_FIND_PRESET_QUERY_LENGTH ? `常用搜索不超过 ${MAX_FIND_PRESET_QUERY_LENGTH} 个字` : "";
  const saved = presets.find(preset => preset.query === query && preset.regexp === regexp);
  const applyPreset = (id: string) => {
    const preset = presets.find(item => item.id === id);
    if (preset) onQuery(preset.query, preset.regexp);
    inputRef.current?.focus();
  };

  return (
    <div ref={barRef} className="chalklee-find-bar" role="search" aria-label="查找和替换" onKeyDown={keys}>
      <div className="chalklee-find-row">
        {editable ? <button type="button" className="chalklee-find-toggle" aria-label={replacing ? "收起替换和段落设置" : "展开替换和段落设置"} title={replacing ? "收起" : "替换、设置段落"} aria-expanded={replacing} onClick={() => setReplacing(value => !value)}>
          {replacing ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button> : null}
        <div className="chalklee-find-field">
          {presetsApi && presets.length ? <AppSelect className="chalklee-find-presets" label="常用搜索" title="常用搜索"
            triggerIcon={<Bookmark size={13} aria-hidden="true" />} value={saved?.id ?? ""} menuWidth={260}
            options={presets.map(preset => ({
              value: preset.id, label: preset.query, title: preset.query, meta: preset.regexp ? "正则" : undefined,
              again: true, removeLabel: "删除常用搜索"
            }))} onOpen={refreshPresets} onChange={applyPreset} onRemoveOption={option => void updatePresets(presetsApi.deleteFindPreset(option.value))} />
            : <Search size={13} aria-hidden="true" />}
          <input ref={inputRef} value={query} placeholder={regexp ? "如 ^第.+章" : "查找"} aria-label={regexp ? "查找正则表达式" : "查找"} spellCheck={false}
            onChange={event => onQuery(event.target.value, regexp)}
            onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); onStep(event.shiftKey ? -1 : 1); } }} />
          <span className="chalklee-find-count" aria-live="polite">{shown}</span>
          {presetsApi ? <button type="button" className="chalklee-find-star" aria-label={saved ? "移到常用搜索首位" : "存为常用搜索"}
            aria-pressed={Boolean(saved)} disabled={Boolean(cannotSave)} title={cannotSave || (saved ? "移到常用搜索首位" : "存为常用搜索")}
            onClick={() => { inputRef.current?.focus(); void updatePresets(presetsApi.saveFindPreset({ query, regexp })); }}>
            <Star size={13} fill={saved ? "currentColor" : "none"} />
          </button> : null}
          <button type="button" className="chalklee-find-regexp" title="正则表达式" aria-label="正则表达式" aria-pressed={regexp}
            onClick={() => { onQuery(query, !regexp); inputRef.current?.focus(); }}><Regex size={13} /></button>
        </div>
        <button type="button" title="上一个（Shift+Enter）" aria-label="上一个" disabled={!count.total} onClick={() => onStep(-1)}><ChevronUp size={14} /></button>
        <button type="button" title="下一个（Enter）" aria-label="下一个" disabled={!count.total} onClick={() => onStep(1)}><ChevronDown size={14} /></button>
        <button type="button" title="关闭（Esc）" aria-label="关闭查找" onClick={onClose}><X size={14} /></button>
      </div>
      {presetError ? <div className="chalklee-find-presets-error" role="alert">{presetError}</div> : null}
      {replacing ? <>
        <div className="chalklee-find-row">
          <span className="chalklee-find-toggle" aria-hidden="true" />
          <label className="chalklee-find-field">
            <Replace size={13} aria-hidden="true" />
            <input value={replacement} placeholder="替换为" aria-label="替换为" spellCheck={false}
              onChange={event => setReplacement(event.target.value)}
              onKeyDown={event => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); onReplace(replacement, event.metaKey || event.ctrlKey); } }} />
          </label>
          <button type="button" className="chalklee-find-text-button" title="替换当前一处（Enter）" disabled={!count.total} onClick={() => onReplace(replacement, false)}>替换</button>
          <button type="button" className="chalklee-find-text-button" title="全部替换（⌘/Ctrl+Enter），可一次撤销" disabled={!count.total} onClick={() => onReplace(replacement, true)}><ReplaceAll size={13} aria-hidden="true" />全部</button>
        </div>
        <div className="chalklee-find-row">
          <span className="chalklee-find-toggle" aria-hidden="true" />
          <div className="chalklee-find-field chalklee-find-type">
            <Pilcrow size={13} aria-hidden="true" />
            <span>整段设为</span>
            <AppSelect label="整段设为" value={type} options={types.options} menuWidth="fit" menuHeight={420} onChange={setType} />
          </div>
          <button type="button" className="chalklee-find-text-button" title={blocked?.one ?? "设置当前一处所在的整段"} disabled={!count.total || Boolean(blocked?.one)} onClick={() => types.onSet(type, false)}>设置</button>
          <button type="button" className="chalklee-find-text-button" title={blocked?.all ?? "设置找到的所有段落，可一次撤销"} disabled={!count.total || Boolean(blocked?.all)} onClick={() => types.onSet(type, true)}><CheckCheck size={13} aria-hidden="true" />全部</button>
        </div>
      </> : null}
    </div>
  );
}

const FIXED_IN = "题目、外框或表格";

/** ⌘F on the paper: find, step through and replace text or set its paragraphs, closing back onto the last match. */
export function ChalkLeeFindBar({ editor, request, onNotice, onClose }: { editor: Editor; request: { id: number; text: string }; onNotice(notice: string): void; onClose(): void }) {
  const [{ query, regexp }, setQuery] = useState({ query: request.text, regexp: false });
  const [count, setCount] = useState<FindCount>({ total: 0, current: -1 });
  const [target, setTarget] = useState<ChalkLeeFindMatch>();

  useEffect(() => {
    // Words selected on the paper are looked for as they are; the match the bar selected itself only takes the keyboard back.
    const find = chalkLeeFindKey.getState(editor.state), match = find?.matches[find.current], { from, to } = editor.state.selection;
    if (request.text && !(match?.from === from && match.to === to)) setQuery({ query: request.text, regexp: false });
  }, [editor, request]);

  useEffect(() => {
    const sync = () => {
      const find = chalkLeeFindKey.getState(editor.state);
      setCount({ total: find?.matches.length ?? 0, current: find?.current ?? -1 });
    };
    editor.on("transaction", sync);
    return () => { editor.off("transaction", sync); };
  }, [editor]);

  const dispatch = useCallback((transaction: Transaction | null) => {
    if (!transaction || editor.isDestroyed) return;
    const unchanged = transaction.selection.eq(editor.state.selection);
    editor.view.dispatch(transaction);
    const find = chalkLeeFindKey.getState(editor.state);
    const match = transaction.selectionSet ? find?.matches[find.current] : undefined;
    // A changed selection already requests its page. Revisiting the same match does not.
    const viewport = paperViewport(editor);
    if (unchanged && match && viewport && (match.from < viewport.start || match.to > viewport.end)) viewport.reveal?.(match.from);
    setTarget(match);
  }, [editor]);

  // ProseMirror only scrolls an active DOM selection. The find input owns focus here.
  useEffect(() => {
    if (!target || editor.isDestroyed) return;
    const root = editor.view.dom;
    const scroller = root.closest(".chalklee-editor-scroll");
    if (!scroller) return;
    const reveal = () => {
      if (editor.isDestroyed) return;
      const hit = root.querySelector(".chalklee-find-hit.current");
      if (!hit) return;
      scroller.removeEventListener("chalklee:pagination-change", reveal, true);
      const { from, to } = editor.state.selection;
      if (from !== target.from || to !== target.to || !hit.getClientRects().length) return;
      const rect = hit.getBoundingClientRect(), view = scroller.getBoundingClientRect();
      const bar = scroller.parentElement?.querySelector(".chalklee-find-bar")?.getBoundingClientRect();
      if (rect.top < view.top || rect.bottom > view.bottom || rect.left < view.left || rect.right > view.right ||
          (bar && rect.right > bar.left && rect.top < bar.bottom && rect.bottom > bar.top)) {
        hit.scrollIntoView({ block: "center", inline: "nearest" });
      }
    };
    const viewport = paperViewport(editor);
    if (viewport && (target.from < viewport.start || target.to > viewport.end)) {
      scroller.addEventListener("chalklee:pagination-change", reveal, true);
      return () => scroller.removeEventListener("chalklee:pagination-change", reveal, true);
    }
    reveal();
  }, [editor, target]);

  useEffect(() => {
    if (!editor.isDestroyed) dispatch(chalkLeeFindTransaction(editor.state, query, regexp));
  }, [editor, query, regexp, dispatch]);
  useEffect(() => () => { if (!editor.isDestroyed) editor.view.dispatch(chalkLeeFindClearTransaction(editor.state)); }, [editor]);

  const options = chalkLeePlainTypeOptions(editor.state);
  const types: FindTypes = {
    options, initial: "heading-2", fixedIn: FIXED_IN,
    found: (value, all) => { const found = chalkLeeFoundParagraphs(editor.state, value, all); return { ...found, change: found.change.length }; },
    onSet: (value, all) => {
      const found = types.found(value, all);
      dispatch(chalkLeeFoundParagraphsTransaction(editor.state, value, all));
      if (all && found.change) onNotice(findTypesNotice(options.find(option => option.value === value)?.label ?? "", found, FIXED_IN));
    }
  };
  return <FindBar query={query} regexp={regexp} focusRequest={request.id} count={count} types={types} onQuery={(text, expression) => setQuery({ query: text, regexp: expression })}
    onStep={direction => dispatch(chalkLeeFindStepTransaction(editor.state, direction))}
    onReplace={(replacement, all) => dispatch(chalkLeeReplaceTransaction(editor.state, replacement, all))}
    onClose={() => { onClose(); editor.commands.focus(); }} />;
}
