import { describe, expect, it, vi } from "vitest";
import { mcpClaudeCodeCommand, mcpServersJson } from "./app";

vi.mock("electron", () => ({ app: { getPath: () => "" } }));
const { defaultBridgeDataDirectory, mcpLaunchConfig } = await import("../../main/settings/preferences");

const launch = { command: "/Applications/ChalkLee.app/Contents/MacOS/ChalkLee", args: ["/Applications/ChalkLee.app/Contents/Resources/app/out/main/mcp-bridge.js"], env: { ELECTRON_RUN_AS_NODE: "1" } };

describe("MCP setup snippets", () => {
  it("starts the bridge with the app's own runtime and only names a connection file outside the default location", () => {
    const home = "/Users/teacher";
    const fallback = defaultBridgeDataDirectory("darwin", {}, home);
    expect(fallback).toBe("/Users/teacher/Library/Application Support/ChalkLee");
    const windowsHome = "C:\\Users\\teacher";
    const windowsData = windowsHome + "\\AppData\\Roaming\\ChalkLee";
    expect(defaultBridgeDataDirectory("win32", { APPDATA: "C:\\Users\\teacher\\AppData\\Roaming" }, windowsHome)).toBe(windowsData);
    expect(defaultBridgeDataDirectory("win32", {}, windowsHome)).toBe(windowsData);
    const config = { execPath: launch.command, bridgePath: launch.args[0], defaultDataDirectory: fallback };
    expect(mcpLaunchConfig({ ...config, dataDirectory: fallback })).toEqual(launch);
    expect(mcpLaunchConfig({ ...config, dataDirectory: "/tmp/qa profile" }).args).toEqual([launch.args[0], "--connection", "/tmp/qa profile/agent-connection.json"]);
  });
  it("names the Windows connection file explicitly even in the default directory", () => {
    const dataDirectory = "C:\\Users\\teacher\\AppData\\Roaming\\ChalkLee";
    const execPath = "C:\\Program Files\\ChalkLee\\ChalkLee.exe";
    const bridgePath = "C:\\Program Files\\ChalkLee\\resources\\mcp-bridge.mjs";
    expect(mcpLaunchConfig({ execPath, bridgePath, dataDirectory, defaultDataDirectory: dataDirectory }, "win32")).toEqual({
      command: execPath, args: [bridgePath, "--connection", dataDirectory + "\\agent-connection.json"], env: { ELECTRON_RUN_AS_NODE: "1" }
    });
  });

  it("formats the same launch for JSON clients and Claude Code", () => {
    expect(JSON.parse(mcpServersJson(launch))).toEqual({ mcpServers: { chalklee: launch } });
    expect(mcpClaudeCodeCommand({ ...launch, args: ["/Users/t/Library/Application Support/ChalkLee/b.js"] }, "darwin"))
      .toBe(`claude mcp add --scope user --transport stdio --env ELECTRON_RUN_AS_NODE=1 chalklee -- ${launch.command} '/Users/t/Library/Application Support/ChalkLee/b.js'`);
    expect(mcpClaudeCodeCommand({ command: "C:\\Apps\\ChalkLee.exe", args: [], env: {} }, "win32")).toBe('claude mcp add --scope user --transport stdio chalklee -- "C:\\Apps\\ChalkLee.exe"');
  });
});
