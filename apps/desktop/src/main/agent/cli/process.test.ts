import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const { spawn, execFile } = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn, execFile }));

let runCliProcess: typeof import("./process").runCliProcess;
let cliSearchPath: typeof import("./process").cliSearchPath;
let resolveCliProgram: typeof import("./process").resolveCliProgram;
beforeAll(async () => {
  vi.stubGlobal("process", { ...process, platform: "win32" });
  ({ runCliProcess, cliSearchPath, resolveCliProgram } = await import("./process"));
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("finds the same Windows shim by a copied file path, a quoted folder and a quoted PATH entry", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "Teacher's PC (1) 课程-"));
  try {
    const program = path.join(directory, "codebuddy.cmd");
    await writeFile(program, "");
    vi.stubEnv("PATH", '"' + directory + '"');
    const searchPath = await cliSearchPath();
    expect(searchPath.split(path.delimiter)[0]).toBe(directory);
    expect(await resolveCliProgram(["codebuddy"], '  "' + program + '"  ', "")).toBe(program);
    expect(await resolveCliProgram(["codebuddy"], "'" + directory + "'", "")).toBe(program);
    expect(await resolveCliProgram(["codebuddy"], undefined, searchPath)).toBe(program);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

function probe() {
  const child = Object.assign(new EventEmitter(), {
    pid: 4312, exitCode: null as number | null, signalCode: null, kill: vi.fn(), unref: vi.fn(),
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough()
  });
  spawn.mockReturnValue(child);
  const stop = new AbortController();
  const lines: string[] = [];
  const result = runCliProcess({
    program: "codebuddy.cmd", cwd: ".", args: ["--acp"], env: {}, stdin: "", keepStdinOpen: true,
    signal: stop.signal, onLine(line) { lines.push(line); stop.abort(); }
  });
  return { child, stop, lines, result };
}

describe("stopping a Windows CLI", () => {
  it("stops the shim and its descendants when the model list arrives", async () => {
    const { child, lines, result } = probe();
    child.stdout.write("models\nlate output\n");
    expect(child.kill).not.toHaveBeenCalled();
    expect(execFile).toHaveBeenCalledWith(expect.stringMatching(/taskkill\.exe$/i),
      expect.arrayContaining(["/T", "/F", "/PID", String(child.pid)]), expect.objectContaining({ windowsHide: true }), expect.any(Function));
    child.emit("close", 1);
    expect(await result).toMatchObject({ aborted: true });
    expect(lines).toEqual(["models"]);
  });

  it.each(["fails", "hangs"])("releases inherited pipes when taskkill %s", async failure => {
    vi.useFakeTimers();
    if (failure === "fails") execFile.mockImplementation((_file, _args, _options, callback) => callback(new Error("Access denied")));
    const { child, stop, result } = probe();
    stop.abort();
    await vi.advanceTimersByTimeAsync(2000);
    expect(child.kill).toHaveBeenCalled();
    expect(child.stdout.destroyed && child.stderr.destroyed && child.stdin.destroyed).toBe(true);
    expect(await result).toMatchObject({ aborted: true });
  });

  it("releases shared pipes without targeting the PID of an exited shim", async () => {
    vi.useFakeTimers();
    const { child, stop, result } = probe();
    child.exitCode = 0;
    child.emit("exit", 0);
    stop.abort();
    await vi.runAllTimersAsync();
    expect(execFile).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
    expect(child.stdout.destroyed && child.stderr.destroyed).toBe(true);
    expect(await result).toMatchObject({ aborted: true });
  });
});
