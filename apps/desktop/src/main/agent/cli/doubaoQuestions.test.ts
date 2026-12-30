import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BALANCE_PROBLEM, conversionServiceProblem, conversionServiceReason } from "../../../shared/conversion/failure";
import { cliErrorMessage } from "./agents";
import { askDoubao, DOUBAO_QUESTIONS_PER_HOUR, forgetDoubaoQuestions, keepDoubaoQuestions } from "./doubaoQuestions";

afterEach(() => forgetDoubaoQuestions());

describe("Doubao questions", () => {
  it("identifies the app's hourly limit and resumes as questions age", () => {
    const start = new Date(2026, 11, 15, 10, 0).getTime();
    for (let n = 0; n < DOUBAO_QUESTIONS_PER_HOUR; n++) expect(askDoubao(start + n * 1000)).toBeUndefined();
    const paused = askDoubao(start + 30 * 60_000)!;
    expect(paused).toContain("预计 11:00 恢复");
    expect(cliErrorMessage("doubao-cli", paused)).toBe(paused);
    expect(conversionServiceProblem(paused)).not.toBe(BALANCE_PROBLEM);
    expect(conversionServiceReason(paused)).toMatch(/ChalkLee.*豆包 CLI.*100 次.*预计 11:00 恢复/);
    expect(paused).not.toMatch(/额度|余额/);
    // The first question is an hour old.
    expect(askDoubao(start + 60 * 60_000)).toBeUndefined();
    expect(askDoubao(start + 60 * 60_000 + 500)).toBeDefined();
  });

  it("keeps the count for the next start of the app", async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), "chalklee-doubao-questions-"));
    try {
      const file = path.join(folder, "questions.json");
      keepDoubaoQuestions(file);
      const now = Date.now();
      for (let n = 0; n < DOUBAO_QUESTIONS_PER_HOUR; n++) askDoubao(now);
      await expect.poll(async () => JSON.parse(await readFile(file, "utf8")).length).toBe(DOUBAO_QUESTIONS_PER_HOUR);
      forgetDoubaoQuestions();
      keepDoubaoQuestions(file);
      expect(askDoubao(now + 1000)).toBeDefined();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
