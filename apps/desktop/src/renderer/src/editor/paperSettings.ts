import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import type { ChalkLeeMetadata } from "@chalklee/format";
import { documentNote as chalkLeeDocumentNote } from "../../../shared/document/note";
import { questionCitation, storedCitation } from "../../../shared/document/citation";
import { isQuestionRegion } from "../../../shared/questionBank/regions";
import { paperLeadFromBlocks, questionSubjectOf, type QuestionContextValue } from "../../../shared/questionBank/search";

export { chalkLeeDocumentNote };

/**
 * Year, grade, region, subject, citation and note the teacher set in document properties. Null follows the paper.
 * An empty string keeps that field blank. `knowledgeMarked` rides along so
 * undoing the marking of a paper's knowledge takes it back too.
 */
export interface ChalkLeePaperSettings { year: QuestionContextValue; grade: QuestionContextValue; note: string | null; region?: string | null; regionSource?: ChalkLeeMetadata["regionSource"]; citation?: string | null; subject?: string | null; knowledgeMarked?: boolean }

const validYear = (value: unknown): value is number | "" => value === "" || Number.isInteger(value) && (value as number) >= 1990 && (value as number) <= 2100;
const validGrade = (value: unknown): value is number | "" => value === "" || Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 12;

const storedSubject = (value: unknown) => value === "" ? "" : typeof value === "string" ? questionSubjectOf(value) : null;

export const chalkLeePaperSettings = (metadata: ChalkLeeMetadata): ChalkLeePaperSettings => ({
  year: validYear(metadata.year) ? metadata.year : null,
  grade: validGrade(metadata.grade) ? metadata.grade : null,
  region: metadata.region === "" || isQuestionRegion(metadata.region) ? metadata.region : null,
  ...(metadata.regionSource ? { regionSource: metadata.regionSource } : {}),
  note: chalkLeeDocumentNote(metadata.note),
  citation: storedCitation(metadata.citation),
  subject: storedSubject(metadata.subject),
  knowledgeMarked: metadata.knowledgeMarked === true
});

export function withChalkLeePaperSettings(metadata: ChalkLeeMetadata, paper: ChalkLeePaperSettings): ChalkLeeMetadata {
  const { year: _year, grade: _grade, region: _region, note: _note, citation: _citation, subject: _subject, knowledgeMarked: _marked, ...rest } = metadata;
  const region = paper.region === undefined ? metadata.region : paper.region;
  const knowledgeMarked = paper.knowledgeMarked === undefined ? metadata.knowledgeMarked === true : paper.knowledgeMarked;
  // An editor state from before notes or citations, or without one, leaves the saved one alone.
  const note = paper.note === undefined ? chalkLeeDocumentNote(metadata.note) : chalkLeeDocumentNote(paper.note);
  const citation = storedCitation(paper.citation === undefined ? metadata.citation : paper.citation);
  // A subject written some other way (高二数学) stays as it is while the teacher keeps the subject it names.
  const saved = typeof metadata.subject === "string" ? metadata.subject : undefined;
  const subject = paper.subject === undefined || paper.subject === storedSubject(saved) ? saved : paper.subject ?? undefined;
  return { ...rest, ...(region != null ? { region } : {}), ...(paper.year != null ? { year: paper.year } : {}), ...(paper.grade != null ? { grade: paper.grade } : {}), ...(subject != null ? { subject } : {}), ...(note ? { note } : {}), ...(citation != null ? { citation } : {}), ...(knowledgeMarked ? { knowledgeMarked: true } : {}) };
}

/** Like page settings, a document step so the change shares undo, autosave and version history. */
export function chalkLeePaperSettingsTransaction(state: EditorState, patch: Partial<ChalkLeePaperSettings>) {
  const current = (state.doc.attrs.runtimeMetadata as ChalkLeePaperSettings | null) ?? { year: null, grade: null, note: null, citation: null, subject: null };
  const next = { ...current, ...patch };
  if ("note" in patch) next.note = chalkLeeDocumentNote(patch.note);
  // Only a deliberate edit supplies this field. Clearing it overrides detection.
  if (patch.citation !== undefined) next.citation = questionCitation(patch.citation) ?? "";
  if ((next.region != null && next.region !== "" && !isQuestionRegion(next.region)) || (next.year != null && !validYear(next.year)) || (next.grade != null && !validGrade(next.grade)) || (next.subject != null && storedSubject(next.subject) !== next.subject)
    || ((next.region ?? null) === (current.region ?? null) && next.year === current.year && next.grade === current.grade && next.note === (current.note ?? null) && (next.citation ?? null) === (current.citation ?? null)
      && (next.subject ?? null) === (current.subject ?? null))) return null;
  return state.tr.setDocAttribute("runtimeMetadata", next);
}

/** Title and opening lines before the first question, read the way the question bank reads saved papers. */
export function chalkLeePaperLead(doc: ProseMirrorNode, title: string) {
  return paperLeadFromBlocks(title, doc.children, {
    type: node => node.type.name,
    children: node => node.children,
    text: node => node.textContent.replace(/\s+/g, " ").trim()
  });
}
