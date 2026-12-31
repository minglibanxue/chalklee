import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { it, expect } from "vitest";
import { canRestartWindowsUpdate, cleanWindowsUpgradeFiles } from "./windowsUpgrade";

it("removes retired images but preserves recovery files, documents and linked folders", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "chalklee-upgrade-"));
  const stage = (name: string) => path.join(root, name + ".tmp.chalklee-update");
  try {
    for (const name of ["done", "failed", "extra", "linked"]) {
      if (name !== "failed") await mkdir(path.join(stage(name), "installed"), { recursive: true });
      if (name === "linked") continue;
      await mkdir(path.join(stage(name), "old"), { recursive: true });
      await writeFile(path.join(stage(name), "old", "ChalkLee.exe"), "old");
    }
    await writeFile(path.join(root, "ChalkLee.exe"), "new");
    await writeFile(path.join(stage("extra"), "old", "lesson.chalklee"), "lesson");
    await symlink(path.join(stage("failed"), "old"), path.join(stage("linked"), "old"), "junction");

    await cleanWindowsUpgradeFiles(root);

    expect(await readdir(root)).not.toContain(path.basename(stage("done")));
    expect(await readFile(path.join(root, "ChalkLee.exe"), "utf8")).toBe("new");
    expect(await readFile(path.join(stage("failed"), "old", "ChalkLee.exe"), "utf8")).toBe("old");
    expect(await readFile(path.join(stage("extra"), "old", "lesson.chalklee"), "utf8")).toBe("lesson");
  } finally { await rm(root, { recursive: true, force: true }); }
});

it("only restarts a single registered per-user installation in its own folder", async () => {
  const exe = "C:\\Users\\张老师\\教学 资料\\ChalkLee\\ChalkLee.exe";
  const folder = path.win32.dirname(exe);
  const check = (user: string, machine: string | undefined) =>
    canRestartWindowsUpdate(exe, async () => machine === undefined ? undefined : { user, machine });
  expect(await check(folder.toLowerCase(), "")).toBe(true);
  expect(await check(folder, "C:\\Program Files\\ChalkLee")).toBe(false);
  expect(await check(folder, undefined)).toBe(false);
  expect(await check("C:\\Other", "")).toBe(false);
  expect(await check("", folder)).toBe(false);
});
