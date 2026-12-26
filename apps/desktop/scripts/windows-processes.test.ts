import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Run the installer's actual JScript with a synthetic Win32_Process snapshot.
const source = readFileSync(new URL("../resources/windows-processes.js", import.meta.url), "utf8");
const folder = "E:\\教学 资料\\ChalkLee";
const target = folder + "\\ChalkLee.exe", backup = folder + "\\staging\\old\\ChalkLee.exe";
const bridge = (root = folder) => '"' + root + '\\ChalkLee.exe" "' + root + '\\resources\\mcp-bridge.mjs"';
const processInfo = (command: string | null, image: string | null = target, id = 42) =>
  ({ CommandLine: command, ExecutablePath: image, ProcessId: id });

function inspect(...rows: ReturnType<typeof processInfo>[]) {
  return runInNewContext(source, {
    WScript: { Arguments: (i: number) => [target, backup, "99"][i], Quit: (result: number) => result },
    GetObject: () => ({ ExecQuery: () => rows }),
    Enumerator: class {
      index = 0;
      constructor(private items: typeof rows) {}
      atEnd() { return this.index === this.items.length; }
      item() { return this.items[this.index]; }
      moveNext() { this.index++; }
    }
  });
}

describe("Windows upgrade process check", () => {
  it("recognises standalone connections before and after moving the executable", () => {
    expect(inspect(processInfo(bridge()))).toBe(11);
    expect(inspect(processInfo(bridge() + ' --connection "D:\\My Data\\agent-connection.json"', backup))).toBe(11);
    const short = "C:\\PROGRA~1\\ChalkLee";
    expect(inspect(processInfo(bridge(short).replaceAll('"', "")),
      processInfo(bridge("C:\\Local\\ChalkLee\\App") + " --connection base64url:YWJj", target, 43))).toBe(11);
  });

  it("blocks an editor, tray, renderer, or relaunch regardless of the order of the processes", () => {
    for (const args of ["", " --type=renderer", ' "D:\\mcp-bridge.mjs"', " --headless"]) {
      const editor = processInfo('"' + target + '"' + args, target, 43);
      expect(inspect(editor, processInfo(bridge()))).toBe(12);
      expect(inspect(processInfo(bridge()), editor)).toBe(12);
    }
  });

  it("does not infer a safe connection from a partial match or missing information", () => {
    for (const command of [bridge() + " --other", bridge() + " --connection", bridge() + ".bak",
      bridge().slice(0, -1), bridge().replace("resources", "elsewhere")]) {
      expect(inspect(processInfo(command))).toBe(12);
    }
    expect(inspect(processInfo(null))).toBe(13);
    expect(inspect(processInfo(bridge(), null))).toBe(13);
    expect(inspect(processInfo(bridge(), "D:\\Other\\ChalkLee.exe"))).toBe(13);
    expect(inspect()).toBe(13);
  });

  it("exempts only the installer PID if the download was renamed to ChalkLee.exe", () => {
    const installer = processInfo(target, target, 99);
    expect(inspect(installer)).toBe(10);
    expect(inspect(installer, processInfo(target))).toBe(12);
    expect(inspect(processInfo(bridge()), installer)).toBe(11);
  });
});
