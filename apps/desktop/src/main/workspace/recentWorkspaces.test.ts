import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { availableRecentWorkspaces, forgetRecentWorkspace, MAX_RECENT_WORKSPACES, parseRecentWorkspaces, rememberRecentWorkspace } from "./recentWorkspaces";

let directory: string | undefined;
afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });

describe("recent workspaces", () => {
  it("puts the folder just opened first, once, and keeps a bounded list", () => {
    expect(rememberRecentWorkspace(["/a", "/b", "/c"], "/b")).toEqual(["/b", "/a", "/c"]);
    const many = Array.from({ length: MAX_RECENT_WORKSPACES }, (_, index) => `/w${index}`);
    expect(rememberRecentWorkspace(many, "/new")).toEqual(["/new", ...many.slice(0, -1)]);
  });

  it("takes one folder off the list and keeps the order of the rest", () => {
    expect(forgetRecentWorkspace(["/a", "/b", "/c"], "/b")).toEqual(["/a", "/c"]);
    expect(forgetRecentWorkspace(["/a"], "/missing")).toEqual(["/a"]);
  });

  it("starts from the workspace saved before the list existed", () => {
    expect(parseRecentWorkspaces({ workspaceRoot: "/saved" })).toEqual(["/saved"]);
    expect(parseRecentWorkspaces({ workspaceRoot: "/saved", recentWorkspaces: ["/a", "relative", 3, "/a"] })).toEqual(["/a"]);
    expect(parseRecentWorkspaces({})).toEqual([]);
  });

  it("lists only folders that are there now, without forgetting the others", async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), "chalklee-recent-"));
    const present = path.join(directory, "初中英语"), gone = path.join(directory, "已移走");
    await mkdir(present);
    const list = [gone, present];
    expect(await availableRecentWorkspaces(list)).toEqual([{ path: present, name: "初中英语" }]);
    expect(list).toEqual([gone, present]);
  });
});
