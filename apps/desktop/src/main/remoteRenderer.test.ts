import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { remoteRenderer } from "./remoteRenderer";

const server = "http://192.168.1.5:5275", desktop = "https://desktop.example";
const modes = new Map<string, "headless" | "remote">([[server, "headless"], [desktop, "remote"]] as const);
const network = vi.fn(async (_request: Request) => new Response("from server"));
let root: string, serve: ReturnType<typeof remoteRenderer>;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "chalklee-renderer-"));
  const rendererDirectory = path.join(root, "renderer");
  await mkdir(path.join(rendererDirectory, "assets"), { recursive: true });
  await writeFile(path.join(rendererDirectory, "index.html"), '<html><head></head><body>Local editor</body></html>');
  await writeFile(path.join(rendererDirectory, "assets/editor.js"), "local module");
  await writeFile(path.join(root, "outside.js"), "private");
  serve = remoteRenderer({ rendererDirectory }, origin => modes.get(origin), network);
});
afterEach(async () => {
  network.mockClear();
  await rm(root, { recursive: true, force: true });
});

it("uses this installation's editor and the connected computer's settings capabilities", async () => {
  const headless = await (await serve(new Request(server + "/"))).text();
  expect(headless).toContain("Local editor");
  expect(headless).toContain('name="chalklee-server" content="headless"');
  const other = await (await serve(new Request(desktop + "/"))).text();
  expect(other).toContain('name="chalklee-access" content="remote"');
  expect(other).not.toContain("chalklee-server");
  const script = await serve(new Request(server + "/assets/editor.js?v=2"));
  expect(script.headers.get("content-type")).toContain("javascript");
  expect(await script.text()).toBe("local module");
  expect(network).not.toHaveBeenCalled();
});

it("never falls back to the server for missing editor assets or serves files outside the renderer", async () => {
  for (const file of ["/assets/missing.js", "/assets/..%2F..%2Foutside.js"]) {
    expect((await serve(new Request(server + file))).status).toBe(404);
  }
  expect(network).not.toHaveBeenCalled();
});

it("passes paired requests, downloads and workspace page resources through unchanged", async () => {
  const save = new Request(server + "/api/invoke", {
    method: "POST", headers: { Authorization: "Bearer device" }, body: JSON.stringify({ channel: "document:write" })
  });
  for (const request of [save, new Request(server + "/api/events?since=6"), new Request(server + "/api/download/ticket"),
    new Request(desktop + "/pages/lesson/lesson.html"), new Request("https://media.example/assets/image.png")]) {
    expect(await (await serve(request)).text()).toBe("from server");
    expect(network.mock.lastCall?.[0]).toBe(request);
  }
});
