import type { Editor } from "@tiptap/core";
import { isChalkLeeNumberedCategory } from "@chalklee/format";
import { TextSearch } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppSelect } from "../ui/AppSelect";
import { ToggleRow } from "./ChalkLeeWordRows";
import { chalkLeeRememberKind } from "./kindMemory";
import { chalkLeeCategoryNameIn, chalkLeeDocumentCategories, chalkLeeQuestionKindName } from "./questionCategories";
import { chalkLeeApplyStyle } from "./styleSteps";
import { chalkLeeTidyWritingCategory, chalkLeeWritingKinds, chalkLeeWritingWordLines, chalkLeeWritingWords } from "./tidyFindings";
import { chalkLeeRememberWritings } from "./tidyMarkers";
import { chalkLeeSetWritingKind } from "./wordsToQuestions";

/** A writing followed by its number: 巧练1. */
const WRITTEN_NUMBER = /^[^\d]{0,12}\d/;

/**
 * On 整理's page, under 题目: the questions opening with what the teacher types here (真题再现) set to a kind, for a
 * writing 待整理 does not find by itself. Lines opening with it that are still words are made questions.
 */
export function ChalkLeeKindByWriting({ editor, onNotice }: { editor: Editor; onNotice?(text: string): void }) {
  const [open, setOpen] = useState(false);
  const [writing, setWriting] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [removing, setRemoving] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { if (open) input.current?.focus(); }, [open]);
  const doc = editor.state.doc;
  const typed = writing.trim();
  const words = chalkLeeWritingWords(typed);
  // The kind the words name, until another is chosen: 典例 is 例题.
  const guessed = useMemo(() => typed ? chalkLeeTidyWritingCategory(typed, doc) : null, [doc, typed]);
  const category = picked ?? guessed;
  const found = useMemo(() => open && typed ? chalkLeeWritingKinds(doc, typed, category) : [], [doc, open, typed, category]);
  const lines = useMemo(() => open && typed ? chalkLeeWritingWordLines(doc, typed).places : [], [doc, open, typed]);
  const count = found.length + lines.length;
  const reset = () => { setOpen(false); setWriting(""); setPicked(null); setRemoving(null); };
  if (!open) return <button type="button" className="chalklee-property-row chalklee-property-link chalklee-option-add" onClick={() => setOpen(true)}>
    <TextSearch size={15} strokeWidth={2} aria-hidden="true" /><span>按题前的字设种类</span>
  </button>;
  const listed = chalkLeeDocumentCategories(doc).filter(isChalkLeeNumberedCategory).map(item => chalkLeeCategoryNameIn(doc, item));
  const own = chalkLeeQuestionKindName(words);
  const options = [
    ...[...new Set([...listed, ...(category && category !== own ? [category] : [])])].map(name => ({ value: name, label: name, ...(listed.includes(name) ? {} : { meta: "新种类" }) })),
    ...(own && !listed.includes(own) ? [{ value: own, label: own, meta: "新种类" }] : [])
  ];
  // A number goes with the one the kind prints in its place. Words alone go when they say the kind, which the number
  // then prints, and stay when they are part of the question: 解方程 set to 练习.
  const wordy = found.some(item => !item.autoNumber) || !found.length && lines.some(item => !WRITTEN_NUMBER.test(item.words));
  const says = Boolean(category && words && (category.includes(words) || words.includes(category.replace(/题$/, ""))));
  const remove = removing ?? says;
  const apply = () => {
    if (!category || !count) return;
    const made = chalkLeeSetWritingKind(editor.state, typed, category, remove);
    if (!made) return;
    const { items } = made;
    chalkLeeApplyStyle(editor, made.transaction);
    if (!listed.includes(category)) chalkLeeRememberKind("question", category);
    chalkLeeRememberWritings(items);
    onNotice?.(`已把 ${items.length} 道题设为${category}，可撤销`);
    reset();
  };
  const first = found[0]?.words ?? lines[0]?.words;
  return <form className="chalklee-template-box-creator chalklee-kind-by-writing" onSubmit={event => { event.preventDefault(); apply(); }}
    onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); reset(); } }}>
    <input ref={input} value={writing} maxLength={20} aria-label="题前的字" placeholder="题前的字，如“真题再现”"
      onChange={event => { setWriting(event.target.value); setPicked(null); setRemoving(null); }} />
    {typed ? <p className="chalklee-kind-by-writing-found" role="status">
      {count ? <>找到 {count} 道{first.length > 3 ? <span title={first}>{first}</span> : null}</> : `没有以“${typed}”开头的题`}
    </p> : null}
    {count ? <>
      <div className="chalklee-property-row">
        <span>设为</span>
        <AppSelect className="chalklee-property-select" label="设为哪种题" placeholder="选择种类" menuWidth="fit" menuAlign="end"
          value={category ?? ""} options={options} onChange={setPicked} />
      </div>
      {wordy && category ? <ToggleRow label="去掉题前的字" checked={remove} onChange={setRemoving} /> : null}
    </> : null}
    <div className="chalklee-template-box-creator-actions">
      <button type="button" className="is-quiet" onClick={reset}>取消</button>
      <button type="submit" className="primary" disabled={!category || !count}>设置</button>
    </div>
  </form>;
}
