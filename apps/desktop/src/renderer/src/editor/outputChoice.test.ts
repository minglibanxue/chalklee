import { describe, expect, it } from "vitest";
import { paperVersionOptions } from "../../../shared/document/output";
import { changePaperView, chooseOutputVersion, initialOutputChoice, initialPaperView, outputChoiceOptions, outputChoiceVersion, paperViewDetailsCustomized, paperViewFromOptions, paperViewOffersAnswerSpace, paperViewOptions, revealPaperView } from "./outputChoice";

const both = { answers: true, analysis: true };
const none = { answers: false, analysis: false };

describe("the paper as shown, printed and exported", () => {
  it("opens as the teacher's paper with answers under the questions and no room before them", () => {
    const view = initialPaperView(both);
    expect(paperViewOptions(view, both)).toEqual({ version: "teacher", answers: true, analysis: true, solutionPlacement: "after-question", notes: true, aiMarks: true, answerSpace: false });
    // A paper without answers or analysis is one paper, printed to be written on.
    expect(paperViewOptions(initialPaperView(none), none)).toEqual({ answers: true, analysis: true, solutionPlacement: "after-question", answerSpace: true, notes: true });
  });

  it("prints the version checked by AI on both a new tab and an existing teacher paper", () => {
    const present = { ...both, notes: true };
    const teacher = changePaperView(initialPaperView(present), { analysis: false, placement: "end", studentAnswerSpace: false }, present);
    const request = paperVersionOptions("student");
    const changed = paperViewFromOptions(teacher, request, present);
    for (const shown of [changed, initialPaperView(present, request)]) {
      expect(outputChoiceOptions(initialOutputChoice(shown, false, false), present)).toMatchObject(request);
    }
    expect(changePaperView(changed, { version: "teacher" }, present)).toMatchObject({ analysis: false, placement: "end" });
  });

  it("shows the student's paper with room and without solutions or notes, and keeps each version's room independent", () => {
    const teacher = changePaperView(initialPaperView(both), { analysis: false }, both);
    const student = changePaperView(teacher, { version: "student" }, both);
    expect(paperViewOptions(student, both)).toEqual({ version: "student", answers: false, analysis: false, solutionPlacement: "after-question", answerSpace: true, notes: false });
    const studentNoRoom = changePaperView(student, { studentAnswerSpace: false }, both);
    const back = changePaperView(studentNoRoom, { version: "teacher" }, both);
    expect(paperViewOptions(back, both)).toMatchObject({ version: "teacher", answers: true, analysis: false, answerSpace: false });
    // Returning to the student's paper keeps its room off as configured.
    expect(paperViewOptions(changePaperView(back, { version: "student" }, both), both)).toMatchObject({ version: "student", answerSpace: false });
  });

  it("keeps the teacher's hidden room when collecting solutions and allows it to be turned on", () => {
    const student = changePaperView(changePaperView(initialPaperView(both), { version: "student" }, both), { studentAnswerSpace: false }, both);
    expect(student.studentAnswerSpace).toBe(false);
    const end = changePaperView(initialPaperView(both), { placement: "end" }, both);
    expect(end.answerSpace).toBe(false);
    const withRoom = changePaperView(end, { answerSpace: true }, both);
    expect(changePaperView(withRoom, { analysis: false }, both).answerSpace).toBe(true);
  });

  it("uses the subquestion override only under questions and resumes the saved placement when reselected", () => {
    const present = { ...both, subquestionSolutions: "each" as const };
    const view = changePaperView(initialPaperView(present), { subquestionSolutions: "together" }, present);
    expect(paperViewDetailsCustomized(view, present, false, false)).toBe(true);
    const output = paperViewOptions(view, present);
    expect(output.subquestionSolutions).toBe("together");
    expect(initialPaperView(present, output)).toEqual(view);
    const end = changePaperView(view, { placement: "end", solutionColumns: 3 }, present);
    expect(paperViewOptions(end, present)).not.toHaveProperty("subquestionSolutions");
    const student = paperViewFromOptions(end, paperVersionOptions("student"), present);
    expect(paperViewOptions(student, present)).not.toHaveProperty("subquestionSolutions");
    const back = changePaperView(student, { version: "teacher", placement: "after-question" }, present);
    expect(paperViewOptions(back, present)).toEqual(output);
    expect(paperViewOptions(back, both)).not.toHaveProperty("subquestionSolutions");
    const reset = changePaperView(back, { subquestionSolutions: "each" }, present);
    expect(paperViewOptions(reset, present)).not.toHaveProperty("subquestionSolutions");
    expect(paperViewDetailsCustomized(reset, present, false, false)).toBe(false);
  });

  it("remembers the column count for the teacher without putting it on the student copy", () => {
    const teacher = changePaperView(initialPaperView(both), { placement: "end", solutionColumns: 3 }, both);
    expect(paperViewDetailsCustomized(teacher, both, false, false)).toBe(true);
    const inline = changePaperView(teacher, { placement: "after-question" }, both);
    expect(paperViewOptions(inline, both)).not.toHaveProperty("solutionColumns");
    expect(paperViewDetailsCustomized(inline, both, false, false)).toBe(false);
    const student = changePaperView(inline, { version: "student" }, both);
    expect(paperViewOptions(student, both)).not.toHaveProperty("solutionColumns");
    const back = changePaperView(student, { version: "teacher", placement: "end" }, both);
    const output = paperViewOptions(back, both);
    expect(output).toMatchObject({ solutionColumns: 3, solutionPlacement: "end" });
    expect(initialPaperView(both, output)).toEqual(back);
  });

  it("never leaves the teacher's paper without both answers and analysis", () => {
    const view = changePaperView(initialPaperView(both), { answers: false }, both);
    expect(changePaperView(view, { analysis: false }, both)).toBe(view);
    // Only answers written: the answers are the last.
    const answers = { answers: true, analysis: false };
    const only = initialPaperView(answers);
    expect(changePaperView(only, { answers: false }, answers)).toBe(only);
  });

  it("shows a solution or note being written, on the teacher's paper under its question", () => {
    const student = changePaperView(initialPaperView(both), { version: "student" }, both);
    expect(revealPaperView(student, "analysis", both)).toMatchObject({ version: "teacher", analysis: true, answerSpace: false });
    const end = changePaperView(initialPaperView(both), { placement: "end" }, both);
    expect(revealPaperView(end, "answers", both)).toMatchObject({ placement: "after-question" });
    expect(revealPaperView(student, "notes", both)).toMatchObject({ version: "teacher", notes: true });
  });

  it("shows the paper an output asks for, keeping the other version's choices for coming back", () => {
    const teacher = changePaperView(initialPaperView(both), { notes: false }, both);
    const student = paperViewFromOptions(teacher, { answers: false, analysis: false, answerSpace: true }, both);
    expect(student).toMatchObject({ version: "student", studentAnswerSpace: true, notes: false });
    expect(paperViewFromOptions(teacher, { version: "teacher", answers: true, analysis: false, answerSpace: false }, both)).toMatchObject({ analysis: false, answerSpace: false });
  });

  it("puts out the teacher's paper without the “（AI）” marks once they are switched off, until switched on again", () => {
    const ai = { ...both, aiMarks: true };
    const unmarked = changePaperView(initialPaperView(ai), { aiMarks: false }, ai);
    expect(paperViewOptions(unmarked, ai)).toMatchObject({ version: "teacher", aiMarks: false });
    expect(paperViewDetailsCustomized(unmarked, ai, false, false)).toBe(true);
    // The student's paper has no answers to mark, and coming back keeps the choice; so does an output that does not say.
    const student = changePaperView(unmarked, { version: "student" }, ai);
    expect(paperViewOptions(student, ai)).not.toHaveProperty("aiMarks");
    expect(changePaperView(student, { version: "teacher" }, ai).aiMarks).toBe(false);
    expect(paperViewFromOptions(unmarked, { version: "teacher", answers: true, analysis: true }, ai).aiMarks).toBe(false);
  });
});

describe("output dialog choice", () => {
  it("starts from the paper as shown and puts it out as it shows", () => {
    const student = changePaperView(initialPaperView(both), { version: "student" }, both);
    const choice = initialOutputChoice(student, false, true);
    expect(outputChoiceVersion(choice, both)).toBe("student");
    expect(outputChoiceOptions(choice, both)).toEqual(paperViewOptions(student, both));
    expect(outputChoiceVersion(choice, none)).toBeNull();
  });

  it("puts out the teacher's paper with the student's beside it, sharing the paper's student room setting", () => {
    const choice = chooseOutputVersion(initialOutputChoice(initialPaperView(both), false, true), "both", both);
    expect(choice.view.version).toBe("teacher");
    expect(outputChoiceOptions(choice, both)).toMatchObject({ version: "teacher", answers: true, answerSpace: false, studentCopy: true, studentAnswerSpace: true });
    const withoutStudentRoom = { ...choice, view: changePaperView(choice.view, { studentAnswerSpace: false }, both) };
    expect(outputChoiceOptions(withoutStudentRoom, both)).toMatchObject({ studentAnswerSpace: false });
  });

  it("starts with both versions again after both were put out, where a file can bring both", () => {
    const view = changePaperView(initialPaperView(both), { studentAnswerSpace: false }, both);
    expect(outputChoiceVersion(initialOutputChoice(view, true, true), both)).toBe("both");
    expect(initialOutputChoice(view, true, true).view.studentAnswerSpace).toBe(false);
    // Printing makes one paper.
    expect(outputChoiceVersion(initialOutputChoice(view, true, false), both)).toBe("teacher");
    // The student's paper shown: that is the paper going out.
    expect(outputChoiceVersion(initialOutputChoice(changePaperView(view, { version: "student" }, both), true, true), both)).toBe("student");
  });

  it("only offers 留白 under the teacher's paper when solutions are at the end or the document has its own", () => {
    const teacher = initialPaperView(both);
    expect(paperViewOffersAnswerSpace(teacher, both, false)).toBe(false);
    expect(paperViewOffersAnswerSpace(teacher, both, true)).toBe(true);
    expect(paperViewOffersAnswerSpace(changePaperView(teacher, { placement: "end" }, both), both, false)).toBe(true);
    expect(paperViewOffersAnswerSpace(changePaperView(teacher, { version: "student" }, both), both, false)).toBe(true);
    expect(paperViewOffersAnswerSpace(initialPaperView(none), none, false)).toBe(true);
  });

  it("marks the details button customized when the active version differs from its default", () => {
    const teacher = initialPaperView(both);
    expect(paperViewDetailsCustomized(teacher, both, true, false)).toBe(false);
    expect(paperViewDetailsCustomized(changePaperView(teacher, { placement: "end" }, both), both, false, false)).toBe(true);
    expect(paperViewDetailsCustomized(changePaperView(teacher, { analysis: false }, both), both, false, false)).toBe(true);
    expect(paperViewDetailsCustomized(changePaperView(teacher, { notes: false }, both), both, true, false)).toBe(true);
    expect(paperViewDetailsCustomized(changePaperView(teacher, { answerSpace: true }, both), both, false, true)).toBe(true);
    const student = changePaperView(teacher, { version: "student" }, both);
    expect(paperViewDetailsCustomized(student, both, true, true)).toBe(false);
    expect(paperViewDetailsCustomized(changePaperView(student, { studentAnswerSpace: false }, both), both, true, true)).toBe(true);
  });

  it("also separates teacher and student versions when a paper has only teacher notes (no answers or analysis)", () => {
    const notesOnly = { answers: false, analysis: false, notes: true };
    const teacher = initialPaperView(notesOnly);
    expect(paperViewOptions(teacher, notesOnly)).toMatchObject({ version: "teacher", notes: true, answerSpace: true });
    // Notes are the only teacher-only content, so they stay on in the teacher version.
    expect(changePaperView(teacher, { notes: false }, notesOnly)).toBe(teacher);
    const student = changePaperView(teacher, { version: "student" }, notesOnly);
    expect(paperViewOptions(student, notesOnly)).toMatchObject({ version: "student", notes: false, answerSpace: true });
    expect(outputChoiceVersion(initialOutputChoice(teacher, false, true), notesOnly)).toBe("teacher");
    expect(outputChoiceOptions(chooseOutputVersion(initialOutputChoice(teacher, false, true), "both", notesOnly), notesOnly))
      .toMatchObject({ version: "teacher", notes: true, studentCopy: true, studentAnswerSpace: true });
    expect(paperViewDetailsCustomized(teacher, notesOnly, true, false)).toBe(false);
    expect(paperViewDetailsCustomized(changePaperView(teacher, { answerSpace: false }, notesOnly), notesOnly, true, false)).toBe(true);
  });
});
