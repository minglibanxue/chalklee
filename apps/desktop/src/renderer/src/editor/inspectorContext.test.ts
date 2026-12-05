import { describe, expect, it } from "vitest";
import { activeChalkLeeInspectorTarget, chalkLeeSelectionMade, updateChalkLeeInspectorTarget, type ChalkLeeInspectorTarget } from "./inspectorContext";

const target: ChalkLeeInspectorTarget = {
  owner: {} as HTMLElement, filePath: "/lesson.chalklee", questionId: "q1", questionLabel: "第 1 题",
  page: { size: "A4", orientation: "portrait", marginsPt: { top: 36, right: 36, bottom: 36, left: 36 }, background: { type: "solid", color: "#ffffff" }, printBackground: false },
  paper: { year: null, grade: null, note: null }, paperLead: "七年级期中考试"
};

describe("contextual inspector state", () => {
  it("isolates properties from inactive files and non-ChalkLee previews", () => {
    expect(activeChalkLeeInspectorTarget(target, target.filePath, "chalklee")).toBe(target);
    expect(activeChalkLeeInspectorTarget(target, "/another.chalklee", "chalklee")).toBeNull();
    expect(activeChalkLeeInspectorTarget(target, target.filePath, "pdf")).toBeNull();
    expect(activeChalkLeeInspectorTarget(target)).toBeNull();
    expect(activeChalkLeeInspectorTarget(null, target.filePath, "chalklee")).toBeNull();
  });

  it("does not republish an unchanged question on every keystroke", () => {
    expect(updateChalkLeeInspectorTarget(target, { ...target })).toBe(target);
    for (const patch of [{ owner: {} as HTMLElement }, { filePath: "/another.chalklee" }, { questionId: "q2" }, { questionLabel: "第 21 题" }, { page: { ...target.page, printBackground: true } }, { paper: { year: 2024, grade: null, note: null } }, { paperLead: "八年级期中考试" }]) {
      const next = { ...target, ...patch };
      expect(updateChalkLeeInspectorTarget(target, next)).toBe(next);
    }
  });

  it("clears the question on leaving it, without losing the active editor", () => {
    const body = { ...target, questionId: null, questionLabel: null };
    expect(updateChalkLeeInspectorTarget(target, body)).toBe(body);
    expect(activeChalkLeeInspectorTarget(body, body.filePath, "chalklee")).toBe(body);
    expect(updateChalkLeeInspectorTarget(body, { ...body })).toBe(body);
    expect(body.page).toBe(target.page);
  });

  it("tells a selection on the paper from the editor's first target and renumbering", () => {
    const shown = { ...target, subject: { kind: "question" as const, id: "q1", label: "1" } };
    const body = { ...shown, questionId: null, questionLabel: null };
    expect(chalkLeeSelectionMade(null, shown)).toBe(false);
    expect(chalkLeeSelectionMade({ ...shown, owner: {} as HTMLElement }, shown)).toBe(false);
    expect(chalkLeeSelectionMade(shown, body)).toBe(false);
    expect(chalkLeeSelectionMade(body, shown)).toBe(true);
    expect(chalkLeeSelectionMade(shown, { ...shown, subject: { ...shown.subject, label: "2" } })).toBe(false);
    expect(chalkLeeSelectionMade(shown, { ...shown, questionId: "q2", subject: { kind: "question", id: "q2", label: "2" } })).toBe(true);
    expect(chalkLeeSelectionMade(body, { ...body, subject: { kind: "box", id: "b1" } })).toBe(true);
    const header = { ...body, subject: { kind: "paperElement" as const, element: "header" as const } };
    expect(chalkLeeSelectionMade(header, { ...header })).toBe(false);
    expect(chalkLeeSelectionMade(header, { ...header, subject: { kind: "paperElement", element: "footer" } })).toBe(true);
    expect(chalkLeeSelectionMade(shown, { ...body, subject: null })).toBe(false);
  });
});
