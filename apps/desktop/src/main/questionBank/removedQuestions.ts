/**
 * Questions the teacher took out of the library. Only the library's own record changes: the documents keep
 * every question as it is. A record names one saved copy by its document and question ID, with the content it
 * had, so the copy is still known after its document is moved or renamed (question IDs travel with the file).
 * A question is out of the library while any of its copies is, so a new copy of it stays out too.
 */
export interface RemovedQuestionRecord {
  relativePath: string;
  questionId: string;
  /** The copy's content when last seen; absent when it was taken out before it was saved. */
  contentHash?: string;
  removedAt: number;
}

export interface RemovedQuestionCopy { relativePath: string; questionId: string; contentHash?: string }

export const REMOVED_QUESTIONS_VERSION = 1;
/** Far more than a teacher takes out by hand; the oldest go first past it. */
const MAX_RECORDS = 50_000;

const exactKey = (relativePath: string, questionId: string) => `${relativePath}\u0000${questionId}`;
const movedKey = (questionId: string, contentHash: string) => `${questionId}\u0000${contentHash}`;

export function sanitizeRemovedQuestions(input: unknown): RemovedQuestionRecord[] {
  const items = Array.isArray(input) ? input : [];
  const seen = new Set<string>();
  const records: RemovedQuestionRecord[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const { relativePath, questionId, contentHash, removedAt } = item as Record<string, unknown>;
    if (typeof relativePath !== "string" || !relativePath || relativePath.length > 1000) continue;
    if (typeof questionId !== "string" || !questionId || questionId.length > 200) continue;
    const key = exactKey(relativePath, questionId);
    if (seen.has(key)) continue;
    seen.add(key);
    records.push({
      relativePath, questionId,
      ...(typeof contentHash === "string" && contentHash && contentHash.length <= 100 ? { contentHash } : {}),
      removedAt: typeof removedAt === "number" && Number.isFinite(removedAt) ? removedAt : 0
    });
  }
  return records.slice(-MAX_RECORDS);
}

/** Whether a saved copy is out of the library: its own record, or a record of the same question in a moved document. */
export function removedQuestionMatcher(records: readonly RemovedQuestionRecord[]) {
  if (!records.length) return (_copy: RemovedQuestionCopy) => false;
  const ids = new Set(records.map(record => record.questionId));
  const exact = new Set<string>(), moved = new Set<string>();
  for (const record of records) {
    exact.add(exactKey(record.relativePath, record.questionId));
    if (record.contentHash) moved.add(movedKey(record.questionId, record.contentHash));
  }
  return (copy: RemovedQuestionCopy) => ids.has(copy.questionId) && (exact.has(exactKey(copy.relativePath, copy.questionId))
    || Boolean(copy.contentHash && moved.has(movedKey(copy.questionId, copy.contentHash))));
}

/** Takes these copies out; copies already out keep their record. */
export function addRemovedQuestions(records: readonly RemovedQuestionRecord[], copies: readonly RemovedQuestionCopy[], now = Date.now()): RemovedQuestionRecord[] {
  const known = new Set(records.map(record => exactKey(record.relativePath, record.questionId)));
  const added: RemovedQuestionRecord[] = [];
  for (const copy of copies) {
    const key = exactKey(copy.relativePath, copy.questionId);
    if (known.has(key)) continue;
    known.add(key);
    added.push({ relativePath: copy.relativePath, questionId: copy.questionId, ...(copy.contentHash ? { contentHash: copy.contentHash } : {}), removedAt: now });
  }
  return added.length ? [...records, ...added].slice(-MAX_RECORDS) : records as RemovedQuestionRecord[];
}

/** Puts these copies back: every record that names one of them goes, whether by its document or by its content. */
export function restoreRemovedQuestions(records: readonly RemovedQuestionRecord[], copies: readonly RemovedQuestionCopy[]): RemovedQuestionRecord[] {
  const exact = new Set(copies.map(copy => exactKey(copy.relativePath, copy.questionId)));
  const moved = new Set(copies.flatMap(copy => copy.contentHash ? [movedKey(copy.questionId, copy.contentHash)] : []));
  const kept = records.filter(record => !exact.has(exactKey(record.relativePath, record.questionId))
    && !(record.contentHash && moved.has(movedKey(record.questionId, record.contentHash))));
  return kept.length === records.length ? records as RemovedQuestionRecord[] : kept;
}

/**
 * Keeps each record on the copy it names as the documents change: a moved document's copy takes its new path,
 * and an edited copy its new content, so the record still finds it after the next move. Null when nothing changed.
 */
export function followRemovedQuestions(records: readonly RemovedQuestionRecord[], copies: Iterable<Required<RemovedQuestionCopy>>): RemovedQuestionRecord[] | null {
  if (!records.length) return null;
  const ids = new Set(records.map(record => record.questionId));
  const taken = new Set(records.map(record => exactKey(record.relativePath, record.questionId)));
  const wantedContent = new Set(records.flatMap(record => record.contentHash ? [movedKey(record.questionId, record.contentHash)] : []));
  const byPlace = new Map<string, Required<RemovedQuestionCopy>>(), byContent = new Map<string, Required<RemovedQuestionCopy>>();
  for (const copy of copies) {
    if (!ids.has(copy.questionId)) continue;
    const place = exactKey(copy.relativePath, copy.questionId);
    if (taken.has(place)) byPlace.set(place, copy);
    const content = movedKey(copy.questionId, copy.contentHash);
    if (wantedContent.has(content)) byContent.set(content, copy);
  }
  let changed = false;
  const next = records.map(record => {
    const here = byPlace.get(exactKey(record.relativePath, record.questionId));
    if (here) {
      if (here.contentHash === record.contentHash) return record;
      changed = true;
      return { ...record, contentHash: here.contentHash };
    }
    const moved = record.contentHash ? byContent.get(movedKey(record.questionId, record.contentHash)) : undefined;
    // A copy of the document keeps the original's record where it is; only a copy no record names takes it over.
    if (!moved || taken.has(exactKey(moved.relativePath, moved.questionId))) return record;
    taken.add(exactKey(moved.relativePath, moved.questionId));
    changed = true;
    return { ...record, relativePath: moved.relativePath };
  });
  return changed ? next : null;
}
