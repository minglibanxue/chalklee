import path from "node:path";

/**
 * ChalkLee started with `--headless`: no window, one or more workspaces, reached by paired devices over the LAN or Tailscale.
 * Run that way on a computer nobody sits at, such as a Linux server.
 */
export interface ServerOptions {
  /** The workspace to open; the one last opened when absent. */
  workspace?: string;
  additionalWorkspaces?: string[];
  /** The port other devices open; remote access's usual one when absent. */
  port?: number;
}

/** A flag's value, written `--name value` or `--name=value`. */
function flagValues(argv: readonly string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === name) {
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) throw new Error(`${name} 后面缺少内容。`);
      values.push(next);
      index++;
    } else if (argument.startsWith(`${name}=`)) {
      const value = argument.slice(name.length + 1);
      if (!value) throw new Error(`${name} 后面缺少内容。`);
      values.push(value);
    }
  }
  return values;
}

/** The server options on the command line, or null for the desktop app. */
export function parseServerOptions(argv: readonly string[], cwd = process.cwd()): ServerOptions | null {
  if (!argv.includes("--headless")) return null;
  const [workspace, ...additionalWorkspaces] = new Set(flagValues(argv, "--workspace").map(folder => path.resolve(cwd, folder)));
  const [portText] = flagValues(argv, "--port");
  const port = portText === undefined ? undefined : Number(portText);
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error(`端口 ${portText} 无效，请写 1 到 65535 之间的数字。`);
  return { ...(workspace ? { workspace } : {}), ...(additionalWorkspaces.length ? { additionalWorkspaces } : {}), ...(port ? { port } : {}) };
}

/** What the server prints when it starts, and again with each new pairing code until a device is paired. */
export function serverStatusLines(state: {
  workspace: string;
  addresses: readonly { kind: "lan" | "tailscale"; url: string }[];
  pairing?: { code: string; expiresAt: number };
  devices: number;
  now?: number;
}): string[] {
  const lines = [`工作区：${state.workspace}`];
  if (state.addresses.length) {
    lines.push("在另一台设备的浏览器或 ChalkLee 中打开：");
    for (const address of state.addresses) lines.push(`  ${address.url}${address.kind === "tailscale" ? "（Tailscale）" : ""}`);
  } else lines.push("这台电脑没有局域网或 Tailscale 地址，其他设备暂时无法连接。");
  if (state.pairing) {
    const minutes = Math.max(1, Math.ceil((state.pairing.expiresAt - (state.now ?? Date.now())) / 60_000));
    lines.push(`配对码：${state.pairing.code}（${minutes} 分钟内有效）`);
  }
  lines.push(state.devices ? `已配对 ${state.devices} 台设备，可在已配对设备的“设置 > 远程访问”中添加更多设备。` : "还没有配对的设备。");
  return lines;
}
