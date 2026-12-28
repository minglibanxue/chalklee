import type { Editor } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import type { Transaction } from "@tiptap/pm/state";
import { ChevronDown, ChevronUp, LocateFixed } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { markerExample } from "../../../shared/conversion/markerRules";
import { ChalkLeeContentPreview } from "./ChalkLeeContentPreview";
import { AppSelect } from "../ui/AppSelect";
import { chalkLeeCleanupKindName } from "./cleanup";
import { paperViewport } from "./paperViewport";
import { openChalkLeePut } from "./putIntoQuestion";
import {
  CHALKLEE_TIDY_GROUPS, chalkLeeTidyFindings, chalkLeeTidyGroupName, chalkLeeTidyTransaction,
  type ChalkLeeTidyGroup, type ChalkLeeTidyItem
} from "./tidyFindings";
import { chalkLeeRememberWritings } from "./tidyMarkers";
import { chalkLeeTidyClear, chalkLeeTidyKey, chalkLeeTidyShow } from "./tidyMode";
import { chalkLeeTypeAskFrom, chalkLeeTypeReviewed } from "./typeClassifier";
import { chalkLeeTypeCoverage } from "./typeCoverage";
import { chalkLeeCategoryNameIn, chalkLeeDocumentCategories } from "./questionCategories";
import { chalkLeeHeadingLevelName } from "../../../shared/document/specialParagraphs";
const LEVELS = [1, 2, 3, 4, 5, 6];

/** An item's place, which stays the same while the teacher looks elsewhere: dismissing one is remembered by it. */
const placeOf = (item: Pick<ChalkLeeTidyItem, "group" | "from">) => `${item.group}:${item.from}`;

/** Spaces drawn as marks, or nobody could see which one goes. */
const showSpaces = (text: string) => text.replace(/\t/g, "⇥").replace(/　/g, "□").replace(/ /g, "␣");

type Snapshot = { items: readonly ChalkLeeTidyItem[]; current: number };
const NOTHING: Snapshot = { items: [], current: -1 };

/**
 * 待整理, first on 整理's page of 排版: what a paper typed by hand, pasted in or converted leaves behind — questions still
 * in plain words, extra spaces and blank lines, paragraphs that read as headings but are still body text, and questions printed with 例1． that do not yet say
 * their kind. They are marked on the paper and gone through one at a time, any one kept as it is, or all done in one
 * undoable step; one kind picked, the marks, the steps and the button are of that kind alone.
 */
export function ChalkLeeTidyCard({ editor, shown, onNotice }: {
  editor: Editor;
  /** Whether the teacher is on 整理's page: the marks are on the paper only then. */
  shown: boolean;
  onNotice(text: string): void;
}) {
  const [found, setFound] = useState<readonly ChalkLeeTidyItem[] | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>(NOTHING);
  /** The one kind looked at, or null for all of them. */
  const [group, setGroup] = useState<ChalkLeeTidyGroup | null>(null);
  const [categories, setCategories] = useState<ReadonlyMap<string, string | null>>(() => new Map());
  /** ChalkLee AI's word on each heading-like paragraph, by the paragraph's id: a level, or null for not a heading. */
  const [review, setReview] = useState<ReadonlyMap<string, number | null>>(() => new Map());
  const [asking, setAsking] = useState(false);
  /** Places the teacher kept as they are, carried through every edit so they still name the same spot. */
  const kept = useRef<Set<string>>(new Set());

  useEffect(() => {
    const follow = ({ transaction }: { transaction: Transaction }) => {
      const tidy = chalkLeeTidyKey.getState(editor.state);
      setSnapshot(tidy?.items.length ? { items: tidy.items, current: tidy.current } : NOTHING);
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

  /** The first place in view, or else below it: where the steps start, so that the paper moves no more than it has to. */
  const firstInView = useCallback((items: readonly ChalkLeeTidyItem[]) => {
    const scroller = editor.view.dom.closest(".chalklee-editor-scroll");
    if (!scroller) return 0;
    const top = scroller.getBoundingClientRect().top, viewport = paperViewport(editor);
    const index = items.findIndex(item => {
      if (viewport && item.from < viewport.start) return false;
      return viewport && item.from >= viewport.end || editor.view.coordsAtPos(item.from).bottom > top;
    });
    return index < 0 ? items.length - 1 : index;
  }, [editor]);

  /** Reads the paper afresh; the marks stay on the place they were on. */
  const scan = useCallback(() => {
    if (editor.isDestroyed) return;
    const all = chalkLeeTidyFindings(editor.state.doc, { categories }).flatMap(item => {
      if (kept.current.has(placeOf(item))) return [];
      if (item.group !== "heading" || !review.has(item.id)) return [item];
      const level = review.get(item.id);
      return level ? [{ ...item, level }] : [];
    });
    setFound(all);
    // The kind looked at is done with: back to all of them.
    const only = group && all.some(item => item.group === group) ? group : null;
    setGroup(only);
    if (!shown) return;
    const items = only ? all.filter(item => item.group === only) : all;
    const before = chalkLeeTidyKey.getState(editor.state);
    if (!items.length) {
      if (before?.items.length) editor.view.dispatch(chalkLeeTidyClear(editor.state));
      return;
    }
    // Another kind picked is looked for from what is in view, not from where the last one was.
    const last = before?.items[before.current], was = last && (!only || last.group === only) ? last : undefined;
    let current = was ? items.findIndex(item => item.group === was.group && item.from === was.from) : firstInView(items);
    if (current < 0) {
      current = items.findIndex(item => item.from >= was!.from);
      if (current < 0) current = items.length - 1;
    }
    editor.view.dispatch(chalkLeeTidyShow(editor.state, items, current));
  }, [editor, categories, review, group, shown, firstInView]);

  useEffect(() => { scan(); }, [scan]);
  // The paper is read again a moment after it changes, never on every step of a change.
  useEffect(() => {
    let timer: number | undefined;
    const later = () => { window.clearTimeout(timer); timer = window.setTimeout(scan, 400); };
    editor.on("update", later);
    return () => { window.clearTimeout(timer); editor.off("update", later); };
  }, [editor, scan]);
  useEffect(() => {
    if (!shown) return;
    return () => { if (!editor.isDestroyed) editor.view.dispatch(chalkLeeTidyClear(editor.state)); };
  }, [editor, shown]);

  const reveal = useCallback((item: ChalkLeeTidyItem, how: "near" | "center") => {
    const root = editor.view.dom;
    const scroller = root.closest(".chalklee-editor-scroll");
    if (!scroller) return;
    const show = () => {
      scroller.removeEventListener("chalklee:pagination-change", show, true);
      const hit = root.querySelector(".chalklee-tidy-hit.current, .chalklee-tidy-question.current");
      if (!hit?.getClientRects().length) return;
      const rect = hit.getBoundingClientRect(), view = scroller.getBoundingClientRect();
      if (how === "center" || rect.top < view.top || rect.bottom > view.bottom) hit.scrollIntoView({ block: "center", inline: "nearest" });
    };
    const viewport = paperViewport(editor);
    if (viewport && (item.from < viewport.start || item.to > viewport.end)) {
      scroller.addEventListener("chalklee:pagination-change", show, true);
      if (viewport.reveal?.(item.from)) return;
      scroller.removeEventListener("chalklee:pagination-change", show, true);
    }
    requestAnimationFrame(show);
  }, [editor]);

  // The paper goes to a place only when the card is asked to: brought to the middle when the teacher looks for it, moved
  // no more than it takes after one is dealt with. An edit or a mark picked on the paper leaves the paper where it is.
  const going = useRef<"near" | "center" | null>(null);
  useEffect(() => {
    const item = snapshot.items[snapshot.current], how = going.current;
    if (!shown || !item || !how) return;
    going.current = null;
    reveal(item, how);
  }, [shown, snapshot, reveal]);

  const goTo = (index: number) => {
    const { items } = snapshot;
    if (!items.length) return;
    going.current = "center";
    editor.view.dispatch(chalkLeeTidyShow(editor.state, items, (index + items.length) % items.length));
  };

  const tidy = (items: readonly ChalkLeeTidyItem[]) => {
    const transaction = chalkLeeTidyTransaction(editor.state, items);
    if (!transaction) return false;
    editor.view.dispatch(transaction);
    editor.view.dispatch(closeHistory(editor.state.tr));
    // Conversion reads the writings set here from now on.
    chalkLeeRememberWritings(items);
    scan();
    return true;
  };

  /** One place done, on to the next; many done at once, the paper stays where the teacher sees them done. */
  const settle = (item: ChalkLeeTidyItem) => {
    going.current = "near";
    if (!tidy([item])) going.current = null;
  };

  const look = (next: ChalkLeeTidyGroup | null) => {
    if (next === group) return;
    if (shown) going.current = "near";
    setGroup(next);
  };

  const keep = (item: ChalkLeeTidyItem) => {
    kept.current.add(placeOf(item));
    going.current = "near";
    scan();
  };

  const counts: Partial<Record<ChalkLeeTidyGroup, number>> = {};
  for (const item of found ?? []) counts[item.group] = (counts[item.group] ?? 0) + 1;
  const groups = CHALKLEE_TIDY_GROUPS.filter(name => counts[name]);
  const looked = (found ?? []).filter(item => !group || item.group === group);
  // Keep answers awaiting a choice of question and markers awaiting a category out of the batch.
  const ready = looked.filter(item => item.group === "kind" ? item.category : item.group !== "answer" || !item.manual);
  const unsettled = new Map<string, number>();
  for (const item of looked) if (item.group === "kind" && !item.category) unsettled.set(item.writing, (unsettled.get(item.writing) ?? 0) + 1);
  // The document's kinds of question by name, and the one the writing says where the document has none of it yet.
  const classOptions = (chosen?: string | null) => {
    const listed = chalkLeeDocumentCategories(editor.state.doc).map(category => chalkLeeCategoryNameIn(editor.state.doc, category));
    return [...new Set([...listed, ...(chosen ? [chosen] : [])])].map(name => ({ value: name, label: name, ...listed.includes(name) ? {} : { meta: "新种类" } }));
  };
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
      const tidy = chalkLeeTidyKey.getState(editor.state), at = tidy?.items[tidy.current];
      if (at?.group === "heading" && said.get(at.id) === null) going.current = "near";
      setReview(now => new Map([...now, ...said]));
      onNotice(dropped ? `ChalkLee AI 核对了 ${asked.size} 段，${dropped} 段不是标题，已去掉` : `ChalkLee AI 核对了 ${asked.size} 段，都像标题`);
    } catch (cause) {
      onNotice(`ChalkLee AI 没能核对：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally { setAsking(false); }
  };

  if (!found) return null;
  if (!found.length) return <section className="chalklee-inspector-section chalklee-tidy-card" aria-label="待整理">
    <header><strong>待整理</strong></header>
    <div className="chalklee-property-card"><div className="chalklee-property-row chalklee-property-none">暂无</div></div>
  </section>;
  const item = shown ? snapshot.items[snapshot.current] : undefined;
  const sameWriting = item?.group === "kind" ? snapshot.items.filter(other => other.group === "kind" && other.writing === item.writing).length : 0;

  const words = item && itemWords(item, sameWriting);
  return <section className="chalklee-inspector-section chalklee-tidy-card" aria-label="待整理">
    <header><strong>待整理</strong></header>
    <div className="chalklee-property-card chalklee-tidy-body">
      {groups.length > 1 ? <div className="chalklee-tidy-groups" role="group" aria-label="看哪一类">
        <button type="button" className="is-all" aria-pressed={!group} onClick={() => look(null)}>全部<span>{found.length}</span></button>
        {groups.map(name => <button key={name} type="button" aria-pressed={group === name} onClick={() => look(group === name ? null : name)}>
          {chalkLeeTidyGroupName(name)}<span>{counts[name]}</span>
        </button>)}
      </div> : null}
      {item ? <div className="chalklee-tidy-step">
        <div className="chalklee-tidy-step-head">
          <span title={itemName(item)}>{itemName(item)}</span>
          <button type="button" className="chalklee-tidy-locate" onClick={() => goTo(snapshot.current)}><LocateFixed size={14} aria-hidden="true" />定位</button>
          <span className="chalklee-tidy-count" aria-live="polite">{snapshot.current + 1}/{snapshot.items.length}</span>
          <button type="button" aria-label="定位到上一处" title="定位到上一处" onClick={() => goTo(snapshot.current - 1)}><ChevronUp size={14} aria-hidden="true" /></button>
          <button type="button" aria-label="定位到下一处" title="定位到下一处" onClick={() => goTo(snapshot.current + 1)}><ChevronDown size={14} aria-hidden="true" /></button>
        </div>
        {words ? <p className="chalklee-tidy-said" title={item.group === "heading" ? item.reason : undefined}>{words}</p> : null}
        <div className="chalklee-tidy-actions">
          {item.group === "heading" ? <>
            <button type="button" className="is-primary" onClick={() => settle(item)}>设为标题 {item.level}</button>
            <AppSelect className="chalklee-tidy-select" label="设为其他级别的标题" placeholder="其他级别" value="" menuWidth="fit"
              options={LEVELS.filter(level => level !== item.level).map(level => ({ value: String(level), label: chalkLeeHeadingLevelName(level) }))}
              onChange={value => settle({ ...item, level: Number(value) })} />
          </> : item.group === "kind" ? <>
            <AppSelect className="chalklee-tidy-select" label={`“${item.writing}”是哪种题`} placeholder="选择" value={item.category ?? ""} menuWidth="fit"
              options={classOptions(item.category)}
              onChange={value => setCategories(now => new Map(now).set(item.writing, value))} />
            <button type="button" className="is-primary" disabled={!item.category} onClick={() => settle(item)}>
              {item.category ? `设为${item.category}` : "设为…"}
            </button>
          </> : item.group === "answer" && item.manual ? (
            <button type="button" className="is-primary" onClick={event => openChalkLeePut(editor.view, event.currentTarget, item.id)}>选择题目</button>
          ) : <button type="button" className="is-primary" onClick={() => settle(item)}>{item.group === "question" ? "设为题目" : item.group === "answer" ? `放进${item.name}` : item.group === "equals" ? "按等号对齐" : item.group === "blank" ? "删掉" : "清掉"}</button>}
          <button type="button" onClick={() => keep(item)}>不改</button>
          {item.group === "heading" ? <button type="button" className="chalklee-tidy-ai" disabled={asking} onClick={() => void askAi()}>
            {asking ? "正在核对…" : "ChalkLee AI 核对"}
          </button> : null}
        </div>
      </div> : null}
      {[...unsettled].map(([writing, count]) => item?.group === "kind" && item.writing === writing ? null : <div key={writing} className="chalklee-tidy-unsettled">
        <span title={`${count} 道题前写着“${writing}”`}>“{writing}”{count} 道</span>
        <AppSelect className="chalklee-tidy-select" label={`“${writing}”是哪种题`} placeholder="选择种类" value="" menuWidth="fit"
          options={classOptions()} onChange={value => setCategories(now => new Map(now).set(writing, value))} />
      </div>)}
      {ready.length && looked.length > 1 ? <button type="button" className="chalklee-tidy-all" onClick={tidyAll}>
        {looked.some(item => item.group === "answer" && item.manual) ? `整理可直接处理的 ${ready.length} 处`
          : looked.every(item => item.group === "equals") ? `全部按等号对齐（${ready.length} 处）`
          : `${group ? `整理${chalkLeeTidyGroupName(group)}` : "全部整理"}（${ready.length} 处）`}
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
  if (item.group === "question") return "像题目的段落";
  if (item.group === "answer") return item.manual ? item.name : `${item.name}的答案`;
  if (item.group === "equals") return "计算步骤";
  if (item.group === "space") return chalkLeeCleanupKindName(item.kind);
  if (item.group === "blank") return "多余空行";
  if (item.group === "heading") return "像标题的段落";
  return "分类";
}

function itemWords(item: ChalkLeeTidyItem, sameWriting: number) {
  if (item.group === "space") return `${showSpaces(item.before)} → ${showSpaces(item.after)}`;
  if (item.group === "blank") return "";
  if (item.group === "question") return [item.label, item.words].filter(Boolean).join("　");
  if (item.group === "equals") return <ChalkLeeContentPreview parts={item.parts} empty="" />;
  if (item.group === "heading" || item.group === "answer") return item.words;
  return sameWriting > 1 ? `题前写着“${item.writing}”，共 ${sameWriting} 道` : `题前写着“${item.writing}”`;
}
