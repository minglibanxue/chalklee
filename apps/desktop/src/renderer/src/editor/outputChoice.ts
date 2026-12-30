import { outputAnswerSpaceByDefault, type DocumentOutputOptions, type PaperVersion } from "../../../shared/document/output";

/** Whose paper the paper on screen is: it prints and exports as it shows. */
export type { PaperVersion };
/** Which paper goes out: the student's, the teacher's, or the teacher's with the student's saved beside it. */
export type OutputVersion = PaperVersion | "both";
/** What the document holds for the teacher's paper; `aiMarks`: some answer or analysis ChalkLee AI wrote is not checked yet. */
export type TeacherContentPresent = {
  answers: boolean;
  analysis: boolean;
  notes?: boolean;
  aiMarks?: boolean;
  /** Saved placement, only when the paper has subquestions with solutions. */
  subquestionSolutions?: DocumentOutputOptions["subquestionSolutions"];
};

/**
 * How the paper is shown, which is what it prints and exports as: the version, and what each version shows.
 * The teacher's and student's choices stay independent, so switching back and forth keeps both as configured.
 */
export interface PaperView {
  version: PaperVersion;
  /** The teacher's paper: which solutions it prints, where, and the notes. */
  answers: boolean;
  analysis: boolean;
  placement: NonNullable<DocumentOutputOptions["solutionPlacement"]>;
  solutionColumns?: DocumentOutputOptions["solutionColumns"];
  subquestionSolutions?: DocumentOutputOptions["subquestionSolutions"];
  notes: boolean;
  /** The teacher's paper labels what ChalkLee AI wrote and the teacher has not checked as “答案（AI）”. */
  aiMarks: boolean;
  /** Room to write in on the teacher's paper (or a paper without teacher-only content). */
  answerSpace: boolean;
  /** Room to write in on the student's paper, also shared with the paired student copy in export. */
  studentAnswerSpace: boolean;
}

/** Whether any question has answers or analysis written (enables solution placement and solution toggles). */
export const outputSolutionsShown = (present: TeacherContentPresent) => present.answers || present.analysis;

/** Whether the paper has any teacher-only content (answers, analysis or notes), which separates teacher and student versions. */
export const outputHasVersions = (present: TeacherContentPresent) => present.answers || present.analysis || Boolean(present.notes);

/**
 * Whether toggling 留白 can change what this version shows: always when the paper leaves room for worked questions
 * (student version, solutions at the end, or no solutions in the document), and under the teacher's paper with
 * solutions under each question only when the document itself already holds an answer area.
 */
export function paperViewOffersAnswerSpace(view: PaperView, present: TeacherContentPresent, ownAnswerSpace: boolean): boolean {
  return ownAnswerSpace || outputAnswerSpaceByDefault(present, paperViewOptions(view, present));
}

/** Whether toggling the teacher version's 留白 can change what the teacher's paper shows. */
export function teacherOffersAnswerSpace(view: PaperView, present: TeacherContentPresent, ownAnswerSpace: boolean): boolean {
  return ownAnswerSpace || view.placement === "end" || !outputSolutionsShown(present);
}

/** Whether the currently shown version differs from its default details. */
export function paperViewDetailsCustomized(view: PaperView, present: TeacherContentPresent, notes: boolean, ownAnswerSpace: boolean): boolean {
  const full = { ...present, notes: present.notes ?? notes };
  if (!outputHasVersions(full)) return false;
  if (view.version === "student") return !view.studentAnswerSpace;
  if (!outputSolutionsShown(full)) return !view.answerSpace;
  if (view.placement !== "after-question") return true;
  if (full.subquestionSolutions && view.subquestionSolutions && view.subquestionSolutions !== full.subquestionSolutions) return true;
  if (full.answers && !view.answers) return true;
  if (full.analysis && !view.analysis) return true;
  if (full.notes && !view.notes) return true;
  if (full.aiMarks && !view.aiMarks) return true;
  if (ownAnswerSpace && view.answerSpace) return true;
  return false;
}

const printsTeacherContent = (options: Pick<DocumentOutputOptions, "answers" | "analysis" | "notes">, present: TeacherContentPresent) =>
  outputSolutionsShown(present)
    ? options.answers !== false && present.answers || options.analysis !== false && present.analysis
    : options.notes !== false && Boolean(present.notes);

/** What the paper shows and puts out, as output options. Without answers, analysis or notes there is one paper. */
export function paperViewOptions(view: PaperView, present: TeacherContentPresent): DocumentOutputOptions {
  const { version, answers, analysis, placement: solutionPlacement, notes, aiMarks, answerSpace, studentAnswerSpace } = view;
  if (!outputHasVersions(present)) return { answers, analysis, solutionPlacement, answerSpace, notes };
  if (version === "student") return { version, answers: false, analysis: false, solutionPlacement: "after-question", answerSpace: studentAnswerSpace, notes: false };
  return { version, answers, analysis, solutionPlacement, notes, aiMarks, answerSpace,
    ...(solutionPlacement === "after-question" && present.subquestionSolutions && view.subquestionSolutions
      ? { subquestionSolutions: view.subquestionSolutions } : {}),
    ...(solutionPlacement === "end" && view.solutionColumns && view.solutionColumns > 1 ? { solutionColumns: view.solutionColumns } : {}) };
}

/**
 * The paper as it opens, or as an output asks for it (`shown`): the teacher's with answers, analysis and notes
 * unless told otherwise. Each version starts with its own default room to write in.
 */
export function initialPaperView(present: TeacherContentPresent, shown: DocumentOutputOptions = {}): PaperView {
  const version: PaperVersion = shown.version
    ?? (outputHasVersions(present) && !printsTeacherContent(shown, present) ? "student" : "teacher");
  let answers = shown.answers !== false, analysis = shown.analysis !== false;
  let notes = version === "student" || shown.notes !== false;
  // The student's paper keeps the teacher's choices for coming back.
  if (version === "student" || !printsTeacherContent({ answers, analysis, notes }, present)) {
    answers = analysis = notes = true;
  }
  const placement = shown.solutionPlacement ?? "after-question";
  const teacherOptions: DocumentOutputOptions = { version: "teacher", answers, analysis, solutionPlacement: placement };
  const teacherDefaultRoom = outputAnswerSpaceByDefault(present, teacherOptions);
  const answerSpace = version === "student" ? teacherDefaultRoom : (shown.answerSpace ?? teacherDefaultRoom);
  const studentAnswerSpace = version === "student" ? (shown.answerSpace ?? true) : (shown.studentAnswerSpace ?? true);
  return { version, answers, analysis, placement, solutionColumns: shown.solutionColumns ?? 1,
    ...(shown.subquestionSolutions ? { subquestionSolutions: shown.subquestionSolutions } : {}), notes, aiMarks: shown.aiMarks !== false, answerSpace, studentAnswerSpace };
}

/**
 * A change to the paper. The teacher's paper always keeps its distinguishing teacher content (answers/analysis, or
 * notes when a paper has only notes). Collecting solutions should not add room the teacher had hidden.
 */
export function changePaperView(view: PaperView, change: Partial<PaperView>, present: TeacherContentPresent): PaperView {
  const next = { ...view, ...change };
  if (change.subquestionSolutions && change.subquestionSolutions === present.subquestionSolutions) next.subquestionSolutions = undefined;
  if (("answers" in change || "analysis" in change || "notes" in change) && outputHasVersions(present) && !printsTeacherContent(next, present)) return view;
  if (change.answerSpace === undefined && change.placement === "after-question" && view.placement === "end") next.answerSpace = false;
  return Object.keys(next).every(key => next[key as keyof PaperView] === view[key as keyof PaperView]) ? view : next;
}

/** Shows a solution or note being written: on the teacher's paper, under its question. */
export function revealPaperView(view: PaperView, kind: "answers" | "analysis" | "notes", present: TeacherContentPresent): PaperView {
  return changePaperView(view, { version: "teacher", ...kind === "notes" ? {} : { placement: "after-question" as const }, [kind]: true }, present);
}

/**
 * The paper as the output options of a preview or ChalkLee AI ask for it, keeping the other version's choices, and the
 * AI marks as they are unless asked for.
 */
export function paperViewFromOptions(view: PaperView, options: DocumentOutputOptions, present: TeacherContentPresent): PaperView {
  const asked = initialPaperView(present, options);
  if (asked.version === "student") {
    return { ...asked, answers: view.answers, analysis: view.analysis, placement: view.placement, solutionColumns: view.solutionColumns,
      subquestionSolutions: view.subquestionSolutions, notes: view.notes, aiMarks: view.aiMarks, answerSpace: view.answerSpace };
  }
  return { ...asked, subquestionSolutions: options.subquestionSolutions ?? view.subquestionSolutions, aiMarks: options.aiMarks ?? view.aiMarks, studentAnswerSpace: options.studentAnswerSpace ?? view.studentAnswerSpace };
}

/** What the output dialog shows chosen: the paper on screen, and whether the student's version goes with the teacher's. */
export interface OutputChoice {
  view: PaperView;
  /** A PDF or Word file of the teacher's paper with the student's saved beside it. */
  pair: boolean;
}

/** The version the dialog shows picked; null for a pure blank paper without answers, analysis or notes. */
export function outputChoiceVersion(choice: OutputChoice, present: TeacherContentPresent): OutputVersion | null {
  if (!outputHasVersions(present)) return null;
  return choice.pair ? "both" : choice.view.version;
}

/**
 * The choice an output dialog starts with: the paper as shown. `paired`: the last file put out from this paper brought
 * the student's version with it, as the dialog then starts with again; only a PDF or Word file can (`pairs`).
 */
export function initialOutputChoice(view: PaperView, paired: boolean, pairs: boolean): OutputChoice {
  return { view, pair: Boolean(paired && pairs && view.version === "teacher") };
}

/** Picks a version in the dialog; the paper behind shows it, the teacher's for both. */
export function chooseOutputVersion(choice: OutputChoice, version: OutputVersion, present: TeacherContentPresent): OutputChoice {
  return { ...choice, pair: version === "both", view: changePaperView(choice.view, { version: version === "student" ? "student" : "teacher" }, present) };
}

/** The options of the file or print the choice makes; with both versions, the student's version is saved beside it. */
export function outputChoiceOptions(choice: OutputChoice, present: TeacherContentPresent): DocumentOutputOptions {
  const options = paperViewOptions(choice.view, present);
  return choice.pair && outputHasVersions(present) ? { ...options, studentCopy: true, studentAnswerSpace: choice.view.studentAnswerSpace } : options;
}
