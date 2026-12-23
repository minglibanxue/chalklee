import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ChevronDown, ChevronUp, ListOrdered, LoaderCircle, Plus, X } from "lucide-react";
import { MARKER_KIND_LABELS, MARKER_KINDS, markerExample, markerRuleFromExample, type MarkerKind, type MarkerRuleSet, type RuleLine, type RuleLineKind, type RulePreview } from "../../../shared/conversion/markerRules";
import { AppSelect } from "../ui/AppSelect";
import { SidebarOverlayScrollArea } from "../ui/SidebarOverlayScrollArea";
import { QuestionBankText } from "../questionBank/QuestionBankContent";
import { lineAtPoint, lineMarker, locateTextOf, markerSuggestions, markLine, occurrenceBefore, type MarkerRow } from "./ruleLines";

const KIND_OPTIONS = MARKER_KINDS.map(kind => ({ value: kind, label: MARKER_KIND_LABELS[kind] }));
const NO_HIGHLIGHT = { words: [], tokens: [] };
const LINE_TAGS: Record<Exclude<RuleLineKind, "question">, string> = { stem: "题干", option: "选项", answer: "答案", analysis: "解析", heading: "标题", paragraph: "段落", ignore: "不是题目", kept: "原图" };
const MARKER_OF_LINE: Partial<Record<RuleLineKind, MarkerKind>> = { question: "question", answer: "answer", analysis: "analysis", ignore: "ignore" };
const rowsOf = (set: MarkerRuleSet): MarkerRow[] => set.rules.map(rule => ({ id: rule.id, kind: rule.kind, text: markerExample(rule) }));
const tagOf = (line: RuleLine) => line.kind === "question" ? line.label || "无题号" : LINE_TAGS[line.kind];
let added = 0;
const freshId = () => `added_${Date.now().toString(36)}${++added}`;

/** A click on the PDF original, in thousandths of the page; `seq` tells a repeated click from one already shown. */
export interface RulePanelPoint { page: number; x: number; y: number; seq: number }

/**
 * Converting by the markers an original prints, tried on the whole original before anything is saved. The original stays
 * in the middle to write the markers from; each change shows at once how every line is read, the questions, and the
 * places the conversion will list for checking. A line clicked here is shown in the original, and a line read wrong
 * can be marked from itself. The markers are the workspace's, kept as they are written.
 */
export function RuleConversionPanel({ sourcePath, joined, again = false, modifiedAt, point, onLocate, onConvert, onUseAi, onClose }: {
  sourcePath: string; joined?: string[];
  /** Converted before: the markers are changed to convert it again into the same ChalkLee. */
  again?: boolean;
  /** The original as last saved: a Markdown changed in its editor is read again. */
  modifiedAt: number;
  point?: RulePanelPoint;
  /** Show this line in the original: where it is printed in a PDF, or its words, counted from the start, otherwise. */
  onLocate(place: { page?: number; box?: [number, number, number, number]; text?: string; occurrence?: number }): void;
  onConvert(): Promise<void>;
  /** The rules read nothing worth converting: offer ChalkLee AI for this original. */
  onUseAi(): void;
  onClose(): void;
}) {
  const [rows, setRows] = useState<MarkerRow[] | null>(null);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [reading, setReading] = useState(true);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [current, setCurrent] = useState(-1);
  const rowsRef = useRef<HTMLDivElement>(null);
  const linesRef = useRef<HTMLElement>(null);
  const focusLast = useRef(false);
  const turn = useRef(0);
  const saved = useRef<string | null>(null);
  const set = useMemo((): MarkerRuleSet => ({ version: 1, rules: (rows ?? []).flatMap(row => markerRuleFromExample(row.kind, row.text, row.id) ?? []) }), [rows]);
  // What the markers mean, without the ids: a row added empty or written the same changes nothing to read again.
  const meaning = useMemo(() => JSON.stringify(set.rules.map(rule => [rule.kind, rule.prefix, rule.number, rule.suffix])), [set]);
  const latest = useRef({ set, meaning });
  latest.current = { set, meaning };

  useEffect(() => {
    let live = true;
    window.chalkLee.getConversionRules().then(value => {
      if (!live) return;
      saved.current = JSON.stringify(value.rules.map(rule => [rule.kind, rule.prefix, rule.number, rule.suffix]));
      setRows(rowsOf(value));
    }, cause => { if (live) { setRows([]); setError(messageOf(cause, "没能读取标记，请重试。")); } });
    const off = window.chalkLee.onRuleConversionPreviewProgress(value => { if (live && value.sourcePath === sourcePath) setProgress(value.message); });
    return () => {
      live = false; off();
      // Leaving keeps the markers as written, and lets go of the pages read for trying them.
      if (saved.current !== null && latest.current.meaning !== saved.current) void window.chalkLee.saveConversionRules(latest.current.set).catch(() => undefined);
      void window.chalkLee.endRuleConversionPreview().catch(() => undefined);
    };
  }, [sourcePath]);

  // Each change of the markers reads the whole original again, a moment after the typing stops.
  useEffect(() => {
    if (!rows) return;
    const mine = ++turn.current;
    setReading(true);
    const timer = setTimeout(() => {
      window.chalkLee.previewRuleConversion(sourcePath, set, joined).then(value => {
        if (mine !== turn.current || value === null) return;
        setPreview(value); setReading(false); setError("");
      }, cause => { if (mine === turn.current) { setReading(false); setError(messageOf(cause, "没能读取原稿，请重试。")); } });
    }, preview ? 350 : 0);
    return () => clearTimeout(timer);
    // `set` changes with every keystroke; what it means is what is read.
  }, [meaning, sourcePath, modifiedAt, rows === null, JSON.stringify(joined)]);

  // Markers are the workspace's: kept as they are written, as settings are.
  useEffect(() => {
    if (!rows || saved.current === null || meaning === saved.current) return;
    const timer = setTimeout(() => {
      const value = latest.current;
      window.chalkLee.saveConversionRules(value.set).then(() => { saved.current = value.meaning; }, cause => setError(messageOf(cause, "没能保存标记，请重试。")));
    }, 600);
    return () => clearTimeout(timer);
  }, [meaning]);

  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    rowsRef.current?.querySelector<HTMLInputElement>(".rule-marker-row:last-child input")?.focus();
  }, [rows?.length]);

  const lines = preview && "lines" in preview ? preview.lines : [];
  const doubts = useMemo(() => lines.flatMap((line, index) => line.doubt ? [index] : []), [lines]);
  // What the original begins lines with again and again that nothing reads yet, to be set without writing it out.
  const suggestions = useMemo(() => rows ? markerSuggestions(lines, rows) : [], [lines, rows]);
  // A new reading keeps the line in view if it is still there; the list may have changed around it.
  useEffect(() => { setCurrent(index => index < lines.length ? index : -1); }, [lines]);

  const show = (index: number, locate = true) => {
    const line = lines[index];
    if (!line) return;
    setCurrent(index);
    // Keys moving through the lines take the focus along; a click in the original leaves it there.
    const keyed = !!linesRef.current?.contains(document.activeElement);
    requestAnimationFrame(() => {
      const row = linesRef.current?.querySelector<HTMLElement>(`[data-line="${index}"]`);
      row?.scrollIntoView({ block: "nearest" });
      if (keyed) row?.querySelector<HTMLElement>(".rule-line-text")?.focus({ preventScroll: true });
    });
    if (!locate) return;
    if (line.page) onLocate({ page: line.page, ...(line.box ? { box: line.box } : {}) });
    else {
      const text = locateTextOf(line);
      if (text) onLocate({ text, occurrence: occurrenceBefore(lines, index, text) });
    }
  };
  // A click on the PDF original finds its line here; the original already shows the place.
  useEffect(() => {
    if (!point || !lines.length) return;
    const index = lineAtPoint(lines, point);
    if (index >= 0) show(index, false);
  }, [point?.seq]);

  const step = (direction: 1 | -1) => {
    if (!doubts.length) return;
    const next = direction > 0 ? doubts.find(index => index > current) ?? doubts[0] : [...doubts].reverse().find(index => index < current) ?? doubts.at(-1)!;
    show(next);
  };
  const update = (id: string, change: Partial<MarkerRow>) => setRows(value => value?.map(row => row.id === id ? { ...row, ...change } : row) ?? value);
  const convert = async () => {
    if (starting) return;
    setStarting(true); setError("");
    try {
      const value = latest.current;
      await window.chalkLee.saveConversionRules(value.set);
      saved.current = value.meaning;
      await onConvert();
    } catch (cause) { setError(messageOf(cause, "转换未能开始，请重试。")); setStarting(false); }
  };
  const onLinesKey = (event: KeyboardEvent<HTMLElement>) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key) || (event.target as HTMLElement).closest(".app-select")) return;
    event.preventDefault();
    show(Math.min(lines.length - 1, Math.max(0, current + (event.key === "ArrowDown" ? 1 : -1))));
  };

  const unreadable = preview && "unreadable" in preview ? preview.unreadable : "";
  const questions = preview && "lines" in preview ? preview.questions : 0;
  return <section className="rule-conversion-panel" aria-label="按规则转换">
    <header className="question-pane-header">
      <ListOrdered size={15} aria-hidden="true" />
      <strong>按规则转换</strong>
      <span className="sidebar-pane-actions"><button type="button" className="rule-conversion-close" title="关闭" aria-label="关闭按规则转换" onClick={onClose}><X size={15} /></button></span>
    </header>
    <div className="rule-conversion-markers">
      <p>照原稿写出标记，数字代表任意题号。常见的题号、例题和练习、选项、【答案】和【解析】不用写。</p>
      <div ref={rowsRef} className="rule-marker-rows" role="list" aria-label="标记">
        {(rows ?? []).map(row => {
          const invalid = !!row.text.trim() && !markerRuleFromExample(row.kind, row.text);
          return <div key={row.id} className="rule-marker-row" role="listitem">
            <AppSelect className="rule-marker-kind" label="标记的用途" value={row.kind} options={KIND_OPTIONS} onChange={value => update(row.id, { kind: value as MarkerKind })} />
            <input value={row.text} maxLength={20} aria-label="原稿上的标记" aria-invalid={invalid || undefined} placeholder="如 例1．"
              title={invalid ? "只有题号的标记已经认得，不用写" : undefined} onChange={event => update(row.id, { text: event.target.value })} />
            <button type="button" className="rule-marker-remove" title="删除" aria-label="删除这条标记" onClick={() => setRows(value => value?.filter(item => item.id !== row.id) ?? value)}><X size={14} /></button>
          </div>;
        })}
      </div>
      {suggestions.length ? <div className="rule-marker-suggestions" role="group" aria-label="原稿里常见的开头">
        <span>原稿里常见</span>
        <div>{suggestions.map(item => <AppSelect key={item.marker} className="rule-marker-suggestion" label={`“${item.marker}”开头的是`} title={`原稿里有 ${item.count} 行以“${item.marker}”开头，选它的用途`}
          value="" placeholder={item.marker} valueLabel={item.marker} menuWidth="fit" disabled={(rows?.length ?? 32) >= 32}
          options={KIND_OPTIONS.filter(option => item.kinds.includes(option.value)).map(option => ({ ...option, group: `“${item.marker}”开头的是` }))}
          onChange={kind => setRows(value => value ? markLine(value, item.marker, kind as MarkerKind, freshId()) : value)} />)}</div>
      </div> : null}
      <button type="button" className="rule-marker-add" disabled={!rows || rows.length >= 32}
        onClick={() => { focusLast.current = true; setRows(value => [...(value ?? []), { id: freshId(), kind: "question", text: "" }]); }}><Plus size={14} aria-hidden="true" />添加标记</button>
    </div>
    <div className="rule-conversion-summary" role="status">
      {unreadable ? <strong>不能按规则转换</strong>
        : preview ? <span><strong>{questions ? `${questions} 道题` : "没有认出题目"}</strong>{doubts.length ? <span className="rule-conversion-doubts">{doubts.length} 处要核对</span> : null}</span>
        : <span>{progress || "正在读取原稿"}</span>}
      {reading ? <LoaderCircle size={14} className="ai-import-spinner" aria-label="正在更新" /> : null}
      {doubts.length ? <span className="rule-conversion-steps">
        <button type="button" title="上一处要核对的地方" aria-label="上一处要核对的地方" onClick={() => step(-1)}><ChevronUp size={15} /></button>
        <button type="button" title="下一处要核对的地方" aria-label="下一处要核对的地方" onClick={() => step(1)}><ChevronDown size={15} /></button>
      </span> : null}
    </div>
    <SidebarOverlayScrollArea ref={linesRef} className="rule-conversion-lines" ariaLabel="整理结果" onKeyDown={onLinesKey}>
      {unreadable ? <p className="rule-conversion-note">{unreadable}</p>
        : !preview ? null
        : !lines.length ? <p className="rule-conversion-note">原稿里没有读到文字。</p>
        : <ol>{lines.map((line, index) => {
          const isCurrent = index === current;
          // The line being looked at says what it is, and can be marked as something else from its own opening.
          const marking = isCurrent ? lineMarker(line) : undefined, marker = marking?.marker;
          const choices = marking ? KIND_OPTIONS.filter(option => marking.kinds.includes(option.value)).map(option => ({ ...option, group: `“${marking.marker}”开头的是` })) : [];
          return <li key={index} data-line={index} data-kind={line.kind} aria-current={isCurrent || undefined} className={line.doubt ? "has-doubt" : undefined}>
            {choices.length ? <AppSelect className="rule-line-kind" label="这一行是" title={`把“${marker}”设为标记`} value={MARKER_OF_LINE[line.kind] ?? ""} placeholder={tagOf(line)} valueLabel={tagOf(line)}
              options={choices} menuWidth="fit" onChange={kind => setRows(value => value ? markLine(value, marker!, kind as MarkerKind, freshId()) : value)} />
              : <span className="rule-line-tag">{tagOf(line)}</span>}
            <button type="button" className="rule-line-text" tabIndex={isCurrent || current < 0 && index === 0 ? 0 : -1} title={line.text} onClick={() => show(index)}>
              <span><QuestionBankText text={line.text} highlight={NO_HIGHLIGHT} /></span>
              {line.doubt ? <small>{line.doubt}</small> : null}
            </button>
          </li>;
        })}</ol>}
    </SidebarOverlayScrollArea>
    <footer className="rule-conversion-footer">
      {error ? <p role="alert">{error}</p> : null}
      {/* Nothing to convert by rules, or no question in what was read: ChalkLee AI is the way on. */}
      <div className="rule-conversion-actions">
        {unreadable && !again ? <button type="button" className="rule-conversion-start" onClick={onUseAi}>改用 ChalkLee AI</button>
          : <>
            {!again && preview && !reading && !questions ? <button type="button" className="rule-conversion-other" onClick={onUseAi}>改用 ChalkLee AI</button> : null}
            <button type="button" className="rule-conversion-start" disabled={starting || !rows || !!unreadable} title={again ? "更新原来的 ChalkLee，你改过的内容保留，更新前的内容在版本历史中" : undefined} onClick={() => void convert()}>{starting ? "正在开始" : again ? "重新转换" : "转换"}</button>
          </>}
      </div>
    </footer>
  </section>;
}

const messageOf = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
