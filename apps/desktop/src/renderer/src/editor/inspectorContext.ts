import { createContext, useContext } from "react";
import type { ChalkLeePageAppearance } from "@chalklee/format";
import type { ChalkLeePagePatch } from "./pageSettings";
import type { ChalkLeePaperSettings } from "./paperSettings";
import type { ChalkLeePaperElement, ChalkLeePaperElements, ChalkLeePaperElementsPatch } from "./paperElements";
import type { AssistantPointedAt } from "../../../shared/agent/assistant";
import type { ChalkLeeQuestionStats } from "../../../shared/document/questionStats";

/**
 * What the second page of the properties shows: the question, box, cover, contents, header or footer selected last on
 * the paper. It stays while the caret goes on to headings and plain text, until something else is selected.
 */
export type ChalkLeeInspectorSubject =
  | { kind: "question"; id: string; label: string | null }
  | { kind: "box"; id: string }
  | { kind: "paperElement"; element: ChalkLeePaperElement };

/** The properties' two pages: the document's, and the selected thing's. */
export type ChalkLeeInspectorPage = "document" | "selection";

export interface ChalkLeeInspectorTarget {
  owner: HTMLElement;
  filePath: string;
  /** The question selected on the paper now (its frame shows), for ChalkLee AI, the outline and the basket. */
  questionId: string | null;
  questionLabel: string | null;
  /** What the selection page of the properties shows; null until something is selected. */
  subject?: ChalkLeeInspectorSubject | null;
  /** A box the caret is in, or selected text, when no question is selected. */
  pointedAt?: AssistantPointedAt | null;
  page: ChalkLeePageAppearance;
  changePage?(patch: ChalkLeePagePatch): void;
  /** Cover, contents, header and footer, turned on and off in the paper settings. */
  paperElements?: ChalkLeePaperElements;
  changePaperElements?(patch: ChalkLeePaperElementsPatch): void;
  paper: ChalkLeePaperSettings;
  /** Title and opening lines, where a paper names its own year and grade. */
  paperLead: string;
  documentTags?: readonly string[];
  /** The subject and stage the paper names itself, which decide its question types until the teacher sets a subject. */
  paperCourse?: ChalkLeePaperCourse;
  changePaper?(patch: Partial<ChalkLeePaperSettings>): void;
  /** The questions and which have answers and analyses, counted while the properties show. */
  questionStats?: ChalkLeeQuestionStats;
  revealQuestionWithout?(region: "answer" | "analysis"): void;
}

export interface ChalkLeePaperCourse { subject: string | null; stage: string | null }

/** A background editor must never leak its target into another document's inspector. */
export function activeChalkLeeInspectorTarget(target: ChalkLeeInspectorTarget | null, filePath?: string, extension?: string) {
  return extension === "chalklee" && target?.filePath === filePath ? target : null;
}

export function updateChalkLeeInspectorTarget(current: ChalkLeeInspectorTarget | null, next: ChalkLeeInspectorTarget) {
  return current?.owner === next.owner && current.filePath === next.filePath
    && current.questionId === next.questionId && current.questionLabel === next.questionLabel && sameChalkLeeInspectorSubject(current.subject, next.subject) && current.pointedAt === next.pointedAt
    && current.page === next.page && current.changePage === next.changePage
    && current.paperElements === next.paperElements && current.changePaperElements === next.changePaperElements
    && current.paper === next.paper && current.paperLead === next.paperLead && current.documentTags === next.documentTags
    && current.paperCourse?.subject === next.paperCourse?.subject && current.paperCourse?.stage === next.paperCourse?.stage
    && current.changePaper === next.changePaper && current.questionStats === next.questionStats && current.revealQuestionWithout === next.revealQuestionWithout ? current : next;
}

export function sameChalkLeeInspectorSubject(a: ChalkLeeInspectorSubject | null | undefined, b: ChalkLeeInspectorSubject | null | undefined) {
  if (!a || !b) return !a === !b;
  if (a.kind === "question") return b.kind === "question" && a.id === b.id && a.label === b.label;
  if (a.kind === "box") return b.kind === "box" && a.id === b.id;
  return b.kind === "paperElement" && a.element === b.element;
}

/**
 * Whether the teacher selected something on the paper between two targets from the same editor: another question,
 * box, cover, contents, header or footer, or the caret back into a question. An editor's first target is no selection,
 * so opening a document whose caret rests in a question selects nothing, and renumbering does not either.
 */
export function chalkLeeSelectionMade(previous: ChalkLeeInspectorTarget | null, next: ChalkLeeInspectorTarget | null) {
  if (!previous || !next || previous.owner !== next.owner || previous.filePath !== next.filePath) return false;
  if (next.questionId && next.questionId !== previous.questionId) return true;
  return Boolean(next.subject) && subjectIdentity(next.subject) !== subjectIdentity(previous.subject);
}

function subjectIdentity(subject: ChalkLeeInspectorSubject | null | undefined) {
  return !subject ? null : subject.kind === "paperElement" ? `paperElement:${subject.element}` : `${subject.kind}:${subject.id}`;
}

/** Selection updates properties without switching the right pane's current content. */
export const ChalkLeeInspectorContext = createContext<{
  /** Where the selected thing's properties go, on the selection page. */
  host: HTMLDivElement | null;
  setHost(host: HTMLDivElement | null): void;
  /** Where the document's looks go, on the document page: its layout, headings, question numbers and answers. */
  stylesHost?: HTMLDivElement | null;
  setStylesHost?(host: HTMLDivElement | null): void;
  /** Over each page, where a row opened from it shows its choices, with a way back. */
  subpageHosts?: Record<ChalkLeeInspectorPage, HTMLDivElement | null>;
  setSubpageHosts?: Record<ChalkLeeInspectorPage, (host: HTMLDivElement | null) => void>;
  updateTarget(target: ChalkLeeInspectorTarget): void;
  releaseTarget(owner: HTMLElement): void;
  /** The properties show, either page: what goes on both pages is drawn. */
  propertiesVisible: boolean;
  propertiesAvailable?: boolean;
  /** Opens the properties at the selected thing's page, as the "属性" and "样式" commands on the paper ask. */
  showProperties(): void;
  /** A request to ChalkLee AI in the teacher's words; a draft waits in the message box. Absent without the assistant. */
  askAssistant?(text: string, options?: { draft?: boolean }): void;
}>({
  host: null, setHost: () => undefined,
  updateTarget: () => undefined, releaseTarget: () => undefined,
  propertiesVisible: false, showProperties: () => undefined
});

export const useChalkLeeInspector = () => useContext(ChalkLeeInspectorContext);

/**
 * Only whether the properties can open and already show the selected thing's page: what every question and box on the
 * paper needs for its "属性" button. Kept apart from the selection, so selecting something does not redraw every
 * question of a long paper.
 */
export const ChalkLeePropertiesToggleContext = createContext<{ propertiesVisible: boolean; propertiesAvailable?: boolean; showProperties(): void }>({
  propertiesVisible: false, showProperties: () => undefined
});
export const useChalkLeePropertiesToggle = () => useContext(ChalkLeePropertiesToggleContext);
