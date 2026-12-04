import { describe, expect, it } from "vitest";
import { currentTip, resumeTips, tipsAgainLabel, type TipsState } from "./firstRunTips";

const state = (patch: Partial<TipsState> = {}): TipsState => ({ loading: false, workspace: true, hasOriginals: true, settingsOpen: false, active: null, inLibrary: false, ...patch });
const tip = (patch: Partial<TipsState> = {}, seen: string[] = []) => {
  const step = currentTip(state(patch), new Set(seen));
  return step && step !== "done" ? { number: step.number, ids: step.variants.map(variant => variant.id) } : step;
};

describe("first-run tips", () => {
  it("leads from the folder to an original and its conversion, setting up AI on the way", () => {
    expect(tip({ loading: true, workspace: false })).toBeNull();
    expect(tip({ workspace: false })).toEqual({ number: 1, ids: ["folder", "folder"] });
    expect(tip()).toEqual({ number: 2, ids: ["open"] });
    expect(currentTip(state({ hasOriginals: false }), new Set())).toMatchObject({ variants: [{ body: "把 PDF、Word 原稿拖进左侧目录，再点开它。" }] });
    expect(tip({ active: "original" })).toEqual({ number: 3, ids: ["handoff-setup", "handoff", "convert", "converting", "converted"] });
    // Waiting for a conversion is said once.
    expect(tip({ active: "original" }, ["converting"])).toEqual({ number: 3, ids: ["handoff-setup", "handoff", "convert", "converted"] });
    // ChalkLee AI's page and 外部连接 each have their own; only the controls on screen show.
    expect(tip({ active: "original", settingsOpen: true })).toEqual({ number: 3, ids: ["setup-add", "setup-provider", "setup-key-link", "setup-key", "setup-test", "setup-save", "setup-mcp-on", "setup-mcp-app"] });
    expect(tip({ active: "original", settingsOpen: true }, ["setup-provider", "setup-key-link", "setup-key", "setup-test", "setup-save", "setup-mcp-app"])).toEqual({ number: 3, ids: ["setup-add", "setup-mcp-on"] });
  });

  it("shows what to do with a ChalkLee once one is in front, leads into the library, then finishes", () => {
    expect(tip({ active: "chalklee" })).toEqual({ number: 4, ids: ["edit", "edit"] });
    // Moving on from editing holds wherever the teacher goes next.
    expect(tip({ active: "original" }, ["edit"])).toEqual({ number: 5, ids: ["export"] });
    expect(tip({ active: "chalklee" }, ["edit", "export"])).toEqual({ number: 6, ids: ["library-open"] });
    expect(tip({ inLibrary: true }, ["edit", "export"])).toEqual({ number: 6, ids: ["library", "library"] });
    expect(tip({ active: "chalklee" }, ["edit", "export", "library"])).toEqual({ number: 7, ids: ["ai"] });
    expect(tip({ active: "chalklee" }, ["edit", "export", "library", "ai"])).toBe("done");
  });

  it("goes on from where the tips were skipped, and from the start once finished or never begun", () => {
    const skipped = { on: false, seen: ["edit", "export"] };
    expect(tipsAgainLabel(skipped)).toBe("继续");
    expect(resumeTips(skipped)).toEqual({ on: true, seen: ["edit", "export"] });
    const finished = { on: false, seen: ["edit", "export", "library", "ai"], finished: true };
    expect(tipsAgainLabel(finished)).toBe("重新开始");
    expect(resumeTips(finished)).toEqual({ on: true, seen: [] });
    // A teacher who had ChalkLee documents before never got the tips.
    expect(tipsAgainLabel({ on: false, seen: [] })).toBe("开始");
    expect(tipsAgainLabel({ on: true, seen: ["edit"] })).toBe("重新开始");
  });
});
