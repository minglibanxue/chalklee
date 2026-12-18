import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { markerExample, type MarkerRule } from "../../../shared/conversion/markerRules";
import { AppSelect } from "../ui/AppSelect";
import { chalkLeeCleanupKindName } from "./cleanup";
import { paperViewport } from "./paperViewport";
import {
  CHALKLEE_TIDY_GROUPS, chalkLeeTidyFindings, chalkLeeTidyGroupName, chalkLeeTidyIsClassName, chalkLeeTidyRule, chalkLeeTidyTransaction,
  type ChalkLeeTidyGroup, type ChalkLeeTidyItem
} from "./tidyFindings";
import { chalkLeeTidyClear, chalkLeeTidyKey, chalkLeeTidyShow } from "./tidyMode";
import { chalkLeeTypeAskFrom, chalkLeeTypeReviewed } from "./typeClassifier";
import { chalkLeeTypeCoverage } from "./typeCoverage";
import { chalkLeeCategoryNameIn, chalkLeeDocumentCategories } from "./questionCategories";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";
const LEVELS = [1, 2, 3, 4, 5, 6];

/** An item's place, which stays the same while the teacher looks elsewhere: dismissing one is remembered by it. */
const placeOf = (item: Pick<ChalkLeeTidyItem, "group" | "from">) => `${item.group}:${item.from}`;

/**
 * Writes the writings set here into the workspace's markers, which conversion reads too: the other markers stay as
 * they are, and a writing set again replaces the one saved before it.
 */
function mergedRules(saved: readonly MarkerRule[], ours: readonly MarkerRule[]): MarkerRule[] {
  const examples = new Set(ours.map(rule => markerExample(rule)));
  return [...saved.filter(rule => rule.kind !== "question" || !examples.has(markerExample(rule))), ...ours];
}

/** Spaces drawn as marks, or nobody could see which one goes. */
const showSpaces = (text: string) => text.replace(/\t/g, "⇥").replace(/　/g, "□").replace(/ /g, "␣");

type Snapshot = { items: readonly ChalkLeeTidyItem[]; current: number };

/**
 * 整理, first in 排版: what a paper typed by hand or pasted in leaves behind — extra spaces and blank lines, paragraphs
 * that read as headings but are still body text, and questions printed with 例1． that do not yet say their kind. Each
 * kind is counted and can be left out; 全部整理 does the rest in one undoable step, and 逐处看 marks them on the paper to
 * go through one at a time, any one kept as it is. With nothing to tidy it takes no room at all.
 */
/** A class the writing is set to, by name; a word of no class yet is the prefix of a new one. */
const classLabel = (word: string) => chalkLeeTidyIsClassName(word) ? word : `新的一类（${word}）`;

export function ChalkLeeTidyCard({ editor, paused = false, onNotice }: {
  editor: Editor;
  /** While a kind is picked for restyling, the paper shows that kind alone. */
  paused?: boolean;
  onNotice(text: string): void;
}) {
  const [found, setFound] = useState<readonly ChalkLeeTidyItem[] | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ items: [], current: -1 });
  const [stepping, setStepping] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<ChalkLeeTidyGroup>>(() => new Set());
  const [categories, setCategories] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  /** ChalkLee AI's word on each heading-like paragraph, by the paragraph's id: a level, or null for not a heading. */
  const [review, setReview] = useState<ReadonlyMap<string, number | null>>(() => new Map());
  const [asking, setAsking] = useState(false);
  /** Places the teacher kept as they are, carried through every edit so they still name the same spot. */
  const kept = useRef<Set<string>>(new Set());

  useEffect(() => {
    const follow = ({ transaction }: { transaction: Transaction }) => {
      const tidy = chalkLeeTidyKey.getState(editor.state);
      setSnapshot({ items: tidy?.items ?? [], current: tidy?.current ?? -1 });
      if (!transaction.docChanged || !kept.current.size) return;
      kept.current = new Set([...kept.current].map(place => {
        const [group, from] = place.split(":");
        return `${group}:${transaction.mapping.map(Number(from))}`;
      }));
    };
    editor.on("transaction", follow);
    return () => { editor.off("transaction", follow); };
  }, [editor]);

  // What the workspace already says each writing is comes before any guess from its words.
  useEffect(() => {
    let live = true;
    window.chalkLee.getConversionRules().then(saved => {
      if (!live) return;
      const said = saved.rules.filter(rule => rule.kind === "question" && rule.category)
        .map(rule => [markerExample(rule), rule.category as string] as const);
      if (said.length) setCategories(now => new Map([...said, ...now]));
    }, () => undefined);
    return () => { live = false; };
  }, []);

  /** Reads the paper afresh; while going through it, the marks stay on the place they were on. */
  const scan = useCallback(() => {
    if (editor.isDestroyed) return;
    const all = chalkLeeTidyFindings(editor.state.doc, { categories }).flatMap(item => {
      if (kept.current.has(placeOf(item))) return [];
      if (item.group !== "heading" || !review.has(item.id)) return [item];
      const level = review.get(item.id);
      return level ? [{ ...item, level }] : [];
    });
    setFound(all);
    const items = stepping && !paused ? all.filter(item => !excluded.has(item.group)) : [];
    const before = chalkLeeTidyKey.getState(editor.state);
    if (!items.length) {
      if (before?.items.length) editor.view.dispatch(chalkLeeTidyClear(editor.state));
      return;
    }
    const was = before?.items[before.current];
    let current = was ? items.findIndex(item => item.group === was.group && item.from === was.from) : -1;
    if (current < 0) {
      const from = was?.from ?? 0;
      current = items.findIndex(item => item.from >= from);
      if (current < 0) current = items.length - 1;
    }
    editor.view.dispatch(chalkLeeTidyShow(editor.state, items, current));
  }, [editor, categories, review, excluded, stepping, paused]);

  useEffect(() => { scan(); }, [scan]);
  // The paper is read again a moment after it changes, never on every step of a change.
  useEffect(() => {
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(scan, 400); };
    editor.on("update", later);
    return () => { window.clearTimeout(timer); editor.off("update", later); };
  }, [editor, scan]);
  useEffect(() => () => { if (!editor.isDestroyed) editor.view.dispatch(chalkLeeTidyClear(editor.state)); }, [editor]);

  const reveal = useCallback((item: ChalkLeeTidyItem) => {
    const root = editor.view.dom;
    const scroller = root.closest(".chalklee-editor-scroll");
    if (!scroller) return;
    const show = () => {
      scroller.removeEventListener("chalklee:pagination-change", show, true);
      const hit = root.querySelector(".chalklee-tidy-hit.current, .chalklee-tidy-question.current");
      if (!hit?.getClientRects().length) return;
      const rect = hit.getBoundingClientRect(), view = scroller.getBoundingClientRect();
      if (rect.top < view.top || rect.bottom > view.bottom) hit.scrollIntoView({ block: "center", inline: "nearest" });
    };
    const viewport = paperViewport(editor);
    if (viewport && (item.from < viewport.start || item.to > viewport.end)) {
      scroller.addEventListener("chalklee:pagination-change", show, true);
      if (viewport.reveal?.(item.from)) return;
      scroller.removeEventListener("chalklee:pagination-change", show, true);
    }
    requestAnimationFrame(show);
  }, [editor]);

  // A mark picked on the paper comes into view in the card, and the card's choice on the paper.
  const shownAt = useRef(-1);
  useEffect(() => {
    const item = snapshot.items[snapshot.current];
    if (!stepping || !item || shownAt.current === snapshot.current) return;
    shownAt.current = snapshot.current;
    reveal(item);
  }, [stepping, snapshot, reveal]);

  const goTo = (index: number) => {
    const { items } = snapshot;
    if (!items.length) return;
    editor.view.dispatch(chalkLeeTidyShow(editor.state, items, (index + items.length) % items.length));
  };

  /** Conversion reads the writings set here from now on. */
  const remember = (items: readonly ChalkLeeTidyItem[]) => {
    const rules = new Map<string, MarkerRule>();
    for (const item of items) {
      if (item.group !== "kind" || !item.category) continue;
      const rule = chalkLeeTidyRule(item.writing, item.category);
      if (rule) rules.set(item.writing, rule);
    }
    if (!rules.size) return;
    window.chalkLee.getConversionRules()
      .then(saved => window.chalkLee.saveConversionRules({ version: 1, rules: mergedRules(saved.rules, [...rules.values()]) }))
      .catch(() => undefined);
  };

  const tidy = (items: readonly ChalkLeeTidyItem[]) => {
    const transaction = chalkLeeTidyTransaction(editor.state, items);
    if (!transaction) return false;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
    remember(items);
    scan();
    return true;
  };

  const keep = (item: ChalkLeeTidyItem) => {
    kept.current.add(placeOf(item));
    scan();
  };

  // What 全部整理 would do, kind by kind: the numbers on the kinds add up to the one on it. A writing that does not
  // say which class it is (A1．) counts once the teacher has said so, in a line of its own.
  const settled = (found ?? []).filter(item => item.group !== "kind" || item.category);
  const counts: Partial<Record<ChalkLeeTidyGroup, number>> = {};
  for (const item of settled) counts[item.group] = (counts[item.group] ?? 0) + 1;
  const unsettled = new Map<string, number>();
  for (const item of found ?? []) if (item.group === "kind" && !item.category) unsettled.set(item.writing, (unsettled.get(item.writing) ?? 0) + 1);
  const ready = settled.filter(item => !excluded.has(item.group));
  const classOptions = (chosen?: string | null) => [...new Set([...chalkLeeDocumentCategories(editor.state.doc).map(category => chalkLeeCategoryNameIn(editor.state.doc, category)), ...(chosen ? [chosen] : [])])]
    .map(name => ({ value: name, label: classLabel(name) }));
  const tidyAll = () => {
    const done = ready.length;
    if (!tidy(ready)) return;
    onNotice(`已整理 ${done} 处，可撤销`);
  };

  const askAi = async () => {
    if (asking) return;
    setAsking(true);
    const suggestions = chalkLeeTypeCoverage(editor.state.doc).suggestions;
    const request = chalkLeeTypeAskFrom(editor.state.doc, suggestions);
    try {
      const answer = await window.chalkLee.classifyBlocks({ title: request.title, blocks: request.blocks });
      const reviewed = chalkLeeTypeReviewed(suggestions, answer);
      const asked = new Set(request.blocks.map(block => block.id));
      const said = new Map<string, number | null>();
      for (const item of reviewed) {
        if (!asked.has(item.id) || !item.ai) continue;
        said.set(item.id, item.ai === "paragraph" ? null : Number(/^heading-([1-6])$/.exec(item.value)?.[1]) || null);
      }
      const dropped = [...said.values()].filter(level => level === null).length;
      setReview(now => new Map([...now, ...said]));
      onNotice(dropped ? `ChalkLee AI 核对了 ${asked.size} 段，${dropped} 段不是标题，已去掉` : `ChalkLee AI 核对了 ${asked.size} 段，都像标题`);
    } catch (cause) {
      onNotice(`ChalkLee AI 没能核对：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally { setAsking(false); }
  };

  if (!found?.length) return null;
  const item = stepping ? snapshot.items[snapshot.current] : undefined;
  const sameWriting = item?.group === "kind" ? snapshot.items.filter(other => other.group === "kind" && other.writing === item.writing).length : 0;

  return <section className="chalklee-inspector-section chalklee-tidy-card" aria-label="整理">
    <header>
      <strong>整理</strong>
      <button type="button" className="chalklee-property-action" aria-pressed={stepping}
        onClick={() => { shownAt.current = -1; setStepping(now => !now); }}>{stepping ? "收起" : "逐处看"}</button>
    </header>
    <div className="chalklee-property-card chalklee-tidy-body">
      {settled.length ? <div className="chalklee-tidy-groups" role="group" aria-label="整理哪几类">
        {CHALKLEE_TIDY_GROUPS.filter(group => counts[group]).map(group => <button key={group} type="button" aria-pressed={!excluded.has(group)}
          title={excluded.has(group) ? `也整理${chalkLeeTidyGroupName(group)}` : `不整理${chalkLeeTidyGroupName(group)}`}
          onClick={() => setExcluded(now => { const next = new Set(now); if (!next.delete(group)) next.add(group); return next; })}>
          {chalkLeeTidyGroupName(group)}<span>{counts[group]}</span>
        </button>)}
      </div> : null}
      {item ? null : [...unsettled].map(([writing, count]) => <div key={writing} className="chalklee-tidy-unsettled">
        <span title={`${count} 道题前写着“${writing}”`}>“{writing}”{count} 道</span>
        <AppSelect className="chalklee-tidy-select" label={`“${writing}”是哪一类题`} placeholder="选择哪一类" value="" menuWidth="fit"
          options={classOptions()} onChange={value => setCategories(now => new Map(now).set(writing, value))} />
      </div>)}
      {item ? <div className="chalklee-tidy-step">
        <div className="chalklee-tidy-step-head">
          <span>{itemName(item)}</span>
          <span className="chalklee-tidy-count" aria-live="polite">{snapshot.current + 1}/{snapshot.items.length}</span>
          <button type="button" aria-label="上一处" title="上一处" onClick={() => goTo(snapshot.current - 1)}><ChevronUp size={14} /></button>
          <button type="button" aria-label="下一处" title="下一处" onClick={() => goTo(snapshot.current + 1)}><ChevronDown size={14} /></button>
        </div>
        {itemWords(item, sameWriting) ? <p className="chalklee-tidy-said" title={item.group === "heading" ? item.reason : undefined}>{itemWords(item, sameWriting)}</p> : null}
        <div className="chalklee-tidy-actions">
          {item.group === "heading" ? <>
            <button type="button" className="is-primary" onClick={() => tidy([item])}>设为标题 {item.level}</button>
            <AppSelect className="chalklee-tidy-select" label="设为其他级别的标题" placeholder="其他级别" value="" menuWidth="fit"
              options={LEVELS.filter(level => level !== item.level).map(level => ({ value: String(level), label: chalkLeeHeadingLevelName(level) }))}
              onChange={value => tidy([{ ...item, level: Number(value) }])} />
          </> : item.group === "kind" ? <>
            <AppSelect className="chalklee-tidy-select" label={`“${item.writing}”是哪一类题`} placeholder="选择" value={item.category ?? ""} menuWidth="fit"
              options={classOptions(item.category)}
              onChange={value => setCategories(now => new Map(now).set(item.writing, value))} />
            <button type="button" className="is-primary" disabled={!item.category} onClick={() => tidy([item])}>
              {item.category ? `设为${classLabel(item.category)}` : "设为…"}
            </button>
          </> : <button type="button" className="is-primary" onClick={() => tidy([item])}>{item.group === "blank" ? "删掉" : "清掉"}</button>}
          <button type="button" onClick={() => keep(item)}>不改</button>
          {item.group === "heading" ? <button type="button" className="chalklee-tidy-ai" disabled={asking} onClick={() => void askAi()}>
            {asking ? "正在核对…" : "ChalkLee AI 核对"}
          </button> : null}
        </div>
      </div> : null}
      {settled.length ? <button type="button" className="chalklee-tidy-all" disabled={!ready.length} onClick={tidyAll}>
        {ready.length ? `全部整理（${ready.length} 处）` : "全部整理"}
      </button> : null}
    </div>
  </section>;
}

/**
 * Beside a heading level picked in 排版: the paragraphs that read as this level but are still body text, so restyling
 * 标题 2 reaches them too once they are set as it, in one undoable step.
 */
export function ChalkLeeTypesetHint({ editor, kind }: { editor: Editor; kind: string }) {
  const level = Number(/^h([1-6])$/.exec(kind)?.[1]) || 0;
  const [items, setItems] = useState<readonly ChalkLeeTidyItem[]>([]);
  useEffect(() => {
    if (!level) { setItems([]); return; }
    const read = () => { if (!editor.isDestroyed) setItems(chalkLeeTidyFindings(editor.state.doc).filter(item => item.group === "heading" && item.level === level)); };
    read();
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(read, 400); };
    editor.on("update", later);
    return () => { window.clearTimeout(timer); editor.off("update", later); };
  }, [editor, level]);
  if (!items.length) return null;
  const setAll = () => {
    const transaction = chalkLeeTidyTransaction(editor.state, items);
    if (!transaction) return;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
  };
  return <div className="chalklee-typeset-hint" title={items.map(item => item.group === "heading" ? item.words : "").join("\n")}>
    <span>另有 {items.length} 段像标题 {level}</span>
    <button type="button" className="chalklee-property-action" onClick={setAll}>都设为标题 {level}</button>
  </div>;
}

function itemName(item: ChalkLeeTidyItem) {
  if (item.group === "space") return chalkLeeCleanupKindName(item.kind);
  if (item.group === "blank") return "多余空行";
  if (item.group === "heading") return "像标题的段落";
  return "分类";
}

function itemWords(item: ChalkLeeTidyItem, sameWriting: number) {
  if (item.group === "space") return `${showSpaces(item.before)} → ${showSpaces(item.after)}`;
  if (item.group === "blank") return "";
  if (item.group === "heading") return item.words;
  return sameWriting > 1 ? `题前写着“${item.writing}”，共 ${sameWriting} 道` : `题前写着“${item.writing}”`;
}
