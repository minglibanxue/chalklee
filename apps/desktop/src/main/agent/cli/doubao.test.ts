import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appLog } from "../../diagnostics/log";
import { doubaoSessionsForgotten, runDoubao } from "./doubao";
import { runCliProcess } from "./process";

vi.mock("./process", () => ({
  resolveCliProgram: async () => "C:\\Program Files\\nodejs\\node.exe",
  runCliProcess: vi.fn()
}));
vi.mock("../mcpLaunchPath", async importOriginal => ({
  ...await importOriginal<typeof import("../mcpLaunchPath")>(),
  windowsShortPath: async (file: string) => file.endsWith("node.exe") ? "C:\\PROGRA~1\\nodejs\\node.exe" : null
}));

describe("Doubao tool startup on Windows", () => {
  let directory: string;
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it.each(["retry", "consumed", "failed", "no-list"])("handles a failed relay before sending any prompt (%s)", async scenario => {
    directory = await mkdtemp(path.join(tmpdir(), "Teacher's PC (1)-"));
    const cwd = path.join(directory, "work");
    const app = "D:\\ChalkLee\\ChalkLee.exe";
    vi.stubGlobal("process", { ...process, platform: "win32", execPath: app });
    const log = vi.spyOn(appLog, "warn");
    const listenOnPipe = vi.fn(async (_path: string) => {});
    const emit = vi.fn();
    const launches: string[] = [];
    let firstFile = "";
    let prompts = 0;
    vi.mocked(runCliProcess).mockImplementation(async options => {
      const exit = { code: 0, stderr: "", aborted: false };
      const stdin = new PassThrough();
      if (options.args[0] === "--list") {
        options.onLine(JSON.stringify({ result: { sessions: [{ session_id: "10", cwd }] } }), stdin);
        return exit;
      }
      if (options.args[0] === "delete") return exit;
      const reply = (id: number, body: object) => options.onLine(JSON.stringify({ jsonrpc: "2.0", id, ...body }), stdin);
      reply(1, { result: { protocolVersion: 1 } });
      while (!stdin.writableEnded) {
        const { id, method, params } = JSON.parse(stdin.read().toString());
        if (method === "session/new") {
          const [server] = params.mcpServers;
          launches.push(server.command);
          expect(JSON.stringify(server)).not.toContain("private-token");
          const script = path.resolve(params.cwd, server.args[0]);
          const file = script + ".json";
          expect(await readFile(script, "utf8")).toBeTruthy();
          const { token, socketPath } = JSON.parse(await readFile(file, "utf8"));
          expect(token).toBe("private-token");
          expect(socketPath).toMatch(/^\\\\\.\\pipe\\chalklee-[0-9a-f]{32}$/);
          expect(listenOnPipe).toHaveBeenCalledWith(socketPath);
          expect(JSON.stringify(server)).not.toContain(socketPath.slice(-32));
          if (launches.length === 1) {
            expect(path.isAbsolute(server.args[0])).toBe(false);
            expect(server.env).toContainEqual({ name: "ELECTRON_RUN_AS_NODE", value: "1" });
            firstFile = file;
            await writeFile(script + ".state", "pipe-ENOENT/tcp-EACCES");
          } else {
            expect(path.isAbsolute(server.args[0])).toBe(true);
            await expect(readFile(firstFile)).rejects.toMatchObject({ code: "ENOENT" });
            await writeFile(script + ".state", "private-token");
          }
          if (scenario === "consumed" || (launches.length === 2 && scenario !== "no-list")) await rm(file);
          if ((scenario === "retry" || scenario === "no-list") && launches.length === 2) {
            expect(server.env).toEqual([]);
            reply(id, { result: { sessionId: "session", modes: { currentModeId: "default" } } });
          } else {
            reply(id, { error: { message: "private-token", data: { reason: "mcp_server_start_failed",
              servers: [{ name: server.name, errorCode: "HELPER_UNAVAILABLE" }] } } });
          }
        } else {
          expect(method).toBe("session/prompt");
          expect(params.sessionId).toBe("session");
          prompts++;
          options.onLine(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: {
            sessionId: "session", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "已完成" } }
          } }), stdin);
          reply(id, { result: { stopReason: "end_turn" } });
        }
      }
      return exit;
    });
    await runDoubao({ program: "C:\\bin\\doubao.cmd", env: {}, signal: new AbortController().signal }, {
      model: "default", systemPrompt: "", prompt: "调整排版", directory, tools: ["document_show"], attachments: undefined,
      mcp: { url: "http://127.0.0.1", token: "private-token", listenOnPipe }
    }, emit);
    await doubaoSessionsForgotten();
    expect(listenOnPipe).toHaveBeenCalledTimes(1);
    expect(launches).toEqual([app, ...(scenario === "consumed" ? [] : ["C:\\PROGRA~1\\nodejs\\node.exe"])]);
    expect(prompts).toBe(scenario === "retry" ? 1 : 0);
    expect(JSON.stringify(log.mock.calls)).toContain("HELPER_UNAVAILABLE");
    expect(JSON.stringify(log.mock.calls)).toContain("pipe-ENOENT/tcp-EACCES");
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-token|Teacher|调整排版/);
    if (scenario === "retry") expect(emit).toHaveBeenLastCalledWith({ type: "done" });
    else expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "error", message: "未能连接 ChalkLee AI 工具。" }));
  });
});
