import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { readQuestionCache, writeQuestionCache } from "./cacheFile";

it("keeps the previous cache if a paper fails to serialize and rejects a truncated snapshot", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "chalklee-cache-"));
  const file = path.join(directory, "index.json");
  try {
    const papers = [{ title: "卷一\n续行" }, { title: "卷二" }];
    await writeQuestionCache(file, { version: 1 }, papers);
    const saved = await readFile(file, "utf8");
    expect(JSON.parse(saved)).toEqual({ version: 1, documents: papers });
    function* interrupted() { yield papers[0]; throw new Error("interrupted"); }
    await expect(writeQuestionCache(file, { version: 1 }, interrupted())).rejects.toThrow("interrupted");
    async function* delayed() {
      yield papers[0];
      expect(await readFile(file, "utf8")).toBe(saved);
      throw new Error("interrupted after waiting");
    }
    await expect(writeQuestionCache(file, { version: 2 }, delayed())).rejects.toThrow("interrupted after waiting");
    expect(await readFile(file, "utf8")).toBe(saved);
    expect(await readdir(directory)).toEqual(["index.json"]);
    await writeFile(file, saved.slice(0, -2));
    await expect(readQuestionCache(file, () => true, () => {})).rejects.toThrow("Incomplete");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
