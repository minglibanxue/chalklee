import { afterEach, expect, it, vi } from "vitest";
import { appearanceArgument, inheritWindowAppearance, readWindowAppearance } from "./windowAppearance";

const origin = "http://192.168.1.5:5275";
const mode = "chalklee.appearance.mode", color = "chalklee.appearance.color";

function storage(values: Record<string, string>) {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => { values[key] = value; }
  });
  return values;
}
afterEach(() => vi.unstubAllGlobals());

it("opens the remote workspace with local display choices without transferring sessions or paths", () => {
  const widths = JSON.stringify({ left: 275, right: 332 });
  storage({
    [mode]: "dark", "chalklee.sidebar-widths": widths, "chalklee.document.chineseFont": "kaiti",
    "chalklee.first-run-tips": JSON.stringify({ on: false, seen: ["edit"] }),
    "chalklee.recent-documents": "private", "chalklee.session": "private"
  });
  const argument = appearanceArgument(origin, { ...readWindowAppearance(), "chalklee-remote-device": "private" });
  expect(argument).not.toContain("private");
  const remote = storage({ "chalklee-remote-device": "paired" });
  inheritWindowAppearance(argument, "http://192.168.1.6:5275");
  expect(remote).toEqual({ "chalklee-remote-device": "paired" });
  inheritWindowAppearance(argument, origin);
  expect(remote).toMatchObject({
    [mode]: "dark", "chalklee.sidebar-widths": widths, "chalklee.document.chineseFont": "kaiti",
    "chalklee-remote-device": "paired"
  });
  expect(JSON.parse(remote["chalklee.first-run-tips"])).toEqual({ on: false, seen: [] });
});

it("keeps adjustments made there on reload and picks up later changes made here on reconnect", () => {
  const remote = storage({});
  const first = appearanceArgument(origin, { [mode]: "light", [color]: "blue" });
  inheritWindowAppearance(first, origin);
  remote[mode] = "system";
  inheritWindowAppearance(first, origin);
  expect(remote[mode]).toBe("system");
  inheritWindowAppearance(appearanceArgument(origin, { [mode]: "light", [color]: "green" }), origin);
  expect(remote).toMatchObject({ [mode]: "system", [color]: "green" });
});
