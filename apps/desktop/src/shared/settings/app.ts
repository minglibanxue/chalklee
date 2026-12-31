import type { ExternalAiUse } from "../remoteAi";

/** How an agent app starts the stdio bridge to ChalkLee's local MCP server. */
export interface McpLaunchConfig {
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface McpSettingsView {
  /** The remote workspace this computer's external AI apps were sent to; absent while they use the local one. */
  remoteTarget?: string;
  /** Its window is closed or disconnected: the apps are refused until a workspace is chosen again. */
  remotePaused?: boolean;
  /** Only in a window on another computer's workspace. */
  externalAiUse?: ExternalAiUse;
  enabled: boolean;
  /** The local server is listening; MCP requests are refused while disabled. */
  running: boolean;
  url: string;
  error?: string;
  launch: McpLaunchConfig;
  /** Windows only: the command or an argument still has spaces or symbols that some agent apps cannot pass on. */
  launchUnsafe?: boolean;
  /** Agent conversions that would lose their connection if MCP is turned off. */
  activeAgentConversions: number;
  platform: string;
}

/** Other devices opening this computer's workspace in a browser, over the LAN or Tailscale. */
export interface RemoteAccessView {
  enabled: boolean;
  /** Recent folders the host has also chosen to share. Only shown on the host. */
  sharedWorkspaces?: readonly string[];
  /** Listening for other devices. */
  running: boolean;
  error?: string;
  /** Addresses other devices can open, LAN first. */
  addresses: { kind: "lan" | "tailscale"; url: string }[];
  /** The code a new device types, shown only while running. */
  pairing?: { code: string; expiresAt: number };
  devices: { id: string; name: string; pairedAt: number; lastSeenAt?: number }[];
}

export interface AboutInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  os: string;
  arch: string;
  dataDirectory: string;
}

export interface AppUpdateRelease {
  version: string;
  tagName: string;
  title?: string;
  publishedAt?: string;
  notes?: string;
  releaseUrl: string;
  /** Matching installer asset for this computer when published on the release. */
  downloadUrl?: string;
  assetName?: string;
  assetSize?: number;
}

export type AppUpdateStatus = "idle" | "checking" | "available" | "up-to-date" | "error";
export type AppUpdateAction = "download" | "cancel" | "install" | "manual" | "reveal";

export interface AppUpdateState {
  currentVersion: string;
  status: AppUpdateStatus;
  /** A failed install survives the silent check that restores the retry action. */
  installError?: string;
  checkedAt?: string;
  release?: AppUpdateRelease;
  transfer?: {
    phase: "available" | "downloading" | "paused" | "failed" | "invalid" | "ready" | "preparing";
    received: number;
    restart: boolean;
    /** The extra action available after a Windows install or launch failure. */
    fallback?: "manual" | "reveal";
    error?: string;
  };
  /** Version whose unobtrusive badge was dismissed until a newer release ships. */
  dismissedVersion?: string;
  error?: string;
}

export function hasUnseenAppUpdate(state: AppUpdateState | null | undefined): boolean {
  return Boolean(state && state.status === "available" && state.release && state.dismissedVersion !== state.release.version);
}

export const MCP_SERVER_NAME = "chalklee";

export function mcpServersJson(launch: McpLaunchConfig): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: launch } }, null, 2);
}

function shellQuote(value: string, platform: string): string {
  if (platform === "win32") return `"${value.replaceAll('"', '\\"')}"`;
  return /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}

export function mcpClaudeCodeCommand(launch: McpLaunchConfig, platform: string): string {
  const env = Object.entries(launch.env).map(([key, value]) => `--env ${shellQuote(`${key}=${value}`, platform)}`);
  return ["claude mcp add --scope user --transport stdio", ...env, MCP_SERVER_NAME, "--", shellQuote(launch.command, platform), ...launch.args.map(value => shellQuote(value, platform))].join(" ");
}
