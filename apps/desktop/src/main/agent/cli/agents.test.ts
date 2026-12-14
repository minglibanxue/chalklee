import { describe, expect, it } from "vitest";
import { cliLaunch, codexConfigServers } from "./agents";

const run = { url: "http://127.0.0.1:5274/mcp/runs/r1", token: "t" };

describe("Codex with ChalkLee AI's tools", () => {
  it("finds the MCP servers a Codex config sets up, not their sub-tables", () => {
    const config = [
      "model = \"gpt-5\"",
      "[mcp_servers.chalklee]", "command = \"/Applications/ChalkLee.app/Contents/MacOS/ChalkLee\"", "[mcp_servers.chalklee.env]", "ELECTRON_RUN_AS_NODE = \"1\"",
      "[mcp_servers.\"my notes\"] # quoted", "url = \"http://example.com\"",
      "[mcp_servers.computer-use]", "enabled = false",
      "[memories]"
    ].join("\n");
    expect(codexConfigServers(config)).toEqual(["chalklee", "my notes", "computer-use"]);
  });

  it("serves the run under a name of its own and switches the person's servers off, with settings Codex still has", () => {
    const { args } = cliLaunch({
      provider: "codex", model: "default", systemPrompt: "系统", prompt: "你好", images: [], mcp: run, tools: ["workspace_list"], directory: "/tmp/run",
      codexServers: ["chalklee", "my notes"]
    });
    const settings = args.flatMap((arg, index) => args[index - 1] === "-c" ? [arg] : []);
    expect(settings).toContain("mcp_servers.chalklee.enabled=false");
    expect(settings).toContain('mcp_servers."my notes".enabled=false');
    expect(settings).toContain(`mcp_servers.chalklee_run.url=${JSON.stringify(run.url)}`);
    expect(settings).toContain('mcp_servers.chalklee_run.default_tools_approval_mode="approve"');
    // Codex 0.170 and later refuse a setting they no longer have.
    expect(settings.some(setting => setting.startsWith("tools.view_image"))).toBe(false);
  });
});
