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
