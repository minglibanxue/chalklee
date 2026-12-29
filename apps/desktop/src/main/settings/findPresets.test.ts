import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_FIND_PRESETS } from "../../shared/settings/findPresets";
import { FindPresetLibrary } from "./findPresets";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

async function library(now = () => new Date("2026-12-27T10:00:00.000Z")) {
  directory = await mkdtemp(path.join(tmpdir(), "chalklee-find-presets-"));
  return { file: path.join(directory, "find-presets.json"), lib: new FindPresetLibrary(path.join(directory, "find-presets.json"), now) };
}

describe("常用搜索", () => {
  it("saves a condition, keeps the latest first, and moves a repeated one up instead of doubling it", async () => {
    const { file, lib } = await library();
    await lib.save({ query: "故选", regexp: false });
    await lib.save({ query: "^第\\d+章", regexp: true });
    expect((await lib.list()).map(item => [item.query, item.regexp])).toEqual([["^第\\d+章", true], ["故选", false]]);
    // 同样的词，正则开关不同，是两条不同的条件。
    await lib.save({ query: "故选", regexp: true });
    await lib.save({ query: "故选", regexp: false });
    const items = await lib.list();
    expect(items.map(item => [item.query, item.regexp])).toEqual([["故选", false], ["故选", true], ["^第\\d+章", true]]);
    expect(items[0].savedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(JSON.parse(await readFile(file, "utf8")).presets).toHaveLength(3);
  });

  it("refuses an empty condition and caps the list, dropping the oldest", async () => {
    const { lib } = await library();
    await expect(lib.save({ query: "  ", regexp: false })).rejects.toThrow("请先输入要查找的内容");
    await expect(lib.save({ query: "x".repeat(501), regexp: false })).rejects.toThrow("不超过 500");
    for (let index = 0; index < MAX_FIND_PRESETS + 3; index++) await lib.save({ query: `词${index}`, regexp: false });
    const items = await lib.list();
    expect(items).toHaveLength(MAX_FIND_PRESETS);
    expect(items[0].query).toBe(`词${MAX_FIND_PRESETS + 2}`);
    expect(items.some(item => item.query === "词0")).toBe(false);
  });

  it("removes one by id and reads a damaged file as none", async () => {
    const { file, lib } = await library();
    await lib.save({ query: "【答案】", regexp: false });
    const [saved] = await lib.list();
    expect(await lib.remove("missing")).toHaveLength(1);
    expect(await lib.remove(saved.id)).toEqual([]);
    await writeFile(file, "{not json", "utf8");
    expect(await new FindPresetLibrary(file).list()).toEqual([]);
    await writeFile(file, JSON.stringify({ version: 1, presets: [{ id: "a", query: "", regexp: false, savedAt: "x" }, saved] }), "utf8");
    expect((await new FindPresetLibrary(file).list()).map(item => item.id)).toEqual([saved.id]);
  });
});