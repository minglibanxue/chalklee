// Doubao starts MCP servers over stdio only. Forward this session's requests to ChalkLee's stateless
// run endpoint. Consume the private connection file before the first prompt, outside the working folder.
const fs = require("node:fs");
const http = require("node:http");
const stage = value => {
  if (process.platform !== "win32") return;
  try { fs.writeFileSync(__filename + ".state", value, { mode: 0o600 }); } catch { /* Diagnostics are optional. */ }
};
stage("start");
const serverInfo = { name: "chalklee", version: "1" };
const capabilities = { tools: { listChanged: false } };
const privateResult = { resultType: "complete", ttlMs: 0, cacheScope: "private" };
const modern = "2026-07-28";
const legacy = "2025-11-25";
let connection;
function openConnection() {
  const file = __filename + ".json";
  const { url, token, socketPath } = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.unlinkSync(file);
  const endpoint = new URL(url);
  if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !/^\/mcp\/runs\/[a-f0-9]{32}$/.test(endpoint.pathname)) {
    throw new Error("Invalid ChalkLee run address");
  }
  if (socketPath !== undefined && (typeof socketPath !== "string" || !(process.platform === "win32"
    ? /^\\\\\.\\pipe\\chalklee-[a-f0-9]{32}$/.test(socketPath)
    : socketPath === require("node:path").join(__dirname, "tools.sock")))) {
    throw new Error("Invalid ChalkLee run pipe");
  }
  return { endpoint, token, socketPath };
}
const send = message => process.stdout.write(JSON.stringify(message) + "\n");
const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
const active = new Set();
const lines = require("node:readline").createInterface({ input: process.stdin });
lines.on("line", line => {
  let rpc;
  try { rpc = JSON.parse(line); } catch { return fail(null, -32700, "Invalid JSON"); }
  if (rpc?.id == null) return;
  // Doubao probes the modern protocol first. Neither handshake needs HTTP or the run's one-use credential.
  const reply = result => send({ jsonrpc: "2.0", id: rpc.id, result });
  if (rpc.method === "server/discover") {
    stage("discover");
    return reply({ ...privateResult, supportedVersions: [modern, legacy], capabilities, _meta: { "io.modelcontextprotocol/serverInfo": serverInfo } });
  }
  if (rpc.method === "initialize") {
    stage("initialize");
    const version = rpc.params?.protocolVersion;
    const protocolVersion = ["2024-11-05", "2025-03-26", "2025-06-18"].includes(version) ? version : legacy;
    return reply({ protocolVersion, capabilities, serverInfo });
  }
  if (!["tools/list", "tools/call"].includes(rpc.method)) return fail(rpc.id, -32601, "Method not found");
  const listing = rpc.method === "tools/list";
  if (listing) stage("list");
  try { connection ??= openConnection(); }
  catch { stage("credentials"); return fail(rpc.id, -32603, "无法读取本次 ChalkLee AI 连接。"); }
  forward(line, rpc, connection);
});

function forward(line, rpc, channel, pipeError) {
  const { endpoint, token, socketPath } = channel;
  const listing = rpc.method === "tools/list";
  const current = rpc.params?._meta?.["io.modelcontextprotocol/protocolVersion"] === modern;
  if (listing) stage("request");
  let responded = false;
  const request = http.request(endpoint, {
    method: "POST", agent: false, socketPath,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }
  }, response => {
    responded = true;
    let body = "";
    response.setEncoding("utf8");
    response.on("data", part => { body += part; });
    response.on("end", () => {
      if (response.statusCode === 200) {
        try {
          const message = JSON.parse(body);
          if (message.result && current) Object.assign(message.result, listing ? privateResult : { resultType: "complete" });
          if (listing) stage(message.result?.tools ? "ready" : "invalid");
          return send(message);
        } catch { /* report a transport error below */ }
      }
      if (listing) stage(response.statusCode === 200 ? "invalid" : "http-" + response.statusCode);
      fail(rpc.id, -32603, "ChalkLee 工具未能返回结果。");
    });
    response.on("error", () => fail(rpc.id, -32603, "ChalkLee 连接已断开。"));
  });
  active.add(request);
  request.on("close", () => active.delete(request));
  request.on("error", error => {
    if (lines.closed || responded) return;
    const code = /^[A-Z_]{1,32}$/.test(error.code) ? error.code : "UNKNOWN";
    const step = (socketPath ? "pipe-" : "tcp-") + code;
    // Only discovery is safe to repeat. A tool call could already have changed a document.
    if (listing && socketPath && channel.socketPath === socketPath) {
      stage(step);
      channel.socketPath = undefined;
      return forward(line, rpc, channel, step);
    }
    const detail = pipeError ? pipeError + "/" + step : step;
    if (listing) stage(detail);
    fail(rpc.id, -32603, "无法连接本次 ChalkLee AI 对话（" + detail + "）。");
  });
  request.end(line);
}
lines.on("close", () => { for (const request of active) request.destroy(); });
