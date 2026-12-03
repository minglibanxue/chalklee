import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Plus, X } from "lucide-react";
import { MARKER_KIND_LABELS, MARKER_KINDS, markerExample, markerRuleFromExample, previewMarkerRules, type MarkerKind, type MarkerPreviewKind, type MarkerRuleSet } from "../../../shared/conversion/markerRules";
import { AppSelect } from "../ui/AppSelect";
import { ImportDialog } from "./SingleImport";

type Row = { id: string; kind: MarkerKind; text: string };

const KIND_OPTIONS = MARKER_KINDS.map(kind => ({ value: kind, label: MARKER_KIND_LABELS[kind] }));
const PREVIEW_TAGS: Record<Exclude<MarkerPreviewKind, "question" | "body">, string> = { answer: "答案", analysis: "解析", option: "选项", ignore: "不是题目" };
const rowsOf = (set: MarkerRuleSet): Row[] => set.rules.map(rule => ({ id: rule.id, kind: rule.kind, text: markerExample(rule) }));
let added = 0;

/**
 * Converting by the markers an original prints, without a model. The teacher writes each marker as printed and says
 * what it opens; the original's opening lines show at once what the conversion will make of them.
 */
export function RuleConversionDialog({ sourcePath, onConvert, onClose }: { sourcePath: string; onConvert(): Promise<void>; onClose(): void }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [lines, setLines] = useState<string[] | null>(null);
  const [sampleError, setSampleError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const focusLast = useRef(false);
  useEffect(() => {
    let live = true;
    window.chalkLee.getConversionRules().then(set => { if (live) setRows(rowsOf(set)); }, cause => { if (live) { setRows([]); setError(messageOf(cause, "没能读取标记，请重试。")); } });
    window.chalkLee.readConversionRuleSample(sourcePath).then(value => { if (live) setLines(value); }, cause => { if (live) { setLines([]); setSampleError(messageOf(cause, "没能读取原稿。")); } });
    return () => { live = false; };
  }, [sourcePath]);
  useEffect(() => {
    if (!focusLast.current) return;
    focusLast.current = false;
    listRef.current?.querySelector<HTMLInputElement>(".rule-conversion-row:last-child input")?.focus();
  }, [rows?.length]);
  const set = useMemo((): MarkerRuleSet => ({ version: 1, rules: (rows ?? []).flatMap(row => markerRuleFromExample(row.kind, row.text, row.id) ?? []) }), [rows]);
  const preview = useMemo(() => lines ? previewMarkerRules(set, lines) : [], [set, lines]);
  const questions = preview.filter(line => line.kind === "question").length;
  const update = (id: string, change: Partial<Row>) => setRows(current => current?.map(row => row.id === id ? { ...row, ...change } : row) ?? current);
  const convert = async () => {
    setBusy(true); setError("");
    try { await window.chalkLee.saveConversionRules(set); await onConvert(); }
    catch (cause) { setError(messageOf(cause, "转换未能开始，请重试。")); setBusy(false); }
  };
  const unreadable = lines !== null && !lines.length;
  return createPortal(<ImportDialog title="按规则转换" className="rule-conversion-dialog" initialFocus=".rule-conversion-row input" onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); void convert(); }}>
      <p>照原稿的样子写出标记，数字代表任意题号。常见的题号、选项、【答案】和【解析】不用写。</p>
      <div ref={listRef} className="rule-conversion-rows" role="list" aria-label="标记">
        {(rows ?? []).map(row => {
          const invalid = !!row.text.trim() && !markerRuleFromExample(row.kind, row.text);
          return <div key={row.id} className="rule-conversion-row" role="listitem">
            <AppSelect className="rule-conversion-kind" label="标记的用途" value={row.kind} options={KIND_OPTIONS} onChange={value => update(row.id, { kind: value as MarkerKind })} />
            <input value={row.text} maxLength={20} aria-label="原稿上的标记" aria-invalid={invalid || undefined} placeholder="如 例1．"
              title={invalid ? "只有题号的标记已经认得，不用写" : undefined} onChange={event => update(row.id, { text: event.target.value })} />
            <button type="button" className="rule-conversion-remove" aria-label="删除这条标记" onClick={() => setRows(current => current?.filter(item => item.id !== row.id) ?? current)}><X size={14} /></button>
          </div>;
        })}
      </div>
      <button type="button" className="rule-conversion-add" disabled={!rows || rows.length >= 32}
        onClick={() => { focusLast.current = true; setRows(current => [...(current ?? []), { id: `added_${Date.now().toString(36)}${++added}`, kind: "question", text: "" }]); }}><Plus size={14} aria-hidden="true" />添加标记</button>
      <section className="rule-conversion-preview" aria-label="原稿开头的整理结果">
        <header><span>原稿开头</span>{lines?.length ? <span>{questions ? `${questions} 道题` : "没有认出题目"}</span> : null}</header>
        {lines === null ? <p>正在读取原稿…</p>
          : unreadable ? <p>{sampleError || "原稿开头的文字不能直接读取（多为扫描件），请用 ChalkLee AI 转换。"}</p>
          : <ol>{preview.map((line, index) => <li key={index} data-kind={line.kind}>
            <span className="rule-conversion-tag">{line.kind === "question" ? line.label || "无题号" : line.kind === "body" ? "" : PREVIEW_TAGS[line.kind]}</span>
            <span className="rule-conversion-text" title={line.text}>{line.text}</span>
          </li>)}</ol>}
      </section>
      {error ? <p className="rule-conversion-error" role="alert">{error}</p> : null}
      <footer><button type="button" onClick={onClose}>取消</button><button type="submit" className="primary" disabled={busy || !rows || unreadable}>{busy ? "正在开始" : "转换"}</button></footer>
    </form>
  </ImportDialog>, document.body);
}

const messageOf = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
