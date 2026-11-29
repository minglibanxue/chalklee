import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BridgeLink, ChalkLeeNotRunning, bridgeLaunchTarget, readBridgeCatalog, writeBridgeCatalog, type BridgeConnection } from "./mcpBridgeLink";

const refused = () => Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:1"), { code: "ECONNREFUSED" });

/** A desktop app that can be quit and launched again; each launch writes a new address and token, as ChalkLee does. */
function desktop() {
  let launches = 0;
  const state = { file: null as BridgeConnection | null, running: new Set<number>(), opened: [] as string[], closed: [] as string[] };
  const start = () => {
    launches++;
    const pid = 1000 + launches;
    state.running.add(pid);
    state.file = { mcpUrl: `http://127.0.0.1:${5000 + launches}/mcp`, token: `token-${launches}`, pid };
  };
  const quit = () => { if (state.file?.pid) state.running.delete(state.file.pid); };
  const link = (options: { launch?: boolean; launchDelay?: number; now?: () => number } = {}) => new BridgeLink<string>({
    read: async () => state.file,
    open: async connection => {
      if (!state.running.has(connection.pid!)) throw refused();
      state.opened.push(connection.token);
      return connection.token;
    },
    close: async remote => { state.closed.push(remote); },
    alive: pid => state.running.has(pid),
    ...(options.launch ? { launch: async () => { setTimeout(start, options.launchDelay ?? 0); } } : {}),
    wait: () => new Promise(resolve => setTimeout(resolve, 1)),
    ...(options.now ? { now: options.now } : {})
  });
  return { state, start, quit, link, get launches() { return launches; } };
}

describe("BridgeLink", () => {
  it("follows ChalkLee across a restart without the agent reconnecting", async () => {
    const app = desktop();
    app.start();
    const link = app.link();
    expect(await link.remote()).toBe("token-1");
    expect(await link.remote()).toBe("token-1");
    expect(app.state.opened).toEqual(["token-1"]);
    app.quit(); app.start();
    expect(await link.remote()).toBe("token-2");
    expect(app.state.closed).toEqual(["token-1"]);
  });

  it("opens ChalkLee for a request when it is not running, and only lists without opening it", async () => {
    const app = desktop();
    const link = app.link({ launch: true, launchDelay: 5 });
    await expect(link.remote()).rejects.toBeInstanceOf(ChalkLeeNotRunning);
    expect(app.launches).toBe(0);
    // A stale file from the last run names a process that has exited.
    app.start(); app.quit();
    const request = vi.fn(async (remote: string) => `done by ${remote}`);
    await expect(link.run(request)).resolves.toBe("done by token-2");
    expect(app.launches).toBe(2);
  });

  it("opens ChalkLee once for requests that arrive together", async () => {
    const app = desktop();
    const link = app.link({ launch: true, launchDelay: 5 });
    const results = await Promise.all([link.run(async remote => remote), link.run(async remote => remote), link.remote(true)]);
    expect(results).toEqual(["token-1", "token-1", "token-1"]);
    expect(app.launches).toBe(1);
    expect(app.state.opened).toEqual(["token-1"]);
  });

  it("asks the teacher to open ChalkLee where the bridge cannot launch it", async () => {
    const link = desktop().link();
    await expect(link.run(async () => "never")).rejects.toThrow("请先打开 ChalkLee");
  });

  it("gives up after the launch timeout when ChalkLee never answers", async () => {
    const app = desktop();
    let clock = 0;
    const link = new BridgeLink<string>({
      read: async () => app.state.file, open: async () => { throw refused(); }, close: async () => undefined, alive: () => false,
      launch: async () => undefined, wait: async () => { clock += 20_000; }, now: () => clock
    });
    await expect(link.run(async () => "never")).rejects.toThrow("一分钟内没能连上");
  });

  it("sends a request again only when ChalkLee could not have received it", async () => {
    const app = desktop();
    app.start();
    const link = app.link({ launch: true });
    let attempts = 0;
    // ChalkLee restarted between reading the file and sending: the old address refuses the connection.
    await expect(link.run(async remote => {
      attempts++;
      if (remote === "token-1") { app.quit(); app.start(); throw refused(); }
      return remote;
    })).resolves.toBe("token-2");
    expect(attempts).toBe(2);

    // A request that may have reached ChalkLee is never repeated.
    attempts = 0;
    await expect(link.run(async () => { attempts++; throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }); })).rejects.toThrow("socket hang up");
    expect(attempts).toBe(1);
    // A rejected token (another ChalkLee on the same port) is retried like a refused connection.
    attempts = 0;
    await expect(link.run(async remote => {
      attempts++;
      if (attempts === 1) { app.quit(); app.start(); throw Object.assign(new Error("Streamable HTTP error: 401"), { code: 401 }); }
      return remote;
    })).resolves.toBe("token-3");
  });

  it("does not open ChalkLee for errors other than it not running", async () => {
    const app = desktop();
    app.start();
    const launch = vi.fn(async () => undefined);
    const link = new BridgeLink<string>({
      read: async () => app.state.file, open: async () => { throw Object.assign(new Error("ChalkLee MCP 已关闭"), { code: 503 }); },
      close: async () => undefined, alive: () => true, launch, wait: async () => undefined
    });
    await expect(link.run(async () => "never")).rejects.toThrow("已关闭");
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("bridgeLaunchTarget", () => {
  const macDefault = "/Users/t/Library/Application Support/ChalkLee";
  it("reopens the installed macOS app behind the agent", () => {
    expect(bridgeLaunchTarget({
      platform: "darwin", execPath: "/Applications/ChalkLee.app/Contents/MacOS/ChalkLee", script: "/Applications/ChalkLee.app/Contents/Resources/mcp-bridge.mjs",
      connectionPath: `${macDefault}/agent-connection.json`, defaultDirectory: macDefault
    })).toEqual({ command: "open", args: ["-g", "/Applications/ChalkLee.app"] });
  });

  it("starts the installed Windows app from its own executable", () => {
    expect(bridgeLaunchTarget({
      platform: "win32", execPath: "C:\\Program Files\\ChalkLee\\ChalkLee.exe", script: "c:\\program files\\chalklee\\resources\\mcp-bridge.mjs",
      connectionPath: "C:\\Users\\t\\AppData\\Roaming\\ChalkLee\\agent-connection.json", defaultDirectory: "C:\\Users\\t\\AppData\\Roaming\\ChalkLee"
    })).toEqual({ command: "C:\\Program Files\\ChalkLee\\ChalkLee.exe", args: [] });
  });

  it("does not launch development builds or another data directory", () => {
    // Development: Electron's own app would open, not ChalkLee.
    expect(bridgeLaunchTarget({
      platform: "darwin", execPath: "/src/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron", script: "/src/apps/desktop/out/main/mcp-bridge.js",
      connectionPath: `${macDefault}/agent-connection.json`, defaultDirectory: macDefault
    })).toBeNull();
    // The installed app would open its default data, not the folder this agent was set up with.
    expect(bridgeLaunchTarget({
      platform: "darwin", execPath: "/Applications/ChalkLee.app/Contents/MacOS/ChalkLee", script: "/Applications/ChalkLee.app/Contents/Resources/mcp-bridge.mjs",
      connectionPath: "/tmp/test-data/agent-connection.json", defaultDirectory: macDefault
    })).toBeNull();
  });
});

describe("bridge catalog", () => {
  let directory = "";
  afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); });

  it("keeps the last tool list for an agent that starts before ChalkLee", async () => {
    directory = await mkdtemp(path.join(tmpdir(), "chalklee-bridge-catalog-"));
    const file = path.join(directory, "mcp-catalog.json");
    expect(await readBridgeCatalog(file)).toBeNull();
    const catalog = { version: "0.3.0", instructions: "ChalkLee 是教学文档工作区", tools: [{ name: "workspace_list", inputSchema: { type: "object" } }], resources: [], prompts: [] };
    await writeBridgeCatalog(file, catalog);
    expect(await readBridgeCatalog(file)).toEqual(catalog);
    expect(await readdir(directory)).toEqual(["mcp-catalog.json"]);
    // A damaged or empty list is not offered.
    await writeFile(file, "{\"version\":\"0.3.0\",\"tools\":[]}");
    expect(await readBridgeCatalog(file)).toBeNull();
    await writeFile(file, "{");
    expect(await readBridgeCatalog(file)).toBeNull();
    expect(await readFile(file, "utf8")).toBe("{");
  });
});
