import { realpath, stat } from "node:fs/promises";
import path from "node:path";

export class WorkspaceUnavailable extends Error {
  constructor() { super("这个工作区已无法访问，请在远程电脑上检查文件夹和远程访问设置。"); }
}

export const WORKSPACE_HEADER = "x-chalklee-workspace";

/** Only the host chooses which folders are offered. A request never changes that list or the host's selection. */
export class RemoteWorkspaces {
  constructor(readonly current: () => string | null, private readonly additional: () => readonly string[]) {}

  includes(root: string) {
    return root === this.current() || this.additional().includes(root);
  }

  async available(root: string) {
    if (!this.includes(root)) return false;
    // A remembered path may have been replaced by a link to a different folder.
    try { return await realpath(root) === root && (await stat(root)).isDirectory() && this.includes(root); }
    catch { return false; }
  }

  async list() {
    const roots = [...new Set([this.current(), ...this.additional()])].filter((root): root is string => Boolean(root));
    const available = await Promise.all(roots.map(root => this.available(root)));
    return roots.filter((root, index) => available[index] && this.includes(root)).map(root => ({ path: root, name: path.basename(root) || root }));
  }

  /** Absent on older clients, which always use the host's current workspace. Never fall back for a stale selection. */
  async resolve(header: string | string[] | undefined) {
    const root = header === undefined ? this.current() : typeof header === "string" ? decodeURIComponent(header) : "";
    if (root === null) return null;
    if (!root || !await this.available(root)) throw new WorkspaceUnavailable();
    return root;
  }
}
