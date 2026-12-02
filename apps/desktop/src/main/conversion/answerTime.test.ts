import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { runImportAgent } from "./model";

const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", model: "test", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

describe("the time for a short question", () => {
  let server: Server | undefined;
  afterEach(() => { server?.closeAllConnections(); server?.close(); });
  /** Asks a service on this computer, which answers each request in its turn. */
  async function ask(answer: (response: ServerResponse) => void, answerTimeoutMs?: number, signal = new AbortController().signal, isLate?: (elapsedMs: number) => boolean) {
    server = createServer((request, response) => { request.resume(); answer(response); });
    await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    return runImportAgent({ model: "test", baseUrl, apiKey: "not-a-key", answerTimeoutMs, isLate }, "问题", [], signal, "提示", undefined, "test", "json");
  }
  const begin = (response: ServerResponse) => { response.writeHead(200, { "content-type": "text/event-stream" }); response.flushHeaders(); };

  it("covers an answer that never begins, and one that stops after its headers or its first words", async () => {
    for (const answer of [() => {}, begin, (response: ServerResponse) => { begin(response); response.write(chunk({ role: "assistant", content: "{" })); }]) {
      const started = Date.now();
      await expect(ask(answer, 200)).rejects.toThrow(/abort|time|超时/i);
      expect(Date.now() - started).toBeLessThan(3000);
      server!.closeAllConnections(); server!.close();
    }
  });

  it("leaves an answer that comes in time alone", async () => {
    await expect(ask(response => {
      begin(response);
      response.write(chunk({ role: "assistant", content: "{\"kind\":" }));
      setTimeout(() => response.end(`${chunk({ content: "\"text\"}" })}${chunk({}, "stop")}data: [DONE]\n\n`), 50);
    }, 2000)).resolves.toBe("{\"kind\":\"text\"}");
  });

  it("can be decided while the request runs, which is asked no longer once the answer has come", async () => {
    const started = Date.now();
    let late = false;
    setTimeout(() => { late = true; }, 1200);
    await expect(ask(begin, undefined, undefined, () => late)).rejects.toThrow(/abort|time|超时/i);
    expect(Date.now() - started).toBeGreaterThan(1100);
    expect(Date.now() - started).toBeLessThan(5000);
    server!.closeAllConnections(); server!.close();

    let asked = 0;
    await expect(ask(response => {
      begin(response);
      response.end(`${chunk({ role: "assistant", content: "{}" })}${chunk({}, "stop")}data: [DONE]\n\n`);
    }, undefined, undefined, () => { asked++; return false; })).resolves.toBe("{}");
    await new Promise(resolve => setTimeout(resolve, 1500));
    expect(asked).toBe(0);
  });

  it("ends with the teacher's own reason when the conversion is stopped first", async () => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(new Error("已停止转换")), 100);
    await expect(ask(begin, 5000, stop.signal)).rejects.toThrow("已停止转换");
  });
});
