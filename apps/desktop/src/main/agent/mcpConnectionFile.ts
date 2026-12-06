import os from "node:os";
import path from "node:path";

/** Where a bridge started without --connection looks; it does not need APPDATA, which some Windows agent apps leave out. */
export function defaultBridgeDataDirectory(platform = process.platform, env = process.env, home = os.homedir()): string {
  return platform === "darwin" ? path.posix.join(home, "Library", "Application Support", "ChalkLee")
    : platform === "win32" ? path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "ChalkLee")
    : path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, ".config"), "ChalkLee");
}
