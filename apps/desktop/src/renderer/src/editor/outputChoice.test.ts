import { describe, expect, it } from "vitest";
import { changePaperView, chooseOutputVersion, initialOutputChoice, initialPaperView, outputChoiceOptions, outputChoiceVersion, paperViewFromOptions, paperViewOptions, revealPaperView } from "./outputChoice";

const both = { answers: true, analysis: true };
const none = { answers: false, analysis: false };

describe("the paper as shown, printed and exported", () => {
  it("opens as the teacher's paper with answers under the questions and no room before them", () => {
    const view = initialPaperView(both);
    expect(paperViewOptions(view, both)).toEqual({ version: "teacher", answers: true, analysis: true, solutionPlacement: "after-question", notes: true, answerSpace: false });
    // A paper without answers or analysis is one paper, printed to be written on.
    expect(paperViewOptions(initialPaperView(none), none)).toEqual({ answers: true, analysis: true, solutionPlacement: "after-question", answerSpace: true, notes: true });
  });

  it("shows the student's paper with room and without solutions or notes, and comes back to the teacher's as it was", () => {
    const teacher = changePaperView(initialPaperView(both), { analysis: false }, both);
    const student = changePaperView(teacher, { version: "student" }, both);
    expect(paperViewOptions(student, both)).toEqual({ version: "student", answers: false, analysis: false, solutionPlacement: "after-question", answerSpace: true, notes: false });
    const back = changePaperView(student, { version: "teacher" }, both);
    expect(paperViewOptions(back, both)).toMatchObject({ version: "teacher", answers: true, analysis: false, answerSpace: false });
  });

  it("keeps the room as set while the paper stays the kind it was", () => {
    const student = changePaperView(changePaperView(initialPaperView(both), { version: "student" }, both), { answerSpace: false }, both);
    expect(student.answerSpace).toBe(false);
    // Solutions collected at the end leave the questions their room.
    const end = changePaperView(initialPaperView(both), { placement: "end" }, both);
    expect(end.answerSpace).toBe(true);
    expect(changePaperView(end, { analysis: false }, both).answerSpace).toBe(true);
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

  it("shows the paper an output asks for, keeping the teacher's choices for coming back", () => {
    const teacher = changePaperView(initialPaperView(both), { notes: false }, both);
    const student = paperViewFromOptions(teacher, { answers: false, analysis: false, answerSpace: true }, both);
    expect(student).toMatchObject({ version: "student", answerSpace: true, notes: false });
    expect(paperViewFromOptions(teacher, { version: "teacher", answers: true, analysis: false, answerSpace: false }, both)).toMatchObject({ analysis: false, answerSpace: false });
  });
});

describe("output dialog choice", () => {
  it("starts from the paper as shown and puts it out as it shows", () => {
    const student = changePaperView(initialPaperView(both), { version: "student" }, both);
    const choice = initialOutputChoice(student, null, true);
    expect(outputChoiceVersion(choice, both)).toBe("student");
    expect(outputChoiceOptions(choice, both)).toEqual(paperViewOptions(student, both));
    expect(outputChoiceVersion(choice, none)).toBeNull();
  });

  it("puts out the teacher's paper with the student's beside it, each with its own room to write in", () => {
    const choice = chooseOutputVersion(initialOutputChoice(initialPaperView(both), null, true), "both", both);
    expect(choice.view.version).toBe("teacher");
    expect(outputChoiceOptions(choice, both)).toMatchObject({ version: "teacher", answers: true, answerSpace: false, studentCopy: true, studentAnswerSpace: true });
    expect(outputChoiceOptions({ ...choice, studentAnswerSpace: false }, both)).toMatchObject({ studentAnswerSpace: false });
  });

  it("starts with both versions again after both were put out, where a file can bring both", () => {
    const view = initialPaperView(both);
    expect(outputChoiceVersion(initialOutputChoice(view, { studentAnswerSpace: false }, true), both)).toBe("both");
    expect(initialOutputChoice(view, { studentAnswerSpace: false }, true).studentAnswerSpace).toBe(false);
    // Printing makes one paper.
    expect(outputChoiceVersion(initialOutputChoice(view, { studentAnswerSpace: true }, false), both)).toBe("teacher");
    // The student's paper shown: that is the paper going out.
    expect(outputChoiceVersion(initialOutputChoice(changePaperView(view, { version: "student" }, both), { studentAnswerSpace: true }, true), both)).toBe("student");
  });
});
