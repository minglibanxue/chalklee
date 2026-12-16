import { execFile } from "node:child_process";
import { lstat, mkdir, realpath, symlink, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { McpLaunchConfig } from "../../shared/settings/app";
import { encodeConnectionPath } from "./mcpConnectionFile";

/**
 * Characters a Windows agent app can lose when it joins the command and its arguments into one line without quotes,
 * or runs that line through cmd.exe or PowerShell: whitespace splits a path, the rest is cmd or PowerShell syntax.
 */
const COMMAND_LINE_UNSAFE = /[\s"'`&|<>^()%!;,=$[\]{}]/u;
export const commandLineSafe = (value: string) => !COMMAND_LINE_UNSAFE.test(value);

export interface WindowsPathAliases {
  /** The 8.3 form of an existing path, or null where its volume keeps no short names. */
  shortPath(target: string): Promise<string | null>;
  /** Makes `alias` lead to the folder `target`; false when it cannot. */
  link(target: string, alias: string): Promise<boolean>;
  /** Where `link` may put the alias. */
  aliasDirectory: string;
}

/**
 * Some Windows agent apps (豆包工作) start the bridge from one unquoted command line, so an app installed under
 * “C:\Program Files”, “E:\新建文件夹 (4)” or a user folder with a space in its name never starts. Reaches the same app
 * folder by a path without such characters: the folder's 8.3 name, or a directory junction in the user's local app data,
 * itself by its 8.3 name when the user folder needs one. Check every argument, including a custom connection path.
 */
export async function commandLineSafeLaunch(launch: McpLaunchConfig, aliases: WindowsPathAliases): Promise<{ launch: McpLaunchConfig; safe: boolean }> {
  const paths = path.win32;
  const args = launch.args.map((value, index) =>
    launch.args[index - 1] === "--connection" && !commandLineSafe(value) ? encodeConnectionPath(value) : value);
  const [script, ...rest] = args;
  const checked = (config: McpLaunchConfig) => ({ launch: config, safe: [config.command, ...config.args].every(commandLineSafe) });
  const original = checked({ ...launch, args });
  if (commandLineSafe(launch.command) && (!script || commandLineSafe(script))) return original;
  const appDirectory = paths.dirname(launch.command);
  const inside = (file: string) => { const relative = paths.relative(appDirectory, file); return Boolean(relative) && !relative.startsWith("..") && !paths.isAbsolute(relative); };
  // Development builds run Electron's own executable with a bridge elsewhere; only the installed layout moves as one folder.
  if (script === undefined || !inside(script)) return original;
  const directory = await reachableDirectory(appDirectory, aliases);
  if (!directory) return original;
  const moved: McpLaunchConfig = {
    ...launch,
    command: paths.join(directory, paths.relative(appDirectory, launch.command)),
    args: [paths.join(directory, paths.relative(appDirectory, script)), ...rest]
  };
  return checked(moved);
}

async function reachableDirectory(directory: string, { shortPath, link, aliasDirectory }: WindowsPathAliases): Promise<string | null> {
  const short = await shortPath(directory);
  if (short && commandLineSafe(short)) return short;
  if (!await link(directory, aliasDirectory)) return null;
  if (commandLineSafe(aliasDirectory)) return aliasDirectory;
  const shortAlias = await shortPath(aliasDirectory);
  return shortAlias && commandLineSafe(shortAlias) ? shortAlias : null;
}

/** The junction lives in local, not roaming, app data, so a roaming profile does not carry it to another computer. */
export function windowsAliasDirectory(env = process.env, home = os.homedir()): string {
  return path.win32.join(env.LOCALAPPDATA || path.win32.join(home, "AppData", "Local"), "ChalkLee", "App");
}

/** Both paths lead to the same place: links followed, and on Windows 8.3 names expanded and case ignored. */
async function samePlace(a: string, b: string): Promise<boolean> {
  try {
    const [first, second] = await Promise.all([realpath(a), realpath(b)]);
    return process.platform === "win32" ? first.toLowerCase() === second.toLowerCase() : first === second;
  } catch { return false; }
}

/** Asks cmd.exe for the 8.3 form; a volume without short names gives back the long path, which the caller rejects. */
export async function windowsShortPath(target: string): Promise<string | null> {
  // cmd would expand % and cannot quote "; neither is worth a short name.
  if (/["%]/.test(target)) return null;
  const output = await new Promise<Buffer | null>(resolve => {
    // /u writes the echo as UTF-16, so short names in the system's code page come back intact; /s takes the outer quotes off.
    execFile(process.env.ComSpec || "cmd.exe", ["/d", "/v:off", "/u", "/s", "/c", `"for %I in ("${target}") do @echo %~sI"`],
      { windowsVerbatimArguments: true, windowsHide: true, encoding: "buffer", timeout: 5000 },
      (error, stdout) => resolve(error ? null : stdout));
  });
  if (!output) return null;
  for (const text of [output.toString("utf16le"), output.toString("utf8")]) {
    const value = text.replace(/^\uFEFF/, "").trim();
    if (/^[a-z]:\\/i.test(value) && await samePlace(value, target)) return value;
  }
  return null;
}

/**
 * Points `alias` at the folder `target` with a directory junction, which needs no administrator rights. An existing link
 * that leads elsewhere (ChalkLee was reinstalled in another folder) is replaced; anything that is not a link is left alone.
 */
export async function windowsDirectoryLink(target: string, alias: string): Promise<boolean> {
  if (await samePlace(alias, target)) return true;
  try {
    const existing = await lstat(alias).catch(error => (error as NodeJS.ErrnoException).code === "ENOENT" ? null : Promise.reject(error));
    if (existing && !existing.isSymbolicLink()) return false;
    if (existing) await unlink(alias);
    await mkdir(path.dirname(alias), { recursive: true });
    await symlink(target, alias, "junction");
    return await samePlace(alias, target);
  } catch { return false; }
}
