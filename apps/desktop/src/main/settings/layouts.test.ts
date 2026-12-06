import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../shared/document/layouts";
import { LayoutLibrary } from "./layouts";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

describe("the teacher's templates", () => {
  it("still reads a file that named a template for new documents, and drops that name when it next writes", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "chalklee-layouts-"));
    const file = path.join(directory, "layouts.json");
    const mine = { ...CHALKLEE_BUILTIN_LAYOUTS[4], name: "我的讲义" };
    await writeFile(file, JSON.stringify({ version: 1, layouts: [mine], defaultName: "我的讲义" }));
    const library = new LayoutLibrary(file);
    expect((await library.saved()).map(layout => layout.name)).toEqual(["我的讲义"]);
    await library.rename("我的讲义", "初二讲义");
    const stored = JSON.parse(await readFile(file, "utf8"));
    expect(stored.layouts.map((layout: { name: string }) => layout.name)).toEqual(["初二讲义"]);
    expect(stored).not.toHaveProperty("defaultName");
  });

  it("keeps 无 and the plain look's former name 标准 for the app", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "chalklee-layouts-"));
    const library = new LayoutLibrary(path.join(directory, "layouts.json"));
    for (const name of ["无", "标准"]) await expect(library.save({ name })).rejects.toThrow("内置模板的名称");
    await library.save({ name: "我的讲义" });
    await expect(library.rename("我的讲义", "标准")).rejects.toThrow("内置模板的名称");
  });

  it("saves valid boxKeywords and rejects invalid ones", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "chalklee-layouts-"));
    const library = new LayoutLibrary(path.join(directory, "layouts.json"));
    const base = CHALKLEE_BUILTIN_LAYOUTS[3];
    await library.save({ ...base, name: "物理讲义", boxKeywords: { "box.note": ["易错", "陷阱"], "box.method": [] } });
    expect((await library.saved())[0].boxKeywords).toEqual({ "box.note": ["易错", "陷阱"], "box.method": [] });
    await expect(library.save({ ...base, name: "坏模板", boxKeywords: { "box.missing": ["词"] } })).rejects.toThrow("无法保存");
  });
});
