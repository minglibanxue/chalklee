import { createHash } from "node:crypto";
import { isMarkedAsUntransferable } from "node:worker_threads";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import {
  createDocumentQuestionIndexer, questionBankKey, questionDuplicateBucket, questionSearchWeights, type IndexedQuestion, type QuestionBankEntry
} from "../../shared/questionBank/search";

type SearchField = keyof IndexedQuestion["search"];
const fields = Object.keys(questionSearchWeights) as SearchField[];
const PAGE_SIZE = 64;
const RECENT_CARD_BYTES = 4 * 1024 * 1024;

type PaperLocation = Pick<QuestionBankEntry, "path" | "relativePath" | "documentNote">;
type StoredEntry = Omit<QuestionBankEntry, keyof PaperLocation>;
type PageData = { entries: StoredEntry[]; cores: IndexedQuestion["core"][] };

// These pages live for the lifetime of the workspace. A pooled copy can
// retain the temporary compression buffers allocated alongside it.
function compressPage(page: PageData) {
  const compressed = deflateRawSync(JSON.stringify(page), { level: 1 });
  const data = Buffer.alloc(compressed.length);
  compressed.copy(data);
  return data;
}

type StoredColumn = string | [string, number[]];
type RowFields = Pick<IndexedQuestion, "questionId" | "order" | "contentHash" | "copiedFrom">;
type StoredRow = [id: string, order: number, contentHash: string, copiedFrom: QuestionBankEntry["copiedFrom"], bucket: number, attributes: number];
type StoredSearchPage = { columns: Record<SearchField, StoredColumn>; rows: StoredRow[] };
type StoredSearch = { relativePath: string; documentNote?: string; attributes: Omit<QuestionAttributes, keyof PaperLocation>[]; pages: StoredSearchPage[] };
export type CachedSearchData = { data: string; checksum: string };

// Only temporary buffers owned by this synchronous restore are eligible.
// A Node slab can contain other in-flight reads and must never be detached.
function releaseScratch(buffer: Buffer) {
  const bytes = buffer.buffer as ArrayBuffer & { transfer?(length: number): ArrayBuffer };
  if (bytes.byteLength >= 16 * 1024 && !isMarkedAsUntransferable(bytes)) bytes.transfer?.(0);
}

function readSearchColumns(encoded: CachedSearchData, pages: Buffer[]) {
  const data = Buffer.from(encoded.data, "base64");
  const checksum = createHash("sha256").update(data);
  for (const page of pages) checksum.update(page);
  if (checksum.digest("hex") !== encoded.checksum) throw new Error("Invalid cached question data");
  // A larger first chunk avoids copying a set of small output buffers into
  // a second contiguous one for most papers. Highly compressed papers can
  // still grow beyond this estimate.
  const chunkSize = Math.max(16 * 1024, Math.min(256 * 1024, data.length * 4));
  const json = inflateRawSync(data, { chunkSize });
  releaseScratch(data);
  const text = json.toString("utf8");
  releaseScratch(json);
  return JSON.parse(text) as StoredSearch;
}

function columnsOf<T>(field: (name: SearchField) => T): Record<SearchField, T> {
  return { stem: field("stem"), options: field("options"), subQuestions: field("subQuestions"), meta: field("meta"), solution: field("solution") };
}

/** A joined column can find a token once across many questions. Offsets ensure
 * a hit never starts in one question and ends in the next. */
class SearchColumn {
  private constructor(private readonly text: string, private readonly offsets?: Uint32Array) {}

  static fromValues(values: string[]) {
    if (values.every(value => value === values[0])) return new SearchColumn(values[0]);
    const offsets = new Uint32Array(values.length + 1);
    for (let i = 0; i < values.length; i++) offsets[i + 1] = offsets[i] + values[i].length;
    return new SearchColumn(values.join(""), offsets);
  }

  save(): StoredColumn { return this.offsets ? [this.text, Array.from(this.offsets)] : this.text; }
  static restore(saved: StoredColumn) {
    return typeof saved === "string" ? new SearchColumn(saved) : new SearchColumn(saved[0], Uint32Array.from(saved[1]));
  }

  value(row: number) {
    return this.offsets ? this.text.slice(this.offsets[row], this.offsets[row + 1]) : this.text;
  }

  countMatches(token: string, weight: number, scores: Uint8Array) {
    const offsets = this.offsets;
    if (!offsets) {
      if (!this.text.includes(token)) return false;
      for (let i = 0; i < scores.length; i++) scores[i] += weight;
      return true;
    }
    let row = 0, from = 0, found = false;
    while (from < this.text.length) {
      const hit = this.text.indexOf(token, from);
      if (hit < 0) break;
      while (offsets[row + 1] <= hit) row++;
      const end = offsets[row + 1];
      if (hit + token.length <= end) {
        scores[row] += weight;
        found = true;
      }
      from = end;
    }
    return found;
  }
}

type WordMatch = { token: string; scores: Uint8Array; found: boolean };
class QuestionPage {
  // Pairs of 53-bit duplicate buckets and content hashes. Both fit
  // exactly in doubles, with one backing store for the whole page.
  readonly fingerprints: Float64Array;
  private readonly scores: Uint32Array;
  private readonly words: WordMatch[] = [];
  private lastTokens?: string[];

  private constructor(size: number, private readonly columns: Record<SearchField, SearchColumn>,
    readonly data: Buffer, private readonly storage: DocumentQuestionStorage) {
    this.fingerprints = new Float64Array(2 * size);
    this.scores = new Uint32Array(size);
  }

  static index(entries: QuestionBankEntry[], indexed: IndexedQuestion[], storage: DocumentQuestionStorage, encoded?: Buffer) {
    const columns = columnsOf(field => SearchColumn.fromValues(indexed.map(q => q.search[field])));
    const data = encoded ?? compressPage({
      entries: entries.map(({ path: _path, relativePath: _relative, documentNote: _note, ...entry }) => entry),
      cores: indexed.map(q => q.core)
    });
    return new QuestionPage(entries.length, columns, data, storage);
  }

  storedColumns() { return columnsOf(field => this.columns[field].save()); }
  static restore(saved: StoredSearchPage, data: Buffer, storage: DocumentQuestionStorage) {
    return new QuestionPage(saved.rows.length, columnsOf(field => SearchColumn.restore(saved.columns[field])), data, storage);
  }

  entry(row: number) { return this.storage.read(this.data).entries[row]; }
  card(question: PackedQuestion, row: number) { return this.storage.card(question, this.data, row); }

  core(row: number) { return this.storage.read(this.data).cores[row]; }

  text(row: number): IndexedQuestion["search"] {
    return { stem: this.columns.stem.value(row), options: this.columns.options.value(row),
      subQuestions: this.columns.subQuestions.value(row), meta: this.columns.meta.value(row), solution: this.columns.solution.value(row) };
  }

  // Keep the three most recent words regardless of query order. Reuse the
  // oldest buffer on a miss instead of allocating a scratch array per page.
  private match(token: string) {
    const words = this.words;
    let index = 0;
    while (index < words.length && words[index].token !== token) index++;
    let match = words[index];
    if (!match) {
      if (index === 3) {
        match = words[--index];
        match.scores.fill(0);
        match.token = token;
        match.found = false;
      } else match = { token, scores: new Uint8Array(this.scores.length), found: false };
      for (const field of fields) {
        if (this.columns[field].countMatches(token, questionSearchWeights[field], match.scores)) match.found = true;
      }
    }
    for (; index > 0; index--) words[index] = words[index - 1];
    words[0] = match;
    return match;
  }

  score(row: number, tokens: string[]) {
    if (this.lastTokens === tokens) return this.scores[row];
    if (!tokens.length) return 0;
    const first = this.match(tokens[0]);
    this.scores.set(first.scores);
    if (first.found) {
      for (let t = 1; t < tokens.length; t++) {
        const { scores: next, found } = this.match(tokens[t]);
        if (!found) { this.scores.fill(0); break; }
        let any = false;
        for (let i = 0; i < next.length; i++) {
          if (this.scores[i] && next[i]) {
            this.scores[i] += next[i];
            any = true;
          } else this.scores[i] = 0;
        }
        if (!any) break;
      }
    }
    this.lastTokens = tokens;
    return this.scores[row];
  }
}

type QuestionAttributes = Pick<IndexedQuestion, "path" | "relativePath" | "documentTitle" | "documentNote" | "type" | "typeGiven"
  | "writing" | "group" | "difficulty" | "tags" | "topics" | "years" | "grades" | "autoContext" | "solutionState" | "figures">;

function sharedAttributes(q: IndexedQuestion, pool: Map<string, QuestionAttributes>) {
  const attributes: QuestionAttributes = {
    path: q.path, relativePath: q.relativePath, documentTitle: q.documentTitle, documentNote: q.documentNote,
    type: q.type, typeGiven: q.typeGiven, writing: q.writing, group: q.group, difficulty: q.difficulty,
    tags: q.tags, topics: q.topics, years: q.years, grades: q.grades, autoContext: q.autoContext,
    solutionState: q.solutionState, figures: q.figures
  };
  const key = JSON.stringify(attributes);
  const existing = pool.get(key);
  if (existing) return existing;
  if (pool.size < 512) pool.set(key, attributes);
  return attributes;
}

/** A row retains the fields needed to search or identify it. Display fields
 * are read from its page, and common school/paper attributes are shared. */
class PackedQuestion implements IndexedQuestion {
  // Most questions are unique. Only materialize the copy and comparison
  // fields on rows that actually need them. Emitting empty class fields
  // would reserve storage for every row of every paper.
  declare private identity?: string;
  declare private duplicate?: string;
  declare private comparedCore?: IndexedQuestion["core"];
  declare private readonly source?: NonNullable<QuestionBankEntry["copiedFrom"]>;
  readonly questionId: string;
  readonly order: number;
  declare private readonly legacyHash?: string;

  constructor(private readonly page: QuestionPage, private readonly row: number, private readonly attrs: QuestionAttributes, q: RowFields, bucket: number) {
    this.questionId = q.questionId;
    this.order = q.order;
    page.fingerprints[2 * row] = bucket;
    if (q.copiedFrom) this.source = q.copiedFrom;
    // The 53-bit change identifier is read only for a copy or a card.
    // Keep noncanonical hashes verbatim, including legacy leading zeros.
    const hash = Number.parseInt(q.contentHash, 16);
    if (Number.isSafeInteger(hash) && hash.toString(16) === q.contentHash) page.fingerprints[2 * row + 1] = hash;
    else this.legacyHash = q.contentHash;
  }

  get copiedFrom() { return this.source ?? null; }
  get duplicateBucket() { return this.page.fingerprints[2 * this.row]; }
  get contentHash() { return this.legacyHash ?? this.page.fingerprints[2 * this.row + 1].toString(16); }
  get core() { return this.comparedCore ??= this.page.core(this.row); }
  get key() { return this.identity ??= questionBankKey(this.path, this.questionId); }
  get duplicateGroup() { return this.duplicate ?? this.key; }
  set duplicateGroup(value: string) { this.duplicate = value === this.key ? undefined : value; }
  get path() { return this.attrs.path; }
  get relativePath() { return this.attrs.relativePath; }
  get documentTitle() { return this.attrs.documentTitle; }
  get documentNote() { return this.attrs.documentNote; }
  get type() { return this.attrs.type; }
  get typeGiven() { return this.attrs.typeGiven; }
  get writing() { return this.attrs.writing; }
  get group() { return this.attrs.group; }
  get difficulty() { return this.attrs.difficulty; }
  get tags() { return this.attrs.tags; }
  get topics() { return this.attrs.topics; }
  get years() { return this.attrs.years; }
  get grades() { return this.attrs.grades; }
  get autoContext() { return this.attrs.autoContext; }
  get solutionState() { return this.attrs.solutionState; }
  get facetIdentity() { return this.attrs; }
  get figures() { return this.attrs.figures; }
  readEntry(): QuestionBankEntry {
    return { ...this.page.card(this, this.row), path: this.path, relativePath: this.relativePath,
      ...(this.documentNote !== undefined ? { documentNote: this.documentNote } : {}) };
  }
  scoreTokens(tokens: string[]) { return this.page.score(this.row, tokens); }
  get search() { return this.page.text(this.row); }
  get stem() { return this.page.entry(this.row).stem; }
  get answer() { return this.page.entry(this.row).answer; }
  get analysis() { return this.page.entry(this.row).analysis; }
  get options() { return this.page.entry(this.row).options; }
  get subQuestions() { return this.page.entry(this.row).subQuestions; }
  get subQuestionCount() { return this.page.entry(this.row).subQuestionCount; }
  get note() { return this.page.entry(this.row).note; }
  get citation() { return this.page.entry(this.row).citation; }
  get number() { return this.page.entry(this.row).number; }
  get section() { return this.page.entry(this.row).section; }
  get imageCount() { return this.page.entry(this.row).imageCount; }
  get score() { return this.page.entry(this.row).score; }
  get renderHash() { return this.page.entry(this.row).renderHash; }
  get paper() { return this.page.entry(this.row).paper; }
}

export class DocumentQuestionStorage {
  private readonly decoded = new Map<Buffer, PageData>();
  private readonly cards = new Map<PackedQuestion, { entry: StoredEntry; bytes: number }>();
  private cardBytes = 0;
  private readonly pages = new WeakMap<IndexedQuestion[], QuestionPage[]>();

  clear() {
    this.decoded.clear();
    this.cards.clear();
    this.cardBytes = 0;
  }

  // Sparse hits can put every card on a different page. Retain just those
  // rows across refinements, keyed by the immutable record, not its file ID.
  card(question: PackedQuestion, data: Buffer, row: number) {
    const cached = this.cards.get(question);
    if (cached) {
      this.cards.delete(question);
      this.cards.set(question, cached);
      return cached.entry;
    }
    const entry = this.read(data).entries[row];
    // Charge the compressed backing page too, even if the paper is removed.
    const bytes = data.length + Buffer.byteLength(JSON.stringify(entry));
    if (bytes > RECENT_CARD_BYTES) return entry;
    while (this.cards.size >= 512 || this.cardBytes + bytes > RECENT_CARD_BYTES) {
      const [oldest, card] = this.cards.entries().next().value!;
      this.cards.delete(oldest);
      this.cardBytes -= card.bytes;
    }
    this.cards.set(question, { entry, bytes });
    this.cardBytes += bytes;
    return entry;
  }

  read(data: Buffer) {
    let page = this.decoded.get(data);
    if (page) this.decoded.delete(data);
    else {
      page = JSON.parse(inflateRawSync(data).toString("utf8")) as PageData;
      if (this.decoded.size >= 4) this.decoded.delete(this.decoded.keys().next().value!);
    }
    this.decoded.set(data, page);
    return page;
  }

  index(entries: QuestionBankEntry[]): IndexedQuestion[] {
    if (entries.length < PAGE_SIZE) return entries.map(createDocumentQuestionIndexer());
    return this.indexPages(Math.ceil(entries.length / PAGE_SIZE), n => ({
      entries: entries.slice(n * PAGE_SIZE, (n + 1) * PAGE_SIZE)
    }));
  }

  cachePages(questions: IndexedQuestion[]) {
    const pages = this.pages.get(questions);
    if (!pages) return;
    const attrs = new Map<QuestionAttributes, number>();
    const saved: StoredSearch = { relativePath: questions[0].relativePath, documentNote: questions[0].documentNote, attributes: [], pages: [] };
    for (let p = 0; p < pages.length; p++) {
      const rows: StoredRow[] = [];
      for (const question of questions.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE) as PackedQuestion[]) {
        const identity = question.facetIdentity;
        let attr = attrs.get(identity);
        if (attr === undefined) {
          attr = attrs.size;
          attrs.set(identity, attr);
          const { path: _path, relativePath: _relative, documentNote: _note, ...fields } = identity;
          saved.attributes.push(fields);
        }
        rows.push([question.questionId, question.order, question.contentHash, question.copiedFrom, question.duplicateBucket, attr]);
      }
      saved.pages.push({ columns: pages[p].storedColumns(), rows });
    }
    const search = deflateRawSync(JSON.stringify(saved), { level: 1 });
    const checksum = createHash("sha256").update(search);
    for (const page of pages) checksum.update(page.data);
    return { pages: pages.map(page => page.data.toString("base64")), searchData: { data: search.toString("base64"), checksum: checksum.digest("hex") } };
  }

  restore(pages: string[], location: PaperLocation, searchData?: CachedSearchData) {
    const buffers = pages.map(page => {
      // Keep restored cards out of the shared pool too. The compressed
      // search columns and input lines are discarded after this read.
      const buffer = Buffer.alloc(Buffer.byteLength(page, "base64"));
      const written = buffer.write(page, "base64");
      return written === buffer.length ? buffer : buffer.subarray(0, written);
    });
    if (searchData) {
      const saved = readSearchColumns(searchData, buffers);
      if (saved.relativePath === location.relativePath && saved.documentNote === location.documentNote) {
        if (saved.pages.length !== buffers.length) throw new Error("Invalid cached page count");
        const attributes = saved.attributes.map(fields => ({ ...fields, ...location }));
        const questions: IndexedQuestion[] = [], restored: QuestionPage[] = [];
        for (const [p, record] of saved.pages.entries()) {
          if (!record.rows.length || record.rows.length > PAGE_SIZE || (p + 1 < buffers.length && record.rows.length !== PAGE_SIZE))
            throw new Error("Invalid cached page size");
          const page = QuestionPage.restore(record, buffers[p], this);
          restored.push(page);
          for (const [row, [questionId, order, contentHash, copiedFrom, bucket, attr]] of record.rows.entries()) {
            if (!attributes[attr]) throw new Error("Invalid cached question attributes");
            questions.push(new PackedQuestion(page, row, attributes[attr], { questionId, order, contentHash, copiedFrom }, bucket));
          }
        }
        this.pages.set(questions, restored);
        return questions;
      }
    }
    // A changed paper note or relative path changes searchable text. Rebuild it from the saved cards.
    return this.indexPages(buffers.length, n => {
      const data = buffers[n];
      const page = this.read(data);
      if (!Array.isArray(page.entries) || !page.entries.length || page.entries.length > PAGE_SIZE ||
        !Array.isArray(page.cores) || page.cores.length !== page.entries.length) throw new Error("Invalid cached questions");
      return { entries: page.entries.map(entry => ({ ...entry, ...location })), data };
    });
  }

  private indexPages(count: number, readPage: (n: number) => { entries: QuestionBankEntry[]; data?: Buffer }) {
    const indexEntry = createDocumentQuestionIndexer(), pages: QuestionPage[] = [];
    const questions: IndexedQuestion[] = [];
    const attributes = new Map<string, QuestionAttributes>();
    for (let n = 0; n < count; n++) {
      const { entries, data } = readPage(n);
      const indexed = entries.map(indexEntry);
      const page = QuestionPage.index(entries, indexed, this, data);
      pages.push(page);
      for (const [row, q] of indexed.entries()) {
        questions.push(new PackedQuestion(page, row, sharedAttributes(q, attributes), q, questionDuplicateBucket(q)));
      }
    }
    this.pages.set(questions, pages);
    return questions;
  }
}
