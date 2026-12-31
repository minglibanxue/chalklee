import { Archive, ArrowUpRight, ChevronDown, ChevronUp, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { chalkLeeQuestionNumberName } from "@chalklee/format";
import { isQuestionCollectionPath } from "../../../shared/questionBank/search";
import { useQuestionArchive } from "./QuestionArchive";
import { useQuestionRemoval } from "./questionRemoval";
import type { QuestionBankCopy, QuestionBankLocation, QuestionBankUse, QuestionWhereabouts } from "../../../shared/questionBank/search";

const INITIAL_VISIBLE = 3;

export type QuestionPlaceList = keyof QuestionWhereabouts;
export type ExpandedQuestionPlaces = Record<QuestionPlaceList, boolean>;
export const FOLDED_QUESTION_PLACES: ExpandedQuestionPlaces = { sources: false, uses: false };

// A section heading as plain words, its formulas without their delimiters, as “每小题 3 分”.
const plainSection = (section: string) => section.replace(/\$([^$]*)\$/g, "$1").trim();

/**
 * Where the question is, each document a row like the document's original: under 用在 those it was put into, or that
 * there are none yet, and under 来源 those it belongs to. Opening one selects the question there. `current` is the
 * document whose properties show it.
 */
export function QuestionWhereaboutsGroups({ places, current, target, expanded, onToggle, onOpen }: {
  places: QuestionWhereabouts;
  target?: { path: string; questionId: string; archiveKey?: string };
  current?: string;
  expanded: ExpandedQuestionPlaces;
  onToggle(list: QuestionPlaceList): void;
  onOpen(location: QuestionBankLocation): void;
}) {
  const { sources, uses } = places;
  const archive = useQuestionArchive(), removal = useQuestionRemoval();
  const row = target && [...sources, ...uses].find(q => q.path === target.path && q.questionId === target.questionId);
  const saved = sources.filter(q => isQuestionCollectionPath(q.relativePath));
  const own = target?.archiveKey ?? row?.archiveKey;
  const stored = saved.find(q => q === row || (own && q.archiveKey === own));
  const origin = stored?.archivedFrom;
  const canArchive = archive && target && !stored && !removal?.has(target.path, target.questionId);
  return <>
    <PlaceGroup title="用在" note={uses.length ? `${uses.length} 份文档` : "还没用过"} rows={uses} current={current}
      expanded={expanded.uses} onToggle={() => onToggle("uses")} onOpen={onOpen} />
    {/* In its own document, a question that is nowhere else has no source to go to. */}
    {sources.some(source => source.path !== current) || saved.length ? <PlaceGroup title="来源" note={sources.length > 1 ? `${sources.length} 份文档` : ""} rows={sources} current={current}
      expanded={expanded.sources} onToggle={() => onToggle("sources")} onOpen={onOpen} /> : null}
    {origin && <div className="question-archive-origin" title={origin.relativePath}>
      归档自《{origin.relativePath.split("/").pop()?.replace(/\.chalklee$/i, "")}》{origin.number ? chalkLeeQuestionNumberName(origin.number) : ""}
    </div>}
    {canArchive && <div className="question-archive-action">
      <span>{saved.length ? "其他版本已归档" : sources.length + uses.length <= 1 ? "仅保存在这份文档中" : "尚未归档"}</span>
      <button type="button" onClick={() => archive([target])}><Archive size={14}/>{saved.length ? "归档这一版" : "归档"}</button>
    </div>}
  </>;
}

function PlaceGroup({ title, note, rows, current, expanded, onToggle, onOpen }: {
  title: string;
  /** Said beside the title. */
  note: string;
  rows: ReadonlyArray<QuestionBankCopy & Pick<QuestionBankUse, "changed" | "part">>;
  current?: string;
  expanded: boolean;
  onToggle(): void;
  onOpen(location: QuestionBankLocation): void;
}) {
  // The document being looked at comes first, so it is never among the folded ones.
  const ordered = current ? [...rows].sort((left, right) => Number(right.path === current) - Number(left.path === current)) : rows;
  const folded = Math.max(0, ordered.length - INITIAL_VISIBLE);
  return (
    <section className="chalklee-property-group question-library-source" aria-label={title}>
      <header>
        <span>{title}</span>
        {note ? <small>{note}</small> : null}
      </header>
      {rows.length ? <div className="chalklee-property-card">
        {(expanded ? ordered : ordered.slice(0, INITIAL_VISIBLE)).map(row => {
          const here = row.path === current;
          const kept = isQuestionCollectionPath(row.relativePath);
          const Icon = kept ? Archive : FileText;
          const where = [here ? "当前文档" : row.number ? chalkLeeQuestionNumberName(row.number) : "", row.part ? "部分小题" : row.changed ? "改过" : ""].filter(Boolean).join("，");
          return <button key={`${row.path}\u0000${row.questionId}`} type="button" className="chalklee-property-row chalklee-property-link question-library-source-row" disabled={here}
            title={[here ? "" : "打开文档并选中这道题", row.relativePath, plainSection(row.section), row.changed ? "这份文档里的题和这道题不完全一样" : ""].filter(Boolean).join("\n")} onClick={() => onOpen(row)}>
            <Icon size={16} color={kept ? "var(--cm-theme-accent-ink)" : undefined} strokeWidth={1.75} aria-hidden="true" /><span>{kept ? "归档 " : ""}{row.documentTitle}</span>
            {where ? <small>{where}</small> : null}<ArrowUpRight size={14} aria-hidden="true" />
          </button>;
        })}
        {folded ? (
          <button type="button" className="chalklee-property-row chalklee-property-link question-library-source-more" aria-expanded={expanded} onClick={onToggle}>
            <span>{expanded ? "收起" : `展开其余 ${folded} 份`}</span>
            {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
        ) : null}
      </div> : null}
    </section>
  );
}

const REFRESH_DELAY_MS = 300;

/** The same in the question's own document, as the library knows its saved copy; nothing for a question it has not read yet. */
export function DocumentQuestionWhereabouts({ filePath, questionId, onOpen }: { filePath: string; questionId: string; onOpen(location: QuestionBankLocation): void }) {
  const [places, setPlaces] = useState<QuestionWhereabouts | null>(null);
  const [expanded, setExpanded] = useState(FOLDED_QUESTION_PLACES);
  useEffect(() => {
    const api = window.chalkLee;
    if (!api?.readQuestionWhereabouts) return;
    let timer = 0, cancelled = false, asked = 0;
    const read = () => {
      const request = ++asked;
      api.readQuestionWhereabouts!(filePath, questionId).then(result => { if (!cancelled && request === asked) setPlaces(result); }).catch(() => undefined);
    };
    read();
    const stop = api.onQuestionBankChange?.(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(read, REFRESH_DELAY_MS);
    });
    return () => { cancelled = true; window.clearTimeout(timer); stop?.(); };
  }, [filePath, questionId]);
  return places ? <QuestionWhereaboutsGroups places={places} target={{ path: filePath, questionId }} current={filePath} expanded={expanded}
    onToggle={list => setExpanded(current => ({ ...current, [list]: !current[list] }))} onOpen={onOpen} /> : null;
}
