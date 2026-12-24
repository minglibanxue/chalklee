/** What a host answers to a request its version does not know. */
export const UNSUPPORTED_REQUEST = "不支持的浏览器操作。";
/** The same, in a desktop window: its editor comes with this computer's ChalkLee and can be newer than the host's. */
export const HOST_OUTDATED = "请先更新远程电脑上的 ChalkLee。";

/** Only the local desktop shell owns these choices. A page cannot ask for keys or a launch command. */
export interface RemoteAiAddress {
  page: string;
  root: string;
  token: string;
}
/**
 * Which workspace this computer's external AI apps use, as one paired window may know it: never another's name or path.
 * "paused": the window they were sent to is gone. "off": outside connections are off on this computer.
 */
export type ExternalAiUse = "here" | "local" | "other" | "paused" | "off";
export interface RemoteAiState {
  external: boolean;
  use: ExternalAiUse;
}
/** "resume" only takes up again what "pause" stopped for the same window and workspace. */
export type RemoteAiAction = "status" | "external" | "pause" | "resume" | "leave";
export interface RemoteAiWindow {
  control(address: RemoteAiAddress, action: RemoteAiAction, enabled?: boolean): Promise<RemoteAiState>;
  /** Shows 外部 AI 连接 in this computer's own ChalkLee window, where apps are added and connections allowed. */
  openSettings(): Promise<void>;
  onChange(listener: () => void): () => void;
}
