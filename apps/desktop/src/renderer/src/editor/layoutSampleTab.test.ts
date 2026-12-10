import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChalkLeeLayout } from "../../../shared/document/layouts";
import { chalkLeeLayoutSampleDocument } from "../../../shared/document/layoutSample";
import { layoutSampleTabName, saveChalkLeeLayoutSample } from "./layoutSampleTab";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("template sample tab naming and saving", () => {
  it("names new and existing template tabs distinctly", () => {
    expect(layoutSampleTabName({ name: "", isNew: true })).toBe("新建模板.chalklee");
    expect(layoutSampleTabName({ name: "蓝绿", isNew: false })).toBe("编辑模板：蓝绿.chalklee");
    expect(layoutSampleTabName("我的模板")).toBe("编辑模板：我的模板.chalklee");
  });

  it("saves a brand-new template with a unique name and transitions it out of new state", async () => {
    const saved: ChalkLeeLayout[] = [{ name: "我的模板" }];
    const saveLayout = vi.fn(async (layout: ChalkLeeLayout) => {
      saved.push(layout);
      return saved;
    });
    vi.stubGlobal("window", {
      chalkLee: {
        listLayouts: vi.fn(async () => [...saved]),
        saveLayout
      }
    });

    const doc = chalkLeeLayoutSampleDocument({ name: "" });
    const result = await saveChalkLeeLayoutSample(doc, { name: "", builtIn: false, isNew: true });

    expect(result.sample).toEqual({ name: "我的模板（2）", builtIn: false });
    expect(result.layout.name).toBe("我的模板（2）");
    expect(saveLayout).toHaveBeenCalledExactlyOnceWith(result.layout);
  });
});
