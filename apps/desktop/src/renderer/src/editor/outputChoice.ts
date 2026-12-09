import { outputAnswerSpaceByDefault, type DocumentOutputOptions } from "../../../shared/document/output";

/** Whose paper the paper on screen is: it prints and exports as it shows. */
export type PaperVersion = "student" | "teacher";
/** Which paper goes out: the student's, the teacher's, or the teacher's with the student's saved beside it. */
export type OutputVersion = PaperVersion | "both";
type Present = { answers: boolean; analysis: boolean };

/**
 * How the paper is shown, which is what it prints and exports as: the version, and what that version shows. The
 * teacher's choices stay while the student's paper shows, to come back with the teacher's.
 */
export interface PaperView {
  version: PaperVersion;
  /** The teacher's paper: which solutions it prints, where, and the notes. */
  answers: boolean;
  analysis: boolean;
  placement: NonNullable<DocumentOutputOptions["solutionPlacement"]>;
  notes: boolean;
  /** Room to write in: blank rows, the empty rows of ruled lines, and the room worked questions are given. */
  answerSpace: boolean;
}

export const outputSolutionsShown = (present: Present) => present.answers || present.analysis;

const printsSolutions = (options: Pick<DocumentOutputOptions, "answers" | "analysis">, present: Present) =>
  options.answers !== false && present.answers || options.analysis !== false && present.analysis;

/** What the paper shows and puts out, as output options. Without answers or analysis there is one paper. */
export function paperViewOptions(view: PaperView, present: Present): DocumentOutputOptions {
  const { version, answers, analysis, placement: solutionPlacement, notes, answerSpace } = view;
  if (!outputSolutionsShown(present)) return { answers, analysis, solutionPlacement, answerSpace, notes };
  if (version === "student") return { version, answers: false, analysis: false, solutionPlacement: "after-question", answerSpace, notes: false };
  return { version, answers, analysis, solutionPlacement, notes, answerSpace };
}

/**
 * The paper as it opens, or as an output asks for it (`shown`): the teacher's with answers and analysis under the
 * questions unless told otherwise. The room to write in starts as that paper has it: see outputAnswerSpaceByDefault.
 */
export function initialPaperView(present: Present, shown: DocumentOutputOptions = {}): PaperView {
  const version: PaperVersion = shown.version
    ?? (outputSolutionsShown(present) && !printsSolutions(shown, present) ? "student" : "teacher");
  let answers = shown.answers !== false, analysis = shown.analysis !== false;
  // The student's paper keeps the teacher's choices for coming back: answers and analysis both.
  if (version === "student" || !printsSolutions({ answers, analysis }, present)) answers = analysis = true;
  const view: PaperView = { version, answers, analysis, placement: shown.solutionPlacement ?? "after-question",
    notes: version === "student" || shown.notes !== false, answerSpace: false };
  view.answerSpace = shown.answerSpace ?? outputAnswerSpaceByDefault(present, paperViewOptions(view, present));
  return view;
}

/**
 * A change to the paper. The teacher's paper prints answers or analysis, so the last of them is not left out. Moving
 * to a paper that has its room by default (the student's, solutions at the end) or not (solutions under the questions)
 * starts its room as that paper has it; a change that keeps that leaves the room as set.
 */
export function changePaperView(view: PaperView, change: Partial<PaperView>, present: Present): PaperView {
  const next = { ...view, ...change };
  if (("answers" in change || "analysis" in change) && outputSolutionsShown(present) && !printsSolutions(next, present)) return view;
  if (change.answerSpace === undefined) {
    const before = outputAnswerSpaceByDefault(present, paperViewOptions(view, present));
    const after = outputAnswerSpaceByDefault(present, paperViewOptions(next, present));
    if (before !== after) next.answerSpace = after;
  }
  return Object.keys(next).every(key => next[key as keyof PaperView] === view[key as keyof PaperView]) ? view : next;
}

/** Shows a solution or note being written: on the teacher's paper, under its question. */
export function revealPaperView(view: PaperView, kind: "answers" | "analysis" | "notes", present: Present): PaperView {
  return changePaperView(view, { version: "teacher", ...kind === "notes" ? {} : { placement: "after-question" as const }, [kind]: true }, present);
}

/** The paper as the output options of a preview or ChalkLee AI ask for it, keeping the teacher's choices they leave out. */
export function paperViewFromOptions(view: PaperView, options: DocumentOutputOptions, present: Present): PaperView {
  const asked = initialPaperView(present, options);
  const student = asked.version === "student";
  return { ...asked, ...student ? { answers: view.answers, analysis: view.analysis, notes: view.notes } : {} };
}

/** What the output dialog shows chosen: the paper on screen, and whether the student's version goes with the teacher's. */
export interface OutputChoice {
  view: PaperView;
  /** A PDF or Word file of the teacher's paper with the student's saved beside it. */
  pair: boolean;
  /** Whether the student's version saved beside the teacher's leaves room to write in. */
  studentAnswerSpace: boolean;
}

/** The version the dialog shows picked; null for a document without answers or analysis, which is one paper. */
export function outputChoiceVersion(choice: OutputChoice, present: Present): OutputVersion | null {
  if (!outputSolutionsShown(present)) return null;
  return choice.pair ? "both" : choice.view.version;
}

/**
 * The choice an output dialog starts with: the paper as shown. `paired`: the last file put out from this paper brought
 * the student's version with it, as the dialog then starts with again; only a PDF or Word file can (`pairs`).
 */
export function initialOutputChoice(view: PaperView, paired: { studentAnswerSpace: boolean } | null, pairs: boolean): OutputChoice {
  return { view, pair: Boolean(paired && pairs && view.version === "teacher"), studentAnswerSpace: paired?.studentAnswerSpace ?? true };
}

/** Picks a version in the dialog; the paper behind shows it, the teacher's for both. */
export function chooseOutputVersion(choice: OutputChoice, version: OutputVersion, present: Present): OutputChoice {
  return { ...choice, pair: version === "both", view: changePaperView(choice.view, { version: version === "student" ? "student" : "teacher" }, present) };
}

/** The options of the file or print the choice makes; with both versions, the student's version is saved beside it. */
export function outputChoiceOptions(choice: OutputChoice, present: Present): DocumentOutputOptions {
  const options = paperViewOptions(choice.view, present);
  return choice.pair && outputSolutionsShown(present) ? { ...options, studentCopy: true, studentAnswerSpace: choice.studentAnswerSpace } : options;
}
