import os from "node:os";
import path from "node:path";

// A Windows agent may join all arguments without quoting. Keep the custom path in a single argument.
const ENCODED_PATH = "base64url:";
export function encodeConnectionPath(file: string): string {
  return ENCODED_PATH + Buffer.from(file, "utf8").toString("base64url");
}

/** Existing configurations supply the path directly. A malformed encoded argument must not select the default profile. */
export function decodeConnectionPath(value: string | undefined): string | undefined {
  if (!value?.startsWith(ENCODED_PATH)) return value;
  const file = Buffer.from(value.slice(ENCODED_PATH.length), "base64url").toString("utf8");
  return path.win32.isAbsolute(file) && !file.includes("\0") && encodeConnectionPath(file) === value ? file : undefined;
}

/** Where a bridge started without --connection looks; it does not need APPDATA, which some Windows agent apps leave out. */
export function defaultBridgeDataDirectory(platform = process.platform, env = process.env, home = os.homedir()): string {
  return platform === "darwin" ? path.posix.join(home, "Library", "Application Support", "ChalkLee")
    : platform === "win32" ? path.win32.join(env.APPDATA || path.win32.join(home, "AppData", "Roaming"), "ChalkLee")
    : path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(home, ".config"), "ChalkLee");
}
