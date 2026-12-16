import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalAgentServer } from "../localServer";
import { createCliMcp } from "./runHost";
import bridge from "./doubaoMcp.cjs?raw";

describe("Doubao's private tool connection", () => {
  let directory: string, socketPath: string, server: LocalAgentServer;
  beforeEach(async () => {
    // Keep Unix socket names within the platform limit even with a long TMPDIR.
    directory = await realpath(await mkdtemp(path.join(process.platform === "win32" ? tmpdir() : "/tmp", "Teacher's PC (1)-")));
    socketPath = process.platform === "win32" ? "\\\\.\\pipe\\chalklee-" + randomBytes(16).toString("hex") : path.join(directory, "tools.sock");
    server = new LocalAgentServer({ port: 0, rendererDirectory: directory, createMcp: () => { throw new Error("unused"); }, invoke: async () => undefined });
  });
  afterEach(async () => {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  });

  function post(url: string, token: string) {
    return new Promise<number | undefined>((resolve, reject) => {
      const outgoing = request(url, { method: "POST", socketPath, agent: false, headers: { Authorization: "Bearer " + token } }, response => {
        response.resume();
        resolve(response.statusCode);
      });
      outgoing.on("error", reject);
      outgoing.end("{}");
    });
  }

  it("rejects other routes and tokens and closes the pipe with the run", async () => {
    await server.start();
    const first = server.registerRun(() => { throw new Error("unexpected call"); });
    const second = server.registerRun(() => { throw new Error("unexpected call"); });
    await first.listenOnPipe!(socketPath);
    expect(await post(first.url, second.token)).toBe(401);
    expect(await post(second.url, second.token)).toBe(404);
    expect(await post(server.origin + "/health", first.token)).toBe(404);
    first.dispose();
    await expect(post(first.url, first.token)).rejects.toThrow();
  });

  it.each(["pipe", "missing pipe", "lost reply"])("lists and calls the run's own tools without repeating a call (%s)", async mode => {
    const drop = createServer((req, res) => { req.resume(); res.destroy(); });
    const reached = vi.fn();
    drop.on("request", reached);
    const tool = vi.fn(async () => ({ content: [{ type: "text" as const, text: "已完成" }] }));
    if (mode === "pipe") {
      // No ChalkLee server listens on TCP. Any accidental TCP request is recorded and dropped.
      drop.listen(0, "127.0.0.1");
      await once(drop, "listening");
      const address = drop.address();
      if (!address || typeof address === "string") throw new Error("Missing test address");
      server.origin = "http://127.0.0.1:" + address.port;
    } else await server.start();
    const run = server.registerRun(() => createCliMcp([{ name: "document_show", inputSchema: { type: "object" } }], undefined, tool));
    if (mode === "pipe") await run.listenOnPipe!(socketPath);
    if (mode === "lost reply") {
      drop.listen(socketPath);
      await once(drop, "listening");
    }
    const script = path.join(directory, "bridge.cjs");
    await writeFile(script, bridge);
    await writeFile(script + ".json", JSON.stringify({ url: run.url, token: run.token, socketPath }));
    const child = spawn(process.execPath, [script], { windowsHide: true, timeout: 5000 });
    const closed = once(child, "close");
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const call = async (id: number, method: string, params = {}) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      return JSON.parse((await lines.next()).value);
    };
    try {
      if (mode !== "lost reply") expect((await call(0, "tools/list")).result.tools[0].name).toBe("document_show");
      const reply = await call(1, "tools/call", { name: "document_show", arguments: {} });
      if (mode === "lost reply") {
        expect(reply.error.message).toContain("pipe-");
        expect(reached).toHaveBeenCalledOnce();
        expect(tool).not.toHaveBeenCalled();
      } else {
        expect(reply.result.content[0].text).toBe("已完成");
        expect(tool).toHaveBeenCalledOnce();
        expect(reached).not.toHaveBeenCalled();
      }
    } finally {
      child.stdin.end();
      await closed;
      run.dispose();
      if (drop.listening) drop.close();
    }
  });
});
