import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHALKLEE_BUILTIN_LAYOUTS } from "../../shared/document/layouts";
import { LayoutLibrary } from "./layouts";

let directory = "";
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

describe("the layout new documents start in", () => {
  it("is kept across restarts, follows a rename and is dropped with its layout", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "chalklee-layouts-"));
    const file = path.join(directory, "layouts.json");
    const library = new LayoutLibrary(file);
    expect(await library.defaultLayout()).toBeNull();
    const builtIn = CHALKLEE_BUILTIN_LAYOUTS[4];
    expect((await library.setDefault(builtIn.name))?.name).toBe(builtIn.name);
    expect((await new LayoutLibrary(file).defaultLayout())?.name).toBe(builtIn.name);

    await library.save({ ...builtIn, name: "我的讲义" });
    await library.setDefault("我的讲义");
    await library.rename("我的讲义", "初二讲义");
    expect((await new LayoutLibrary(file).defaultLayout())?.name).toBe("初二讲义");
    await library.delete("初二讲义");
    expect(await new LayoutLibrary(file).defaultLayout()).toBeNull();

    await expect(library.setDefault("没有这个")).rejects.toThrow("找不到");
    await library.setDefault(builtIn.name);
    await library.setDefault(null);
    expect(await new LayoutLibrary(file).defaultLayout()).toBeNull();
  });
});
