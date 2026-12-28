import { execFile } from "node:child_process";
import { lstat, readdir, rmdir, unlink } from "node:fs/promises";
import path from "node:path";

// A per-user installer cannot schedule deletion at reboot. Only retire mapped
// runtime files left behind by a successful upgrade, never a recovery backup.
const runtimeFiles = new Set([
  "ChalkLee.exe", "ffmpeg.dll", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "vk_swiftshader.dll",
  "vulkan-1.dll", "icudtl.dat", "snapshot_blob.bin", "v8_context_snapshot.bin"
]);

export async function cleanWindowsUpgradeFiles(directory: string): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[\w-]+\.tmp\.chalklee-update$/i.test(entry.name)) continue;
    const root = path.join(directory, entry.name);
    const old = path.join(root, "old"), installed = path.join(root, "installed");
    try {
      if (!(await lstat(installed)).isDirectory() || !(await lstat(old)).isDirectory()) continue;
      for (const file of await readdir(old, { withFileTypes: true })) {
        if (file.isFile() && runtimeFiles.has(file.name)) await unlink(path.join(old, file.name));
      }
      await rmdir(old);
      await rmdir(installed);
      await rmdir(root);
    } catch { /* A client may still be using the old runtime. Try on a later launch. */ }
  }
}

// The assisted NSIS installer chooses a machine-wide install if both scopes
// exist. Never silently migrate installations or update another copy.
async function registeredLocation(hive: "HKCU" | "HKLM") {
  if (!process.env.SystemRoot) return undefined;
  const reg = path.win32.join(process.env.SystemRoot, "System32", "reg.exe");
  // electron-builder's UUID v5 for com.chalklee.desktop.
  const key = "Software\\1fb13e94-2017-5b9e-9dd0-9525b65e2cfc";
  return new Promise<string | undefined>(resolve => {
    execFile(reg, ["query", hive + "\\" + key, "/v", "InstallLocation", "/reg:64"],
      { windowsHide: true, timeout: 3000 }, (error, stdout) => {
        if (error) return resolve(error.code === 1 ? "" : undefined);
        resolve(stdout.match(/InstallLocation\s+REG_SZ\s+(.+)/i)?.[1].trim());
      });
  });
}

export async function canRestartWindowsUpdate(executable: string, query = registeredLocation) {
  if (path.win32.basename(executable).toLowerCase() !== "chalklee.exe") return false;
  const [user, machine] = await Promise.all([query("HKCU"), query("HKLM")]);
  return !!user && path.win32.isAbsolute(user) && machine === ""
    && path.win32.relative(user, path.win32.dirname(executable)) === "";
}
