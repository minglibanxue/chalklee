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

  it("rejects empty, oversized and invalid conditions without evicting a saved search at the limit", async () => {
    const { lib } = await library();
    await expect(lib.save({ query: "  ", regexp: false })).rejects.toThrow("请先输入要查找的内容");
    await expect(lib.save({ query: "x".repeat(501), regexp: false })).rejects.toThrow("不超过 500");
    await expect(lib.save({ query: "(", regexp: true })).rejects.toThrow("写法有误");
    for (let index = 0; index < MAX_FIND_PRESETS; index++) await lib.save({ query: `词${index}`, regexp: false });
    await expect(lib.save({ query: "新词", regexp: false })).rejects.toThrow("请先删除");
    const items = await lib.list();
    expect(items).toHaveLength(MAX_FIND_PRESETS);
    const [first] = await lib.save({ query: "词0", regexp: false });
    expect(first.id).toBe(items.at(-1)!.id);
  });

  it("serializes overlapping edits from different windows and keeps them after reopening", async () => {
    const { file, lib } = await library();
    const [first] = await lib.save({ query: "【答案】", regexp: false });
    await Promise.all([
      lib.save({ query: "解析", regexp: false }),
      lib.remove(first.id),
      lib.save({ query: "题目", regexp: false })
    ]);
    expect((await lib.remove("missing")).map(item => item.query)).toEqual(["题目", "解析"]);
    expect(await new FindPresetLibrary(file).list()).toEqual(await lib.list());
  });

  it("leaves unreadable or newer files intact and recovers after a failed edit", async () => {
    const { file, lib } = await library();
    const [saved] = await lib.save({ query: "【答案】", regexp: false });
    const original = await readFile(file, "utf8");
    for (const data of ["{not json", JSON.stringify({ version: 2, presets: [saved] }), JSON.stringify({ version: 1, presets: [null] })]) {
      await writeFile(file, data);
      await expect(lib.remove(saved.id)).rejects.toThrow("原文件已保留");
      await expect(lib.save({ query: "新词", regexp: false })).rejects.toThrow("原文件已保留");
      expect(await readFile(file, "utf8")).toBe(data);
    }
    await writeFile(file, original);
    expect(await lib.list()).toEqual([saved]);
    expect(await lib.remove(saved.id)).toEqual([]);
  });
});
