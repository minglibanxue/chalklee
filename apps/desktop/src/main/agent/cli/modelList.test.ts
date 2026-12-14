import { describe, expect, it } from "vitest";
import { addCodeBuddyModel, parseModelList, type CliCatalog } from "./modelList";
import { cliLaunch } from "./agents";

const input = { model: "example", systemPrompt: "", prompt: "", images: [], mcp: { url: "", token: "" }, tools: [], directory: "" };

describe("command-line model lists", () => {
  it("reads OpenCode's multiline model details, including variants with no reasoning", () => {
    const catalog: CliCatalog = { models: new Map() };
    const info = { api: { id: "example" }, variants: { high: {}, none: {}, low: {}, other: {} } };
    parseModelList(catalog, "opencode", ["service/example", ...JSON.stringify(info, null, 2).split("\n"), "service/simple", "{}", "service/plain"]);
    expect([...catalog.models.keys()]).toEqual(["service/example", "service/simple", "service/plain"]);
    expect(catalog.models.get("service/example")?.levels).toEqual(["off", "low", "high"]);
    expect(catalog.models.get("service/plain")?.levels).toEqual([]);
    expect(cliLaunch({ ...input, provider: "opencode", reasoning: "off" }).args.slice(-2)).toEqual(["--variant", "none"]);
    expect(cliLaunch({ ...input, provider: "opencode", reasoning: "low" }).args.slice(-2)).toEqual(["--variant", "low"]);
  });

  it("keeps Qoder models without reported effort on default and reads advertised options", () => {
    const catalog: CliCatalog = { models: new Map() };
    parseModelList(catalog, "qoder", ["ID  Name", "auto  Auto", "* example  Example (effort: low / high / max)", "another - Example"]);
    expect([...catalog.models.keys()]).toEqual(["auto", "example", "another"]);
    expect(catalog.current).toBe("example");
    expect(catalog.models.get("example")?.levels).toEqual(["low", "high", "max"]);
    expect(catalog.models.get("auto")?.levels).toEqual([]);
    expect(cliLaunch({ ...input, provider: "qoder", reasoning: "high" }).args.slice(-2)).toEqual(["--reasoning-effort", "high"]);
    expect(cliLaunch({ ...input, provider: "qoder" }).args).not.toContain("--reasoning-effort");
  });

  it("offers 不思考 for CodeBuddy models that think, which a run switches off through CodeBuddy's own setting", () => {
    const catalog: CliCatalog = { models: new Map() };
    const effort = (...values: string[]) => values.map(value => ({ value, name: value }));
    addCodeBuddyModel(catalog, { modelId: "deepseek-v4.1-flash", _meta: { supportsReasoning: true, effortOptions: effort("low", "high", "max") } });
    addCodeBuddyModel(catalog, { modelId: "hy4flash", _meta: { supportsReasoning: true, effortOptions: effort("high") } });
    addCodeBuddyModel(catalog, { modelId: "plain", _meta: { supportsReasoning: false } });
    expect(catalog.models.get("deepseek-v4.1-flash")?.levels).toEqual(["off", "low", "high", "max"]);
    expect(catalog.models.get("hy4flash")?.levels).toEqual(["off", "high"]);
    expect(catalog.models.get("plain")?.levels).toEqual([]);

    const settings = (reasoning?: "off" | "low") => {
      const { args } = cliLaunch({ ...input, provider: "codebuddy", reasoning });
      return { thinking: JSON.parse(args[args.indexOf("--settings") + 1]).alwaysThinkingEnabled, effort: args.includes("--effort") ? args[args.indexOf("--effort") + 1] : undefined };
    };
    expect(settings("off")).toEqual({ thinking: false, effort: undefined });
    expect(settings("low")).toEqual({ thinking: undefined, effort: "low" });
    expect(settings()).toEqual({ thinking: undefined, effort: undefined });
  });

  it("passes extended modes only when selected for Codex", () => {
    for (const reasoning of ["ultra", "persistent"] as const) {
      expect(cliLaunch({ ...input, provider: "codex", reasoning }).args).toContain(`model_reasoning_effort="${reasoning}"`);
    }
    expect(cliLaunch({ ...input, provider: "codex" }).args.join(" ")).not.toContain("model_reasoning_effort");
  });
});
