import { describe, expect, it } from "vitest";
import { parseServerOptions, serverStatusLines } from "./serverMode";

describe("parseServerOptions", () => {
  it("is null for the desktop app", () => {
    expect(parseServerOptions(["/app/ChalkLee", "试卷.chalklee"])).toBeNull();
  });

  it("reads the workspace relative to where it was started, and the port, in either spelling", () => {
    expect(parseServerOptions(["chalklee", "--headless", "--workspace", "bank", "--port=6000"], "/srv")).toEqual({ workspace: "/srv/bank", port: 6000 });
    expect(parseServerOptions(["chalklee", "--headless", "--workspace=/data/题库"], "/srv")).toEqual({ workspace: "/data/题库" });
    expect(parseServerOptions(["chalklee", "--headless"], "/srv")).toEqual({});
  });

  it("offers only the named folders, in order, with the first one as the default", () => {
    expect(parseServerOptions(["--headless", "--workspace", "甲", "--workspace=乙", "--workspace=甲"], "/srv"))
      .toEqual({ workspace: "/srv/甲", additionalWorkspaces: ["/srv/乙"] });
    expect(() => parseServerOptions(["--headless", "--workspace="])).toThrow("缺少内容");
  });

  it("refuses a port that is not one and a flag missing its value", () => {
    expect(() => parseServerOptions(["chalklee", "--headless", "--port", "80a"])).toThrow("端口 80a 无效");
    expect(() => parseServerOptions(["chalklee", "--headless", "--port", "70000"])).toThrow("无效");
    expect(() => parseServerOptions(["chalklee", "--headless", "--workspace"])).toThrow("--workspace 后面缺少内容");
    expect(() => parseServerOptions(["chalklee", "--headless", "--workspace", "--port", "6000"])).toThrow("--workspace 后面缺少内容");
  });
});

describe("serverStatusLines", () => {
  it("names the addresses and the code, and how to add more devices once one is paired", () => {
    const lines = serverStatusLines({
      workspace: "/srv/题库",
      addresses: [{ kind: "lan", url: "http://192.168.1.5:5275" }, { kind: "tailscale", url: "http://100.64.0.3:5275" }],
      pairing: { code: "012345", expiresAt: 10 * 60_000 }, devices: 0, now: 0
    });
    expect(lines).toEqual([
      "工作区：/srv/题库", "在另一台设备的浏览器或 ChalkLee 中打开：", "  http://192.168.1.5:5275", "  http://100.64.0.3:5275（Tailscale）",
      "配对码：012345（10 分钟内有效）", "还没有配对的设备。"
    ]);
    expect(serverStatusLines({ workspace: "/srv/题库", addresses: [], devices: 2 }).slice(1)).toEqual([
      "这台电脑没有局域网或 Tailscale 地址，其他设备暂时无法连接。", "已配对 2 台设备，可在已配对设备的“设置 > 远程访问”中添加更多设备。"
    ]);
  });
});
