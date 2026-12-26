import { ArrowUpRight, ChevronDown, ChevronUp, FileText } from "lucide-react";
import { useEffect, useState } from "react";
import { chalkLeeQuestionNumberName } from "@chalklee/format";
import type { QuestionBankCopy, QuestionBankLocation, QuestionBankUse, QuestionWhereabouts } from "../../../shared/questionBank/search";

const INITIAL_VISIBLE = 3;

export type QuestionPlaceList = keyof QuestionWhereabouts;
export type ExpandedQuestionPlaces = Record<QuestionPlaceList, boolean>;
export const FOLDED_QUESTION_PLACES: ExpandedQuestionPlaces = { sources: false, uses: false };

// A section heading as plain words, its formulas without their delimiters, as “每小题 3 分”.
const plainSection = (section: string) => section.replace(/\$([^$]*)\$/g, "$1").trim();

/**
 * Where the question is, each document a row like the document's original: under 来源 those it belongs to, under 用在
 * those it was put into. Opening one selects the question there. `current` is the document whose properties show it.
 */
export function QuestionWhereaboutsGroups({ places, current, expanded, onToggle, onOpen }: {
  places: QuestionWhereabouts;
  current?: string;
  expanded: ExpandedQuestionPlaces;
  onToggle(list: QuestionPlaceList): void;
  onOpen(location: QuestionBankLocation): void;
}) {
  // A list of nothing but the document being looked at has nowhere to go.
  const elsewhere = <Place extends QuestionBankCopy>(list: Place[]) => list.some(place => place.path !== current) ? list : [];
  const sources = elsewhere(places.sources), uses = elsewhere(places.uses);
  return <>
    {sources.length ? <PlaceGroup title="来源" count={sources.length > 1 ? sources.length : 0} rows={sources} current={current}
      expanded={expanded.sources} onToggle={() => onToggle("sources")} onOpen={onOpen} /> : null}
    {uses.length ? <PlaceGroup title="用在" count={uses.length} rows={uses} current={current}
      expanded={expanded.uses} onToggle={() => onToggle("uses")} onOpen={onOpen} /> : null}
  </>;
}

function PlaceGroup({ title, count, rows, current, expanded, onToggle, onOpen }: {
  title: string;
  /** Said beside the title; 0 leaves it out. */
  count: number;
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
        {count ? <small>{count} 份文档</small> : null}
      </header>
      <div className="chalklee-property-card">
        {(expanded ? ordered : ordered.slice(0, INITIAL_VISIBLE)).map(row => {
          const here = row.path === current;
          const where = [here ? "当前文档" : row.number ? chalkLeeQuestionNumberName(row.number) : "", row.part ? "部分小题" : row.changed ? "改过" : ""].filter(Boolean).join("，");
          return <button key={`${row.path}\u0000${row.questionId}`} type="button" className="chalklee-property-row chalklee-property-link question-library-source-row" disabled={here}
            title={[here ? "" : "打开文档并选中这道题", row.relativePath, plainSection(row.section), row.changed ? "这份文档里的题和这道题不完全一样" : ""].filter(Boolean).join("\n")} onClick={() => onOpen(row)}>
            <FileText size={16} strokeWidth={1.75} aria-hidden="true" /><span>{row.documentTitle}</span>
            {where ? <small>{where}</small> : null}<ArrowUpRight size={14} aria-hidden="true" />
          </button>;
        })}
        {folded ? (
          <button type="button" className="chalklee-property-row chalklee-property-link question-library-source-more" aria-expanded={expanded} onClick={onToggle}>
            <span>{expanded ? "收起" : `展开其余 ${folded} 份`}</span>
            {expanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>
        ) : null}
      </div>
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
  return places ? <QuestionWhereaboutsGroups places={places} current={filePath} expanded={expanded}
    onToggle={list => setExpanded(current => ({ ...current, [list]: !current[list] }))} onOpen={onOpen} /> : null;
}
