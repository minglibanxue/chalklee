import { createContext, useContext } from "react";
import type { ChalkLeePageAppearance } from "@chalklee/format";
import type { ChalkLeePagePatch } from "./pageSettings";
import type { ChalkLeePaperSettings } from "./paperSettings";
import type { ChalkLeePaperElement, ChalkLeePaperElements, ChalkLeePaperElementsPatch } from "./paperElements";
import type { QuestionBankLocation } from "../../../shared/questionBank/search";
import type { AssistantPointedAt } from "../../../shared/agent/assistant";
import type { ChalkLeeQuestionStats } from "../../../shared/document/questionStats";

/**
 * What was selected last on the paper: a question, box, cover, contents, header or footer. It stays while the caret goes
 * on to headings and plain text, until something else is selected, and decides the page the properties turn to.
 */
export type ChalkLeeInspectorSubject =
  | { kind: "question"; id: string; label: string | null }
  | { kind: "box"; id: string }
  | { kind: "knowledge"; id: string }
  | { kind: "paperElement"; element: ChalkLeePaperElement };

/**
 * The properties' pages: the document's, with its cover, contents, header and footer on pages of their own over it;
 * the question's; the box's; and the knowledge's.
 */
export type ChalkLeeInspectorTab = "document" | "question" | "box" | "knowledge";
/** Where a page shows: the document's own pane, or the selection's, which the question, box and knowledge pages share. */
export type ChalkLeeInspectorPage = "document" | "selection";
/**
 * The pages of 排版: 样式, the template and the look of each kind of content; 版面, the sheet with what goes on it
 * whatever is written; and 整理. A template's sample paper has the first two. Each is one click from the others, however
 * long the first is.
 */
export type ChalkLeeLayPage = "styles" | "page" | "tidy";
/** 排版's pages: the looks, set most, then the sheet, then 整理, what the document holds put in order now and then. */
export const CHALKLEE_LAY_PAGES: ReadonlyArray<{ id: ChalkLeeLayPage; name: string }> = [{ id: "styles", name: "样式" }, { id: "page", name: "版面" }, { id: "tidy", name: "整理" }];
/** A template's sample paper has nothing of its own to tidy. */
export const CHALKLEE_TEMPLATE_LAY_PAGES = CHALKLEE_LAY_PAGES.filter(page => page.id !== "tidy");
/** The page a part of the paper is set on: what is printed after a question's number is with the questions. */
export const chalkLeeLayPageOf = (element: ChalkLeePaperElement): ChalkLeeLayPage => element === "citations" || element === "difficulty" ? "styles" : "page";

export const chalkLeeInspectorPane = (tab: ChalkLeeInspectorTab): ChalkLeeInspectorPage => tab === "document" ? "document" : "selection";

/** The names of a cover, contents, header and footer, as their pages over the document's are titled. */
export const CHALKLEE_PAPER_ELEMENT_NAMES = { cover: "封面", toc: "目录", header: "页眉", footer: "页脚", seal: "密封线", watermark: "水印", decoration: "装饰", citations: "题目出处", difficulty: "题目难度" } as const satisfies Record<ChalkLeePaperElement, string>;

/** A box as the box page names it: its title, or its place among the paper's boxes. */
export interface ChalkLeeInspectorBox { id: string; label: string }
/** A piece of knowledge as the knowledge page names it, by its first block. */
export interface ChalkLeeInspectorKnowledge { id: string; label: string }

export interface ChalkLeeInspectorTarget {
  owner: HTMLElement;
  filePath: string;
  /** The question selected on the paper now (its frame shows), for ChalkLee AI, the outline and the basket. */
  questionId: string | null;
  questionLabel: string | null;
  /** The question of the paper the caret is in (a subquestion's group) once it is placed: what questions picked in the basket or the library replace. */
  caretQuestion?: { id: string; label: string } | null;
  /** The piece of knowledge the caret is in once it is placed: what a piece picked in the library beside the paper replaces. */
  caretKnowledge?: { id: string; label: string } | null;
  /** What was selected last on the paper; null until something is selected. */
  subject?: ChalkLeeInspectorSubject | null;
  /** The question the question page shows, the one selected last; null until one is, or once it is gone. */
  question?: { id: string; label: string | null } | null;
  /** The box the box page shows, the one selected last. */
  box?: ChalkLeeInspectorBox | null;
  /** The paper's boxes in order, which the box page steps through. */
  boxes?: readonly ChalkLeeInspectorBox[];
  /** The piece of knowledge the knowledge page shows, the one selected last. */
  knowledge?: ChalkLeeInspectorKnowledge | null;
  /** The paper's knowledge in order, which the knowledge page steps through. */
  knowledgePieces?: readonly ChalkLeeInspectorKnowledge[];
  /** A box the caret is in, or selected text, when no question is selected. */
  pointedAt?: AssistantPointedAt | null;
  page: ChalkLeePageAppearance;
  changePage?(patch: ChalkLeePagePatch): void;
  /** Cover, contents, header and footer, turned on and off in the paper settings. */
  paperElements?: ChalkLeePaperElements;
  changePaperElements?(patch: ChalkLeePaperElementsPatch): void;
  /** The look each part of the paper is in, by its preset's name (null for one of its own), in 排版 and template editing. */
  paperLabels?: Partial<Record<ChalkLeePaperElement, string | null>>;
  openPaperElement?(element: ChalkLeePaperElement): void;
  /** Toggle a paper element directly from its row switch on 版面 / 题目通用. */
  togglePaperElement?(element: ChalkLeePaperElement, on: boolean): void;
  /** The page of 排版 whose settings are open over it, as after picking a heading or the header on the paper; null with none open. */
  layPage?: ChalkLeeLayPage | null;
  /** Bumped whenever an explicit pick on the paper or panel requests switching to `layPage`. */
  layPageSeq?: number;
  /** Closes settings open over 排版's pages (all pages when omitted, or only the given tab). */
  closeLayPages?(onlyPage?: ChalkLeeLayPage): void;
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
  /**
   * 排版: the document laid out rather than written. While on, the pane is the layout's own — the template, the look of
   * each kind of paragraph, the page, tidying — and the properties of what is selected wait until it is off.
   */
  typeset?: ChalkLeeTypeset;
}

export interface ChalkLeeTypeset {
  on: boolean;
  set(on: boolean): void;
}

export interface ChalkLeePaperCourse { subject: string | null; stage: string | null }

/** A background editor must never leak its target into another document's inspector. */
export function activeChalkLeeInspectorTarget(target: ChalkLeeInspectorTarget | null, filePath?: string, extension?: string) {
  return extension === "chalklee" && target?.filePath === filePath ? target : null;
}

export function updateChalkLeeInspectorTarget(current: ChalkLeeInspectorTarget | null, next: ChalkLeeInspectorTarget) {
  return current?.owner === next.owner && current.filePath === next.filePath
    && current.questionId === next.questionId && current.questionLabel === next.questionLabel
    && current.caretQuestion?.id === next.caretQuestion?.id && current.caretQuestion?.label === next.caretQuestion?.label
    && current.caretKnowledge?.id === next.caretKnowledge?.id && current.caretKnowledge?.label === next.caretKnowledge?.label && sameChalkLeeInspectorSubject(current.subject, next.subject) && current.pointedAt === next.pointedAt
    && current.question?.id === next.question?.id && current.question?.label === next.question?.label
    && current.box?.id === next.box?.id && current.box?.label === next.box?.label && current.boxes === next.boxes
    && current.knowledge?.id === next.knowledge?.id && current.knowledge?.label === next.knowledge?.label && current.knowledgePieces === next.knowledgePieces
    && current.page === next.page && current.changePage === next.changePage
    && current.paperElements === next.paperElements && current.changePaperElements === next.changePaperElements
    && (Object.keys(CHALKLEE_PAPER_ELEMENT_NAMES) as ChalkLeePaperElement[]).every(element => current.paperLabels?.[element] === next.paperLabels?.[element])
    && current.openPaperElement === next.openPaperElement && current.togglePaperElement === next.togglePaperElement && current.layPage === next.layPage && current.layPageSeq === next.layPageSeq && current.closeLayPages === next.closeLayPages
    && current.paper === next.paper && current.paperLead === next.paperLead && current.documentTags === next.documentTags
    && current.paperCourse?.subject === next.paperCourse?.subject && current.paperCourse?.stage === next.paperCourse?.stage
    && current.changePaper === next.changePaper && current.questionStats === next.questionStats && current.revealQuestionWithout === next.revealQuestionWithout
    && current.typeset?.on === next.typeset?.on && current.typeset?.set === next.typeset?.set ? current : next;
}

export function sameChalkLeeInspectorSubject(a: ChalkLeeInspectorSubject | null | undefined, b: ChalkLeeInspectorSubject | null | undefined) {
  if (!a || !b) return !a === !b;
  if (a.kind === "question") return b.kind === "question" && a.id === b.id && a.label === b.label;
  if (a.kind === "box" || a.kind === "knowledge") return b.kind === a.kind && a.id === b.id;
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

/** The page a selection turns to: a question's or box's own, and the document's for its cover, contents, header or footer. */
export const chalkLeeSubjectTab = (subject: ChalkLeeInspectorSubject): ChalkLeeInspectorTab =>
  subject.kind === "paperElement" ? "document" : subject.kind;

/** Selection updates properties without switching the right pane's current content. */
export const ChalkLeeInspectorContext = createContext<{
  /** Where the selected question's or box's properties go, on the selection pane. */
  host: HTMLDivElement | null;
  /** Which of them the selection pane shows. */
  selectionTab?: "question" | "box" | "knowledge";
  setHost(host: HTMLDivElement | null): void;
  /** Where the document's looks go, on the document page: its layout, headings, question numbers and answers. */
  stylesHost?: HTMLDivElement | null;
  setStylesHost?(host: HTMLDivElement | null): void;
  /** Where 排版 puts its 整理, first on its pane: spaces, paragraph types and question kinds to tidy. */
  tidyHost?: HTMLDivElement | null;
  setTidyHost?(host: HTMLDivElement | null): void;
  /** Whether 排版 is turned to 整理: its marks are on the paper only while it is. */
  tidyShown?: boolean;
  setTidyShown?(shown: boolean): void;
  /** Where 按规则识别题目 goes, in the right pane while it is open; absent where the pane cannot hold it. */
  rulesHost?: HTMLDivElement | null;
  openRules?(): void;
  closeRules?(): void;
  /** Over each page, where a row opened from it shows its choices, with a way back. */
  subpageHosts?: Record<ChalkLeeInspectorPage, HTMLDivElement | null>;
  setSubpageHosts?: Record<ChalkLeeInspectorPage, (host: HTMLDivElement | null) => void>;
  updateTarget(target: ChalkLeeInspectorTarget): void;
  releaseTarget(owner: HTMLElement): void;
  /** The open workspace's folder, which a paper's path inside it is read from, as the library reads it. */
  workspaceRoot?: string | null;
  /** The properties show, either page: what goes on both pages is drawn. */
  propertiesVisible: boolean;
  propertiesAvailable?: boolean;
  /** Opens the properties at the requested page, as the paper's commands ask. */
  showProperties(kind: ChalkLeeInspectorTab): void;
  /** 排版 begun or ended: its panel takes the right pane, and gives it back as it was. */
  typesetSide?(on: boolean): void;
  /** A box's look asked for on a paper: 排版 begins with the box's kind picked. */
  typesetBox?(position: number): void;
  /** The question bank's knowledge opened on a piece, by its name. Absent where there is no bank. */
  showKnowledgeInBank?(title: string): void;
  /** Opens a question's document and selects it there. Absent where there is no workspace to open it in. */
  openQuestion?(location: QuestionBankLocation): void;
  /** A request to ChalkLee AI in the teacher's words; a draft waits in the message box. Absent without the assistant. */
  askAssistant?(text: string, options?: { draft?: boolean }): void;
  /** A template's sample paper: what its styles keep is the template's, not a document's. */
  template?: boolean;
}>({
  host: null, setHost: () => undefined,
  updateTarget: () => undefined, releaseTarget: () => undefined,
  propertiesVisible: false, showProperties: () => undefined
});

export const useChalkLeeInspector = () => useContext(ChalkLeeInspectorContext);

/**
 * Only whether the properties can open and which page they show, null while hidden: what every question and box on
 * the paper needs for its "属性" and "样式" commands. Kept apart from the selection, so selecting something does not
 * redraw every question of a long paper.
 */
export const ChalkLeePropertiesToggleContext = createContext<{ shownTab: ChalkLeeInspectorTab | null; propertiesAvailable?: boolean; showProperties(kind: ChalkLeeInspectorTab): void }>({
  shownTab: null, showProperties: () => undefined
});
export const useChalkLeePropertiesToggle = () => useContext(ChalkLeePropertiesToggleContext);
