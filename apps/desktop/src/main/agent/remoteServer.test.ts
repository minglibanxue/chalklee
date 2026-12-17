import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalAgentServer } from "./localServer";
import { PAIRING_CODE_ATTEMPTS, PairingCode, RemoteDeviceStore } from "./remoteAccess";

let root: string, server: LocalAgentServer, devices: RemoteDeviceStore, pairing: PairingCode, base: string;
const invoke = vi.fn(async (channel: string) => ({ channel }));
const paired = vi.fn();

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(path.join(tmpdir(), "chalklee-remote-"));
  await writeFile(path.join(root, "index.html"), "<!doctype html><html><head><title>ChalkLee</title></head><body></body></html>");
  devices = new RemoteDeviceStore(path.join(root, "data", "remote-access.json"));
  pairing = new PairingCode();
  server = new LocalAgentServer({ port: 0, token: "test-local-token", rendererDirectory: root, createMcp: () => { throw new Error("no MCP here"); }, invoke, remote: { devices, pairing, paired } });
  await server.start();
  await server.startRemote(0);
  base = `http://127.0.0.1:${server.remotePort}`;
});
afterEach(async () => {
  await server.close();
  await rm(root, { recursive: true, force: true });
});

/** Plain HTTP, so a test can send the Host and Origin a browser elsewhere would. */
function send(pathname: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
  return new Promise<{ status: number; json: any; text: string }>((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const operation = request(`${base}${pathname}`, { method, headers: { ...(payload ? { "Content-Type": "application/json" } : {}), ...headers } }, response => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", chunk => { text += chunk; });
      response.on("end", () => { let json; try { json = JSON.parse(text); } catch { /* not JSON */ } resolve({ status: response.statusCode!, json, text }); });
    });
    operation.on("error", reject);
    operation.end(payload);
  });
}
async function pair(name = "iPad 上的 Safari") {
  const reply = await send("/api/pair", { method: "POST", body: { code: pairing.current().code, name } });
  expect(reply.status).toBe(200);
  return reply.json.token as string;
}
const call = (token: string, channel: string, args: unknown[] = []) =>
  send("/api/invoke", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: { channel, args } });

describe("remote access for other devices", () => {
  it("marks the page it serves and asks an unpaired device to pair before anything else", async () => {
    const page = await send("/");
    expect(page.status).toBe(200);
    expect(page.text).toContain('<head><meta name="chalklee-access" content="remote">');
    const refused = await call("", "workspace:restore");
    expect(refused.status).toBe(401);
    expect(refused.json.unpaired).toBe(true);
    expect((await send("/api/events?since=0")).status).toBe(401);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("pairs with the code shown, once, and keeps only a hash of the device's credential", async () => {
    const { code } = pairing.current();
    const token = await pair();
    expect(paired).toHaveBeenCalledOnce();
    expect((await call(token, "workspace:restore")).json.value).toEqual({ channel: "workspace:restore" });
    expect((await send("/api/device", { headers: { Authorization: `Bearer ${token}` } })).json.name).toBe("iPad 上的 Safari");
    // The code is spent; a second device needs the next one.
    expect((await send("/api/pair", { method: "POST", body: { code } })).status).toBe(400);
    await devices.flush();
    const saved = await readFile(path.join(root, "data", "remote-access.json"), "utf8");
    expect(saved).not.toContain(token);
    const reloaded = new RemoteDeviceStore(path.join(root, "data", "remote-access.json"));
    await reloaded.load();
    expect(reloaded.authenticate(token)?.name).toBe("iPad 上的 Safari");
  });

  it("replaces the code after a few wrong tries", async () => {
    const { code } = pairing.current();
    const wrong = code === "000000" ? "111111" : "000000";
    for (let attempt = 0; attempt < PAIRING_CODE_ATTEMPTS; attempt++) expect((await send("/api/pair", { method: "POST", body: { code: wrong } })).status).toBe(400);
    expect((await send("/api/pair", { method: "POST", body: { code } })).status).toBe(400);
    expect(devices.devices).toHaveLength(0);
  });

  it("refuses a device once it is removed", async () => {
    const token = await pair();
    expect((await call(token, "workspace:restore")).status).toBe(200);
    await devices.remove(devices.devices[0].id);
    const refused = await call(token, "workspace:restore");
    expect(refused.status).toBe(401);
    expect(refused.json.unpaired).toBe(true);
  });

  it("serves no agent MCP and keeps another device off this computer's screen, dialogs and clipboard", async () => {
    const token = await pair();
    expect((await send("/mcp", { method: "POST", headers: { Authorization: "Bearer test-local-token" }, body: {} })).status).toBe(404);
    for (const channel of ["document:open-in-app", "workspace:reveal-entry", "workspace:copy-path", "chalklee:choose-image", "chalklee:export-pdf", "conversion:copy-instruction"]) {
      const refused = await call(token, channel);
      expect(refused.status).toBe(400);
      expect(refused.json.error).toContain("这台电脑");
    }
    expect((await call(token, "chalklee:download", [{ format: "pdf" }])).status).toBe(200);
    expect((await call(token, "ai:save-settings")).status).toBe(400);
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual(["chalklee:download"]);
    // The local credential for this computer's own browser opens nothing here.
    expect((await call("test-local-token", "workspace:restore")).status).toBe(401);
  });

  it("answers only under an address or a Tailscale name, and never a Funnel request from the internet", async () => {
    const token = await pair();
    const headers = (extra: Record<string, string>) => ({ Authorization: `Bearer ${token}`, ...extra });
    expect((await send("/", { headers: { Host: "attacker.example:5275" } })).status).toBe(403);
    expect((await send("/", { headers: { Host: "[fd7a:115c:a1e0::1]:5275" } })).status).toBe(200);
    expect((await send("/", { headers: { Host: "laptop.tail1234.ts.net" } })).status).toBe(200);
    expect((await send("/api/events?since=0", { headers: headers({ Host: "192.168.1.8:5275", Origin: "https://example.org" }) })).status).toBe(403);
    expect((await send("/api/events?since=0", { headers: headers({ Host: "192.168.1.8:5275", Origin: "http://192.168.1.8:5275" }) })).status).toBe(200);
    expect((await send("/", { headers: { "Tailscale-Funnel-Request": "?1" } })).status).toBe(403);
  });

  it("slows down a source that keeps sending wrong credentials", async () => {
    for (let attempt = 0; attempt < 10; attempt++) await send("/api/events?since=0", { headers: { Authorization: `Bearer ${"0".repeat(64)}` } });
    expect((await send("/api/pair", { method: "POST", body: { code: pairing.current().code } })).status).toBe(429);
  });

  it("stops listening when switched off, leaving this computer's own browser editor", async () => {
    await server.stopRemote();
    expect(server.remoteListening).toBe(false);
    await expect(send("/")).rejects.toThrow();
    expect((await fetch(`${server.origin}/api/events`, { headers: { Authorization: "Bearer test-local-token" } })).status).toBe(200);
  });
});

describe("the editor page in a development run", () => {
  it("comes from the renderer's development server, for this computer's browser and for paired devices", async () => {
    const vite = createServer((incoming, response) => {
      if (incoming.url === "/") { response.writeHead(200, { "Content-Type": "text/html" }); response.end("<!doctype html><html><head><script type=\"module\" src=\"/@vite/client\"></script></head></html>"); return; }
      response.writeHead(incoming.url === "/src/main.tsx" ? 200 : 404, { "Content-Type": "text/javascript" }); response.end("export {};");
    });
    await new Promise<void>(resolve => vite.listen(0, "127.0.0.1", resolve));
    const address = vite.address() as { port: number };
    const dev = new LocalAgentServer({ port: 0, token: "dev-token", rendererDirectory: path.join(root, "missing"), devRendererUrl: `http://127.0.0.1:${address.port}`,
      createMcp: () => { throw new Error("no MCP here"); }, invoke, remote: { devices, pairing } });
    try {
      const local = (await dev.start()).origin;
      const page = await fetch(local);
      expect(page.status).toBe(200);
      expect(await page.text()).not.toContain("chalklee-access");
      expect((await fetch(`${local}/src/main.tsx`)).headers.get("content-type")).toBe("text/javascript");
      await dev.startRemote(0);
      base = `http://127.0.0.1:${dev.remotePort}`;
      expect((await send("/")).text).toContain('<head><meta name="chalklee-access" content="remote"><script');
    } finally {
      await dev.close();
      vite.close();
    }
  });
});

describe("a server without a window", () => {
  it("marks its page and lets paired devices change the settings it has no window for, and those only", async () => {
    const headless = new LocalAgentServer({ port: 0, token: "server-token", rendererDirectory: root, createMcp: () => { throw new Error("no MCP here"); }, invoke,
      remote: { devices, pairing }, server: { settings: new Set(["ai:save-service"]) } });
    try {
      await headless.start();
      await headless.startRemote(0);
      base = `http://127.0.0.1:${headless.remotePort}`;
      expect((await send("/")).text).toContain('<meta name="chalklee-access" content="remote"><meta name="chalklee-server" content="headless">');
      const token = await pair();
      expect((await call(token, "ai:save-service", [{}])).json.value).toEqual({ channel: "ai:save-service" });
      expect((await call(token, "ai:reveal-key", ["x"])).status).toBe(400);
      // This computer's own browser editor is not a paired device.
      const local = await fetch(`${headless.origin}/api/invoke`, { method: "POST", headers: { Authorization: "Bearer server-token", "Content-Type": "application/json" }, body: JSON.stringify({ channel: "ai:save-service", args: [] }) });
      expect(local.status).toBe(400);
    } finally { await headless.close(); }
  });

  it("is not offered by a desktop's remote access", async () => {
    expect((await send("/")).text).not.toContain("chalklee-server");
    const token = await pair();
    expect((await call(token, "ai:save-service", [{}])).status).toBe(400);
  });
});
