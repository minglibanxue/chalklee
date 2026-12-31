import { ArchiveRestore, ArchiveX, Library, PenLine, Tag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KNOWLEDGE_TITLE_MAX, type KnowledgeDetailsPatch } from "../../../shared/questionBank/knowledgeMarks";
import { ChalkLeeQuestionContextRows } from "./ChalkLeeQuestionContext";
import { ChalkLeeQuestionTags } from "./ChalkLeeQuestionTags";
import type { ChalkLeeKnowledgePiece } from "./knowledgePieces";
import type { ChalkLeeTagChange } from "./tags";

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * “名称”, kept when the teacher leaves the field or presses Enter, each time one undoable step; emptied, the piece is
 * named by its own words again, which show in the placeholder's grey. Escape puts back what was kept.
 */
function KnowledgeTitleField({ value, auto, onChange }: { value: string | null; auto: string; onChange(title: string | null): void }) {
  const [draft, setDraft] = useState(value ?? "");
  const typingRef = useRef(false);
  const draftRef = useRef(draft);
  const keptRef = useRef(value);
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const edit = (next: string) => { draftRef.current = next; setDraft(next); };
  const keep = () => {
    const next = oneLine(draftRef.current) || null;
    if (next !== keptRef.current) {
      keptRef.current = next;
      changeRef.current(next);
    }
    edit(next ?? "");
  };
  useEffect(() => {
    keptRef.current = value;
    if (!typingRef.current) edit(value ?? "");
  }, [value]);
  useEffect(() => () => {
    if (!typingRef.current) return;
    try { keep(); } catch { /* the document is already closed */ }
  }, []);
  return <div className="chalklee-property-row">
    <PenLine size={16} strokeWidth={1.75} aria-hidden="true" /><span>名称</span>
    <span className="chalklee-paper-number-input chalklee-property-input chalklee-citation-input">
      <input aria-label="知识名称" title={draft ? undefined : auto} value={draft} placeholder={auto} maxLength={KNOWLEDGE_TITLE_MAX} spellCheck={false}
        onFocus={() => { typingRef.current = true; }}
        onBlur={() => { typingRef.current = false; keep(); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") { event.preventDefault(); keep(); }
          else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); edit(keptRef.current ?? ""); event.currentTarget.blur(); }
        }}
        onChange={event => edit(event.target.value)} />
    </span>
  </div>;
}

/**
 * The knowledge page of the properties: the piece's name, grade and knowledge points, which the question bank lists,
 * filters and searches it by and pairs questions with, and taking it out of the bank or putting it back. Its text is
 * edited on the paper.
 */
export function ChalkLeeKnowledgeProperties({ piece, paperGrades, onChange, onRemove, onRestore, onShowInBank }: {
  piece: ChalkLeeKnowledgePiece;
  /** The paper's grades, which the piece takes unless one is set on it. */
  paperGrades: number[];
  onChange(patch: KnowledgeDetailsPatch): void;
  /** Out of the question bank; the words stay on the paper. */
  onRemove(): void;
  onRestore(): void;
  onShowInBank?(): void;
}) {
  const changeTags = (change: ChalkLeeTagChange) => {
    const tags = "add" in change ? [...piece.tags, change.add.trim()] : piece.tags.filter(tag => tag !== change.remove);
    onChange({ tags });
  };
  return <div className="chalklee-question-settings chalklee-question-settings-panel chalklee-selection-properties chalklee-knowledge-properties">
    <section className="chalklee-property-group" aria-label="知识">
      <div className="chalklee-property-card">
        <KnowledgeTitleField value={piece.ownTitle} auto={piece.autoTitle} onChange={title => onChange({ title })} />
        <ChalkLeeQuestionContextRows knowledge own={{ years: [], grades: piece.grades }} auto={{ years: [], grades: paperGrades }} onChange={(_kind, grade) => onChange({ grade: grade || null })} />
        <ChalkLeeQuestionTags tags={piece.tags} onChange={changeTags} icon={<Tag size={16} strokeWidth={1.75} aria-hidden="true" />} />
        {!piece.ownTags && piece.tags.length ? <p className="chalklee-knowledge-tags-note">取自后面例题的标签</p> : null}
      </div>
    </section>
    <section className="chalklee-property-group" aria-label="知识操作">
      <div className="chalklee-property-card">
        {onShowInBank && !piece.unlisted ? <button type="button" className="chalklee-property-row chalklee-property-link" onClick={onShowInBank}>
          <Library size={16} strokeWidth={1.75} aria-hidden="true" /><span>在题库中查看</span>
        </button> : null}
        {piece.unlisted === "removed" ? <button type="button" className="chalklee-property-row chalklee-property-link" title="放回题库，搜索时又能找到" onClick={onRestore}>
          <ArchiveRestore size={16} strokeWidth={1.75} aria-hidden="true" /><span>放回题库</span>
        </button> : <button type="button" className="chalklee-property-row chalklee-property-link" title="移出题库，文档里的内容不变" onClick={onRemove}>
          <ArchiveX size={16} strokeWidth={1.75} aria-hidden="true" /><span>移出题库</span>
        </button>}
      </div>
    </section>
  </div>;
}
