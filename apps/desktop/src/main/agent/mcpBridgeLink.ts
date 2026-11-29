import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/** What agent-connection.json says about the running ChalkLee. */
export interface BridgeConnection { mcpUrl: string; token: string; pid?: number }

/** ChalkLee is not running: no connection file, its process has exited, or nothing listens at its address. */
export class ChalkLeeNotRunning extends Error {
  /** The message names what to do next, for the agent to pass on; `brief` only says what happened. */
  constructor(message = "ChalkLee 没有打开，请先打开 ChalkLee 再重试这一步。", readonly brief = "ChalkLee 没有打开") {
    super(message);
    this.name = "ChalkLeeNotRunning";
  }
}

export const errorCode = (error: unknown) => {
  const candidate = error as { code?: unknown; cause?: { code?: unknown } } | null;
  return candidate?.code ?? candidate?.cause?.code;
};

/** The request never reached a ChalkLee that could act on it, so sending it again cannot repeat a change. */
export function undelivered(error: unknown) {
  const code = errorCode(error);
  return code === "ECONNREFUSED" || code === 401;
}

const sameConnection = (a: BridgeConnection, b: BridgeConnection) => a.mcpUrl === b.mcpUrl && a.token === b.token && a.pid === b.pid;

export interface BridgeLinkOptions<R> {
  /** The connection file, or null while there is none (or ChalkLee is still writing it). */
  read(): Promise<BridgeConnection | null>;
  open(connection: BridgeConnection): Promise<R>;
  close(remote: R): Promise<void>;
  alive(pid: number): boolean;
  /** Starts ChalkLee; absent where the bridge would open the wrong app or data (development builds, another data directory). */
  launch?: () => Promise<void>;
  wait(ms: number): Promise<void>;
  now?: () => number;
  launchTimeoutMs?: number;
  /** A new ChalkLee was reached: at startup, after it restarted, or after the bridge opened it. */
  attached?: (remote: R) => void;
}

/**
 * The bridge's link to the desktop app, which outlives any one ChalkLee: each launch writes a new address and token,
 * so the connection file is read again before every request and a restarted app is reached without the agent reconnecting.
 */
export class BridgeLink<R> {
  private current: { connection: BridgeConnection; remote: R } | null = null;
  private attaching: Promise<R> | null = null;
  private launching: Promise<R> | null = null;

  constructor(private readonly options: BridgeLinkOptions<R>) {}

  get connected(): R | null { return this.current?.remote ?? null; }
  get canLaunch() { return Boolean(this.options.launch); }

  /** The running ChalkLee; with `launch`, opens it when it is not running and waits until it can answer. */
  async remote(launch = false): Promise<R> {
    try { return await this.attachOnce(); }
    catch (error) {
      if (!launch || !this.options.launch || !(error instanceof ChalkLeeNotRunning)) throw error;
      return this.launching ??= this.launchAndAttach().finally(() => { this.launching = null; });
    }
  }

  /** Runs a request, sending it once more when it could not have reached ChalkLee because ChalkLee had just restarted or quit. */
  async run<T>(request: (remote: R) => Promise<T>): Promise<T> {
    const remote = await this.remote(true);
    try { return await request(remote); }
    catch (error) {
      if (!undelivered(error)) throw error;
      this.drop(remote);
      return request(await this.remote(true));
    }
  }

  async close() {
    const current = this.current;
    this.current = null;
    if (current) await this.options.close(current.remote).catch(() => undefined);
  }

  private drop(remote: R) {
    if (this.current?.remote !== remote) return;
    this.current = null;
    void this.options.close(remote).catch(() => undefined);
  }

  private attachOnce(): Promise<R> {
    return this.attaching ??= this.attach().finally(() => { this.attaching = null; });
  }

  private async attach(): Promise<R> {
    const connection = await this.options.read();
    const running = connection && (connection.pid === undefined || this.options.alive(connection.pid));
    const current = this.current;
    if (current && running && sameConnection(current.connection, connection)) return current.remote;
    if (current) this.drop(current.remote);
    if (!running) throw new ChalkLeeNotRunning();
    let remote: R;
    try { remote = await this.options.open(connection); }
    catch (error) {
      if (errorCode(error) === "ECONNREFUSED") throw new ChalkLeeNotRunning();
      throw error;
    }
    this.current = { connection, remote };
    this.options.attached?.(remote);
    return remote;
  }

  private async launchAndAttach(): Promise<R> {
    try { await this.options.launch!(); }
    catch { throw new ChalkLeeNotRunning("没能自动打开 ChalkLee，请手动打开后再重试这一步。", "没能自动打开 ChalkLee"); }
    const now = this.options.now ?? Date.now;
    const deadline = now() + (this.options.launchTimeoutMs ?? 60_000);
    for (;;) {
      await this.options.wait(500);
      try { return await this.attachOnce(); }
      catch (error) {
        if (!(error instanceof ChalkLeeNotRunning)) throw error;
        if (now() >= deadline) throw new ChalkLeeNotRunning("已经打开 ChalkLee，但一分钟内没能连上。请确认 ChalkLee 已正常打开，再重试这一步。", "已经打开 ChalkLee，但一分钟内没能连上");
      }
    }
  }
}

/**
 * How the installed bridge reopens its own app. Null for development builds and for a data directory other than the
 * app's default, where launching would open a different app or different data from the one the agent was set up with.
 */
export function bridgeLaunchTarget(options: { execPath: string; script: string; connectionPath: string; defaultDirectory: string; platform?: NodeJS.Platform }): { command: string; args: string[] } | null {
  const platform = options.platform ?? process.platform;
  const paths = platform === "win32" ? path.win32 : path.posix;
  const same = (a: string, b: string) => platform === "win32" ? paths.resolve(a).toLowerCase() === paths.resolve(b).toLowerCase() : paths.resolve(a) === paths.resolve(b);
  if (!same(paths.dirname(options.connectionPath), options.defaultDirectory)) return null;
  if (platform === "darwin") {
    const bundle = /^(.+\.app)\/Contents\/MacOS\/[^/]+$/.exec(options.execPath)?.[1];
    if (!bundle || !same(options.script, paths.join(bundle, "Contents", "Resources", "mcp-bridge.mjs"))) return null;
    // -g: open behind the agent app the teacher is working in.
    return { command: "open", args: ["-g", bundle] };
  }
  if (!same(options.script, paths.join(paths.dirname(options.execPath), "resources", "mcp-bridge.mjs"))) return null;
  return { command: options.execPath, args: [] };
}

/** The tools, resources and prompts ChalkLee last offered, so an agent sees them even when it starts before ChalkLee. */
export interface BridgeCatalog { version: string; instructions?: string; tools: unknown[]; resources: unknown[]; prompts: unknown[] }

export async function readBridgeCatalog(file: string): Promise<BridgeCatalog | null> {
  try {
    const value = JSON.parse(await readFile(file, "utf8")) as Partial<BridgeCatalog>;
    if (typeof value.version !== "string" || !Array.isArray(value.tools) || !value.tools.length) return null;
    return {
      version: value.version, tools: value.tools,
      resources: Array.isArray(value.resources) ? value.resources : [], prompts: Array.isArray(value.prompts) ? value.prompts : [],
      ...(typeof value.instructions === "string" ? { instructions: value.instructions } : {})
    };
  } catch { return null; }
}

/** Several agent apps may run a bridge at once; each writes a whole file and renames it into place. */
export async function writeBridgeCatalog(file: string, catalog: BridgeCatalog) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.next`;
  try {
    await writeFile(temporary, JSON.stringify(catalog), { mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
