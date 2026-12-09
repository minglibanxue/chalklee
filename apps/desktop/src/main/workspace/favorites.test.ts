import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dropFavorites, listFavorites, relocateFavorites, setFavorites } from "./favorites";

let root = "";
afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); root = ""; });

async function workspace() {
  root = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-favorites-")));
  return (...parts: string[]) => path.join(root, ...parts);
}

describe("favorites kept with the workspace", () => {
  it("keeps them with the workspace, relative to it", async () => {
    const at = await workspace();
    expect(await listFavorites(root)).toEqual([]);
    await setFavorites(root, [at("七上", "Unit 3")], true);
    await setFavorites(root, [at("教学计划.chalklee"), at("七上", "Unit 3")], true);
    expect(await listFavorites(root)).toEqual([at("七上", "Unit 3"), at("教学计划.chalklee")]);
    // Stored with the workspace, so another computer opening the same folder finds them.
    expect(JSON.parse(await readFile(at(".chalklee", "favorites.json"), "utf8"))).toEqual({ paths: ["七上/Unit 3", "教学计划.chalklee"] });

    expect(await setFavorites(root, [at("七上", "Unit 3")], false)).toEqual([at("教学计划.chalklee")]);
  });

  it("follows a favorite, or the folder it is in, renamed or moved in the app, and drops what went to the trash", async () => {
    const at = await workspace();
    await setFavorites(root, [at("七上", "Unit 3"), at("七上", "Unit 3", "练习.chalklee"), at("七上一", "讲义"), at("八上")], true);
    await relocateFavorites(root, at("七上"), at("2026秋", "七上"));
    expect(await listFavorites(root)).toEqual([at("2026秋", "七上", "Unit 3"), at("2026秋", "七上", "Unit 3", "练习.chalklee"), at("七上一", "讲义"), at("八上")]);
    await relocateFavorites(root, at("2026秋", "七上", "Unit 3", "练习.chalklee"), at("2026秋", "七上", "Unit 3", "随堂练习.chalklee"));
    expect((await listFavorites(root))[1]).toBe(at("2026秋", "七上", "Unit 3", "随堂练习.chalklee"));

    await dropFavorites(root, at("2026秋"));
    expect(await listFavorites(root)).toEqual([at("七上一", "讲义"), at("八上")]);
  });

  it("keeps out the workspace itself, its own storage and places outside it, and survives a damaged list", async () => {
    const at = await workspace();
    expect(await setFavorites(root, [root, at(".chalklee", "history"), path.join(root, "..", "别处"), at("数学")], true)).toEqual([at("数学")]);
    await mkdir(at(".chalklee"), { recursive: true });
    await writeFile(at(".chalklee", "favorites.json"), JSON.stringify({ paths: ["../别处", ".chalklee/history", "数学", 3, "数学", "a/./b"] }));
    expect(await listFavorites(root)).toEqual([at("数学")]);
    await writeFile(at(".chalklee", "favorites.json"), "{");
    expect(await listFavorites(root)).toEqual([]);
  });

  it("applies quick changes one after another without losing any", async () => {
    const at = await workspace();
    await Promise.all(["一", "二", "三", "四", "五"].map(name => setFavorites(root, [at(name)], true)));
    expect(await listFavorites(root)).toEqual(["一", "二", "三", "四", "五"].map(name => at(name)));
  });
});
