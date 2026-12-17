import { describe, expect, it } from "vitest";
import { isRemoteAccessPage, parseRemoteConnections, rememberRemoteConnection, remoteConnectionName, remoteConnectionOrigin } from "./remoteConnections";

describe("remoteConnectionOrigin", () => {
  it("takes the address as shown in the other computer's settings, a scanned link, or the bare host", () => {
    expect(remoteConnectionOrigin(" 192.168.1.5:5275 ")).toBe("http://192.168.1.5:5275");
    expect(remoteConnectionOrigin("192.168.1.5")).toBe("http://192.168.1.5:5275");
    expect(remoteConnectionOrigin("http://192.168.1.5:5275/#pair=012345")).toBe("http://192.168.1.5:5275");
    expect(remoteConnectionOrigin("laptop.tail1234.ts.net")).toBe("http://laptop.tail1234.ts.net:5275");
    expect(remoteConnectionOrigin("[fd7a:115c::1]:5275")).toBe("http://[fd7a:115c::1]:5275");
    // A full address keeps its own port, such as HTTPS from Tailscale's own serving.
    expect(remoteConnectionOrigin("https://laptop.tail1234.ts.net")).toBe("https://laptop.tail1234.ts.net");
  });

  it("says what is wrong with an address it cannot open", () => {
    expect(() => remoteConnectionOrigin("  ")).toThrow("请输入");
    expect(() => remoteConnectionOrigin("ftp://192.168.1.5")).toThrow("http://");
    expect(() => remoteConnectionOrigin("http://a b")).toThrow("地址格式不对");
    expect(() => remoteConnectionOrigin("http://me:secret@192.168.1.5")).toThrow("地址格式不对");
  });
});

describe("remembered connections", () => {
  it("puts the one opened first, once, and reads back only addresses it could open", () => {
    const list = rememberRemoteConnection([{ url: "http://a:5275", openedAt: 1 }, { url: "http://b:5275", openedAt: 2 }], "http://b:5275", 3);
    expect(list).toEqual([{ url: "http://b:5275", openedAt: 3 }, { url: "http://a:5275", openedAt: 1 }]);
    expect(parseRemoteConnections([...list, { url: "http://a:5275" }, { url: "file:///etc" }, "x", { url: "http://c:5275/path" }])).toEqual(list);
    expect(parseRemoteConnections(null)).toEqual([]);
    expect(remoteConnectionName("http://192.168.1.5:5275")).toBe("192.168.1.5:5275");
  });

  it("knows remote access by the mark on its page", () => {
    expect(isRemoteAccessPage('<head><meta name="chalklee-access" content="remote"><title>')).toBe(true);
    expect(isRemoteAccessPage("<head><title>Router</title>")).toBe(false);
  });
});
