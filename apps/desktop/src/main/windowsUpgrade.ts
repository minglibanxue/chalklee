import { execFile } from "node:child_process";
import { lstat, readdir, rmdir, unlink } from "node:fs/promises";
import path from "node:path";

// A per-user installer cannot schedule deletion at reboot. Only retire mapped
// runtime files left behind by a successful upgrade, never a recovery backup.
const runtimeFiles = new Set([
  "ChalkLee.exe", "ffmpeg.dll", "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "vk_swiftshader.dll",
  "vulkan-1.dll", "icudtl.dat", "snapshot_blob.bin", "v8_context_snapshot.bin"
]);

export function windowsUpdateFailure(args: readonly string[]) {
  if (args.includes("--chalklee-update-failed=busy")) {
    return "更新未完成，已保留原版本。请关闭占用文件的程序后重试。";
  }
  if (args.includes("--chalklee-update-failed=storage")) {
    return "更新未完成，已保留原版本。请检查磁盘空间和安装目录的写入权限后重试。";
  }
}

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
async function registeredLocations(): Promise<{ user: string; machine: string } | undefined> {
  if (!process.env.SystemRoot) return undefined;
  // reg.exe uses the local code page for redirected output. Read both native
  // strings in one process and explicitly write UTF-8, even without a console.
  const shell = path.win32.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = String.raw`
    $ErrorActionPreference = 'Stop'
    [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
    function Read-ChalkLeeLocation($hive) {
      $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, 'Registry64')
      $key = $base.OpenSubKey('Software\1fb13e94-2017-5b9e-9dd0-9525b65e2cfc')
      if ($null -eq $key) { return '' }
      if ($key.GetValueKind('InstallLocation') -ne 'String') { throw 'Invalid installation record' }
      return $key.GetValue('InstallLocation')
    }
    @{ user = Read-ChalkLeeLocation CurrentUser; machine = Read-ChalkLeeLocation LocalMachine } | ConvertTo-Json -Compress
  `;
  return new Promise(resolve => {
    execFile(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 5000 }, (error, stdout) => {
        if (error) return resolve(undefined);
        try {
          const { user, machine } = JSON.parse(stdout);
          resolve(typeof user === "string" && typeof machine === "string" ? { user, machine } : undefined);
        } catch { resolve(undefined); }
      });
  });
}

export async function canRestartWindowsUpdate(executable: string, query = registeredLocations) {
  if (path.win32.basename(executable).toLowerCase() !== "chalklee.exe") return false;
  const locations = await query();
  if (!locations) return false;
  const { user, machine } = locations;
  return !!user && path.win32.isAbsolute(user) && machine === ""
    && path.win32.relative(user, path.win32.dirname(executable)) === "";
}
