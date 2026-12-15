import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BALANCE_PROBLEM, conversionServiceProblem } from "../../../shared/conversion/failure";
import { cliErrorMessage } from "./agents";
import { askDoubao, DOUBAO_QUESTIONS_PER_HOUR, forgetDoubaoQuestions, keepDoubaoQuestions } from "./doubaoQuestions";

afterEach(() => forgetDoubaoQuestions());

describe("Doubao questions", () => {
  it("pauses once an hour's questions are asked, as a spent allowance, and goes on as they age", () => {
    const start = Date.parse("2026-12-15T10:00:00+08:00");
    for (let n = 0; n < DOUBAO_QUESTIONS_PER_HOUR; n++) expect(askDoubao(start + n * 1000)).toBeUndefined();
    const paused = askDoubao(start + 30 * 60_000)!;
    expect(paused).toContain("约 30 分钟后恢复");
    expect(cliErrorMessage("doubao-cli", paused)).toBe(paused);
    expect(conversionServiceProblem(paused)).toBe(BALANCE_PROBLEM);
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
