/** Only the local desktop shell owns these choices. A page cannot ask for keys or a launch command. */
export interface RemoteAiAddress {
  page: string;
  root: string;
  token: string;
}
export interface RemoteAiState {
  external: boolean;
}
export type RemoteAiAction = "status" | "external" | "pause" | "leave";
export interface RemoteAiWindow {
  control(address: RemoteAiAddress, action: RemoteAiAction, enabled?: boolean): Promise<RemoteAiState>;
}
