/** Only the local desktop shell owns these choices. A page cannot ask for keys or a launch command. */
export interface RemoteAiAddress {
  page: string;
  root: string;
  token: string;
}
export interface RemoteAiState {
  external: boolean;
  models: boolean;
  disconnected?: boolean;
  assistant?: string;
  conversion?: string;
}
export type RemoteAiAction = "status" | "external" | "models" | "pause" | "leave";
export interface RemoteAiControls {
  status(): Promise<RemoteAiState>;
  change(action: "models" | "external", enabled: boolean): Promise<RemoteAiState>;
}
export interface RemoteAiWindow {
  control(address: RemoteAiAddress, action: RemoteAiAction, enabled?: boolean): Promise<RemoteAiState>;
  model(address: RemoteAiAddress, channel: string, args: unknown[]): Promise<any>;
}

export const localModelActions = new Set([
  "assistant:send", "assistant:retry", "conversion:start", "conversion:resume", "conversion:proofread", "conversion:batch"
]);
