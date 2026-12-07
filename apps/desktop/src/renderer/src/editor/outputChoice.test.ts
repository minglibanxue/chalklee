import { describe, expect, it } from "vitest";
import { initialOutputChoice, outputChoiceLeavesRoom, outputChoiceOptions } from "./outputChoice";

const both = { answers: true, analysis: true };

describe("output dialog choice", () => {
  it("starts from the paper as shown: the teacher's with answers under the questions, else the student's", () => {
    const teacher = initialOutputChoice({ answers: true, analysis: true, answerSpace: false, notes: true }, both, true);
    expect(teacher.version).toBe("teacher");
    expect(outputChoiceOptions(teacher, both)).toEqual({ version: "teacher", answers: true, analysis: true, solutionPlacement: "after-question", notes: true, answerSpace: false });
    const student = initialOutputChoice({ answers: false, analysis: false, answerSpace: true, notes: true }, both, true);
    expect(student.version).toBe("student");
    expect(outputChoiceOptions(student, both)).toEqual({ version: "student", answers: false, analysis: false, solutionPlacement: "after-question", answerSpace: true, notes: false });
  });

  it("puts out the teacher's paper with the student's beside it, each with its own room to write in", () => {
    const choice = { ...initialOutputChoice({ answers: true, analysis: true, answerSpace: false }, both, true), version: "both" as const };
    expect(outputChoiceOptions(choice, both)).toMatchObject({ version: "teacher", answers: true, answerSpace: false, studentCopy: true, studentAnswerSpace: true });
    expect(outputChoiceOptions({ ...choice, answerSpace: false }, both)).toMatchObject({ answerSpace: false, studentAnswerSpace: false });
    // Solutions collected at the end leave the teacher's questions room too.
    expect(outputChoiceOptions({ ...choice, placement: "end" }, both)).toMatchObject({ answerSpace: true, studentAnswerSpace: true });
  });

  it("offers room on the teacher's paper only where no solutions follow the questions", () => {
    const teacher = initialOutputChoice({ answers: true, analysis: true }, both, true);
    expect(outputChoiceLeavesRoom(teacher, both)).toBe(false);
    expect(outputChoiceLeavesRoom({ ...teacher, placement: "end" }, both)).toBe(true);
    expect(outputChoiceLeavesRoom({ ...teacher, version: "both" }, both)).toBe(true);
  });

  it("brings back the teacher's answers and notes after a student's paper was put out", () => {
    const student = initialOutputChoice({ answers: false, analysis: false, notes: true }, both, true);
    const again = initialOutputChoice(outputChoiceOptions(student, both), both, true);
    expect(again).toMatchObject({ version: "student", answers: true, analysis: true, notes: true, answerSpace: true });
    const pair = initialOutputChoice(outputChoiceOptions({ ...again, version: "both", answerSpace: false }, both), both, true);
    expect(pair).toMatchObject({ version: "both", answerSpace: false });
    // Printing makes one paper: the pair last exported prints as the teacher's.
    expect(initialOutputChoice(outputChoiceOptions({ ...again, version: "both" }, both), both, false).version).toBe("teacher");
  });

  it("has no versions for a document without answers or analysis", () => {
    const choice = initialOutputChoice({ answers: true, analysis: true, answerSpace: true, notes: false }, { answers: false, analysis: false }, true);
    expect(choice.version).toBeNull();
    expect(outputChoiceOptions(choice, { answers: false, analysis: false })).toEqual({ answers: true, analysis: true, solutionPlacement: "after-question", answerSpace: true, notes: false });
  });
});
