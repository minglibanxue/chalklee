import { outputAnswerSpaceByDefault, type DocumentOutputOptions } from "../../../shared/document/output";

/** Which paper goes out: the student's, the teacher's, or the teacher's with the student's saved beside it. */
export type OutputVersion = "student" | "teacher" | "both";
type Present = { answers: boolean; analysis: boolean };

/** What the output dialog shows chosen. */
export interface OutputChoice {
  /** Null when the document has no answers or analysis: there is one paper to put out. */
  version: OutputVersion | null;
  /** The teacher's paper: what it prints of the solutions, where, and the notes. */
  answers: boolean;
  analysis: boolean;
  placement: NonNullable<DocumentOutputOptions["solutionPlacement"]>;
  notes: boolean;
  /** Room to write in, wherever no answers or analysis follow the questions. */
  answerSpace: boolean;
}

const printsSolutions = (options: Pick<DocumentOutputOptions, "answers" | "analysis">, present: Present) =>
  options.answers !== false && present.answers || options.analysis !== false && present.analysis;

/**
 * The choice an output dialog starts with, from the options last used or the paper as shown. `pairs`: whether this
 * output can bring the student's version with the teacher's, as a PDF or Word file can.
 */
export function initialOutputChoice(initial: DocumentOutputOptions, present: Present, pairs: boolean): OutputChoice {
  const version: OutputVersion | null = !(present.answers || present.analysis) ? null
    : initial.studentCopy && pairs ? "both"
      : initial.version ?? (printsSolutions(initial, present) ? "teacher" : "student");
  let answers = initial.answers !== false, analysis = initial.analysis !== false;
  // A teacher's paper prints answers or analysis: coming from the student's, it starts with both.
  if (version === "student" || version === null || !printsSolutions({ answers, analysis }, present)) answers = analysis = true;
  return {
    version, answers, analysis,
    placement: initial.solutionPlacement ?? "after-question",
    // The student's paper never has the notes; the teacher's starts with them unless left out of it.
    notes: initial.version === "student" || initial.notes !== false,
    answerSpace: version === "both" ? initial.studentAnswerSpace !== false
      // Left out where answers follow the questions; the student's paper still leaves room unless told not to.
      : version === "teacher" && !outputAnswerSpaceByDefault(present, initial) ? true
        : initial.answerSpace !== false
  };
}

/** Whether the teacher's paper of this choice still prints answers or analysis under or after the questions. */
export function outputChoicePrintsSolutions(choice: OutputChoice, present: Present) {
  return printsSolutions(choice, present);
}

/** Whether some paper of this choice has questions without answers or analysis under them, which room can go below. */
export function outputChoiceLeavesRoom(choice: OutputChoice, present: Present) {
  return choice.version !== "teacher" || outputAnswerSpaceByDefault(present, { answers: choice.answers, analysis: choice.analysis, solutionPlacement: choice.placement });
}

/** The options of the file or print the choice makes; with "both", the student's version is saved beside it. */
export function outputChoiceOptions(choice: OutputChoice, present: Present): DocumentOutputOptions {
  const { version, answers, analysis, placement: solutionPlacement, notes, answerSpace } = choice;
  if (!version) return { answers, analysis, solutionPlacement, answerSpace, notes };
  if (version === "student") return { version, answers: false, analysis: false, solutionPlacement, answerSpace, notes: false };
  const teacher = { version: "teacher" as const, answers, analysis, solutionPlacement, notes };
  // Answers or analysis under the questions take the place a student would write in.
  const room = answerSpace && outputAnswerSpaceByDefault(present, teacher);
  return { ...teacher, answerSpace: room, ...version === "both" ? { studentCopy: true, studentAnswerSpace: answerSpace } : {} };
}
