import os from "node:os";
import path from "node:path";

/** Fallback for existing bridge configurations without an explicit connection file. */
export function defaultBridgeDataDirectory(platform = process.platform, env = process.env, home = os.homedir()): string {
  return platform === "darwin" ? path.posix.join(home, "Library", "Application Support", "ChalkLee")
    : platform === "win32" ? path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "ChalkLee")
    : path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, ".config"), "ChalkLee");
}
