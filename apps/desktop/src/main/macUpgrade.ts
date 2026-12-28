import { execFile, spawn } from "node:child_process";
import { access, chmod, lstat, mkdir, mkdtemp, realpath, rm, rmdir, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { UpdateDownload } from "./settings/updateDownload";

const run = promisify(execFile);
const appBundle = () => path.resolve(process.execPath, "../../..");
const helperPath = () => path.join(appBundle(), "Contents/MacOS/chalklee-update");

export async function checkMacInstall() {
  const bundle = appBundle();
  if (![path.join(os.homedir(), "Applications"), "/Applications"].includes(path.dirname(bundle))
    || path.basename(bundle) !== "ChalkLee.app" || await realpath(bundle) !== bundle
    || (await lstat(bundle)).uid !== process.getuid?.()) {
    throw new Error("请将 ChalkLee 安装在当前用户可写的应用程序目录中。");
  }
  await access(path.dirname(bundle), constants.W_OK);
  await access(helperPath(), constants.X_OK);
}

/** The signed DMG is the same one distributed for a first install. Mount without opening Finder. */
export async function stageMacBundle(dmg: string, version: string, directory: string, arch: string) {
  const mount = path.join(directory, "image");
  const staged = path.join(directory, "ChalkLee.app");
  await mkdir(mount);
  await run("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mount, dmg]);
  try {
    const source = path.join(mount, "ChalkLee.app");
    if (!(await lstat(source)).isDirectory()) throw new Error("安装包中的应用无效。");
    await run("/usr/bin/ditto", [source, staged]);
  } finally {
    await run("/usr/bin/hdiutil", ["detach", mount]);
  }
  await rmdir(mount).catch(error => { if (error.code !== "ENOENT") throw error; });
  await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", staged]);
  const plist = path.join(staged, "Contents/Info.plist");
  for (const [key, expected] of Object.entries({
    CFBundleIdentifier: "com.chalklee.desktop", CFBundleExecutable: "ChalkLee", CFBundleShortVersionString: version
  })) {
    const { stdout } = await run("/usr/bin/plutil", ["-extract", key, "raw", plist]);
    if (stdout.trim() !== expected) throw new Error("安装包与当前应用不匹配。");
  }
  await run("/usr/bin/lipo", ["-verify_arch", arch === "x64" ? "x86_64" : "arm64", path.join(staged, "Contents/MacOS/ChalkLee")]);
}

export async function scheduleMacUpdate(download: UpdateDownload) {
  await checkMacInstall();
  const directory = await mkdtemp(path.join(path.dirname(appBundle()), ".chalklee-update-"));
  try {
    await chmod(directory, 0o700);
    await stageMacBundle(download.file, download.installer.version, directory, process.arch);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(helperPath(), [path.basename(directory)], {
        cwd: directory, detached: true, stdio: ["pipe", "pipe", "ignore"]
      });
      const timeout = setTimeout(() => { child.stdin.destroy(); reject(new Error("更新程序未响应。")); }, 10000);
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timeout); reject(new Error("更新程序已退出。")); });
      child.stdin.once("error", reject);
      child.stdout.once("data", data => {
        clearTimeout(timeout);
        if (data.toString() !== "R") { child.stdin.destroy(); reject(new Error("无法开始安装。")); return; }
        child.stdin.end("Y", () => {
          child.stdout.destroy();
          child.unref();
          resolve();
        });
      });
    });
  } catch (error) {
    // Never recurse through an image that might still be mounted.
    await rm(path.join(directory, "ChalkLee.app"), { recursive: true, force: true }).catch(() => {});
    await rmdir(path.join(directory, "image")).catch(() => {});
    await rmdir(directory).catch(() => {});
    throw error;
  }
}

export async function acknowledgeMacUpdate() {
  const receipt = process.env.CHALKLEE_UPDATE_RECEIPT;
  delete process.env.CHALKLEE_UPDATE_RECEIPT;
  if (!receipt || !/^\.chalklee-update-[a-zA-Z0-9]{6}$/.test(receipt)) return;
  const folder = path.join(path.dirname(appBundle()), receipt);
  const info = await lstat(folder);
  if (info.isDirectory() && info.uid === process.getuid?.()) {
    await writeFile(path.join(folder, "ready"), "", { flag: "wx" });
  }
}
