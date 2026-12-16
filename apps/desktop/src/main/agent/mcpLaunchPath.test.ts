import { mkdir, mkdtemp, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeConnectionPath } from "./mcpConnectionFile";
import { commandLineSafeLaunch, windowsAliasDirectory, windowsDirectoryLink, type WindowsPathAliases } from "./mcpLaunchPath";

const env = { ELECTRON_RUN_AS_NODE: "1" };
const installed = (directory: string, ...rest: string[]) => ({ command: `${directory}\\ChalkLee.exe`, args: [`${directory}\\resources\\mcp-bridge.mjs`, ...rest], env });
const alias = "C:\\Users\\t\\AppData\\Local\\ChalkLee\\App";

/** A Windows computer whose volumes keep the given 8.3 names; `linkable` says whether a junction can be made. */
function computer(shortNames: Record<string, string> = {}, linkable = true, aliasDirectory = alias) {
  const linked: string[] = [];
  const aliases: WindowsPathAliases = {
    shortPath: vi.fn(async (target: string) => shortNames[target] ?? target),
    link: vi.fn(async (target: string, at: string) => { if (linkable) linked.push(`${at} -> ${target}`); return linkable; }),
    aliasDirectory
  };
  return { aliases, linked };
}

describe("commandLineSafeLaunch", () => {
  it("keeps an installation whose path an unquoted command line can carry", async () => {
    const { aliases } = computer();
    const launch = installed("D:\\ChalkLee");
    expect(await commandLineSafeLaunch(launch, aliases)).toEqual({ launch, safe: true });
    expect(aliases.shortPath).not.toHaveBeenCalled();
  });

  it("uses the 8.3 name of a folder with a space, such as Program Files", async () => {
    const { aliases, linked } = computer({ "C:\\Program Files\\ChalkLee": "C:\\PROGRA~1\\ChalkLee" });
    const result = await commandLineSafeLaunch(installed("C:\\Program Files\\ChalkLee", "--connection", "D:\\data\\agent-connection.json"), aliases);
    expect(result).toEqual({ launch: installed("C:\\PROGRA~1\\ChalkLee", "--connection", "D:\\data\\agent-connection.json"), safe: true });
    expect(linked).toEqual([]);
  });

  it.each(["D:\\ChalkLee", "C:\\Program Files\\ChalkLee"])("passes a custom profile as one argument from %s", async directory => {
    const { aliases, linked } = computer({ "C:\\Program Files\\ChalkLee": "C:\\PROGRA~1\\ChalkLee" });
    const file = "C:\\Users\\Teacher's PC\\课程 (1) & 练习!\\agent-connection.json";
    const { launch, safe } = await commandLineSafeLaunch(installed(directory, "--connection", file), aliases);
    expect(safe).toBe(true);
    expect(launch.args[1]).toBe("--connection");
    expect(launch.args[2]).toMatch(/^base64url:[\w-]+$/);
    expect(decodeConnectionPath(launch.args[2])).toBe(file);
    expect(linked).toEqual([]);
  });

  it("rejects malformed encoded paths and keeps plain paths from earlier configurations", () => {
    const plain = "D:\\My Files\\agent-connection.json";
    expect(decodeConnectionPath(plain)).toBe(plain);
    expect(decodeConnectionPath("base64url:")).toBeUndefined();
    expect(decodeConnectionPath("base64url:Qzpc!")).toBeUndefined();
  });

  it("reports any remaining unsafe argument without linking an already usable app folder", async () => {
    const { aliases } = computer();
    const launch = installed("D:\\ChalkLee", "--other", "two words");
    expect(await commandLineSafeLaunch(launch, aliases)).toEqual({ launch, safe: false });
    expect(aliases.link).not.toHaveBeenCalled();
  });

  it("reaches a folder on a volume without short names through a junction", async () => {
    const { aliases, linked } = computer();
    expect(await commandLineSafeLaunch(installed("E:\\新建文件夹 (4)\\ChalkLee"), aliases)).toEqual({ launch: installed(alias), safe: true });
    expect(linked).toEqual([`${alias} -> E:\\新建文件夹 (4)\\ChalkLee`]);
  });

  it("reaches the junction by its 8.3 name when the user folder has a space", async () => {
    const spaced = "C:\\Users\\Li Lei's PC\\AppData\\Local\\ChalkLee\\App";
    const short = "C:\\Users\\LILEIS~1\\AppData\\Local\\ChalkLee\\App";
    const { aliases } = computer({ [spaced]: short }, true, spaced);
    expect(await commandLineSafeLaunch(installed("E:\\新建文件夹 (4)\\ChalkLee"), aliases)).toEqual({ launch: installed(short), safe: true });
  });

  it("reports the installation when no path without spaces reaches it", async () => {
    const { aliases } = computer({}, false);
    const launch = installed("E:\\新建文件夹 (4)\\ChalkLee");
    expect(await commandLineSafeLaunch(launch, aliases)).toEqual({ launch, safe: false });
  });

  it("leaves a development build, whose bridge is outside Electron's folder, as it is", async () => {
    const { aliases } = computer();
    const launch = { command: "C:\\My Code\\node_modules\\electron\\dist\\electron.exe", args: ["C:\\My Code\\apps\\desktop\\out\\main\\mcp-bridge.js"], env };
    expect(await commandLineSafeLaunch(launch, aliases)).toEqual({ launch, safe: false });
    expect(aliases.link).not.toHaveBeenCalled();
  });
});

describe("windowsAliasDirectory", () => {
  it("uses local app data, or the user folder when LOCALAPPDATA is missing", () => {
    expect(windowsAliasDirectory({ LOCALAPPDATA: "C:\\Users\\t\\AppData\\Local" }, "C:\\Users\\t")).toBe(alias);
    expect(windowsAliasDirectory({}, "C:\\Users\\t")).toBe(alias);
  });
});

describe("windowsDirectoryLink", () => {
  let directory = "";
  afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

  it("links, keeps a link that already leads to the app, and moves one that leads to an old installation", async () => {
    directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-alias-")));
    const app = path.join(directory, "app one"), old = path.join(directory, "old"), at = path.join(directory, "local", "ChalkLee", "App");
    await mkdir(app); await mkdir(old);
    await writeFile(path.join(app, "ChalkLee.exe"), "");
    expect(await windowsDirectoryLink(app, at)).toBe(true);
    expect(await realpath(path.join(at, "ChalkLee.exe"))).toBe(path.join(app, "ChalkLee.exe"));
    expect(await windowsDirectoryLink(app, at)).toBe(true);
    await rm(at); await symlink(old, at);
    expect(await windowsDirectoryLink(app, at)).toBe(true);
    expect(await readlink(at)).toBe(app);
  });

  it("leaves a real folder in the way untouched", async () => {
    directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "chalklee-alias-")));
    const app = path.join(directory, "ChalkLee"), at = path.join(directory, "local", "App");
    await mkdir(app); await mkdir(at, { recursive: true });
    await writeFile(path.join(at, "keep.txt"), "teacher's file");
    expect(await windowsDirectoryLink(app, at)).toBe(false);
    expect(await realpath(path.join(at, "keep.txt"))).toBe(path.join(at, "keep.txt"));
  });
});
