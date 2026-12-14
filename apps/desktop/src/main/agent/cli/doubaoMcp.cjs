// Doubao starts MCP servers over stdio only. Forward this session's requests to ChalkLee's stateless
// run endpoint. Consume the private connection file before the first prompt, outside the working folder.
const fs = require("node:fs");
const http = require("node:http");
const file = require("node:path").join(__dirname, "connection.json");
const { url, token } = JSON.parse(fs.readFileSync(file, "utf8"));
fs.unlinkSync(file);
const endpoint = new URL(url);
if (endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !/^\/mcp\/runs\/[a-f0-9]{32}$/.test(endpoint.pathname)) {
  throw new Error("Invalid ChalkLee run address");
}
const send = message => process.stdout.write(JSON.stringify(message) + "\n");
const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });
const active = new Set();
const lines = require("node:readline").createInterface({ input: process.stdin });
lines.on("line", line => {
  let rpc;
  try { rpc = JSON.parse(line); } catch { return fail(null, -32700, "Invalid JSON"); }
  if (rpc?.id == null) return;
  // The client negotiates older MCP versions with initialize when server/discover is unavailable.
  if (!["initialize", "tools/list", "tools/call"].includes(rpc.method)) return fail(rpc.id, -32601, "Method not found");
  const request = http.request(endpoint, {
    method: "POST", agent: false,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" }
  }, response => {
    let body = "";
    response.setEncoding("utf8");
    response.on("data", part => { body += part; });
    response.on("end", () => {
      if (response.statusCode === 200) {
        try { return send(JSON.parse(body)); } catch { /* report a transport error below */ }
      }
      fail(rpc.id, -32603, "ChalkLee 工具未能返回结果。");
    });
    response.on("error", () => fail(rpc.id, -32603, "ChalkLee 连接已断开。"));
  });
  active.add(request);
  request.on("close", () => active.delete(request));
  request.on("error", () => fail(rpc.id, -32603, "无法连接本次 ChalkLee AI 对话。"));
  request.end(line);
});
lines.on("close", () => { for (const request of active) request.destroy(); });
