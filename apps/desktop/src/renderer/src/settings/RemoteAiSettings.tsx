import { useEffect, useState } from "react";
import type { RemoteAiControls, RemoteAiState } from "../../../shared/remoteAi";
import { SettingsGroup, SettingsPageHeader, SettingsRow, SettingsSwitch, settingsErrorMessage } from "./settingsControls";

export function RemoteAiSettings({ controls, external, root, server }: {
  controls: RemoteAiControls; external: boolean; root: string | null; server: boolean;
}) {
  const [state, setState] = useState<RemoteAiState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    controls.status().then(value => { if (current) setState(value); }, reason => { if (current) setError(settingsErrorMessage(reason)); });
    return () => { current = false; };
  }, [controls, root]);
  const change = (enabled: boolean) => {
    setBusy(true); setError("");
    controls.change(external ? "external" : "models", enabled).then(setState)
      .catch(reason => setError(settingsErrorMessage(reason))).finally(() => setBusy(false));
  };
  const label = external ? "让本机外部 AI 使用这个工作区" : "用本机模型对话和转换原稿";
  const models = state?.disconnected ? "连接已断开，请关闭后重新开启。"
    : state?.models ? [state.assistant ? "对话用 " + state.assistant : "未设置对话模型", state.conversion ? "转换用 " + state.conversion : "未设置转换模型"].join("，")
    : "关闭时使用远程电脑上的模型。";
  return <>
    {external ? <SettingsPageHeader title="外部 AI 连接" description="先在本机主窗口接入 WorkBuddy、Codex 等应用。" />
      : !server ? <SettingsPageHeader title="ChalkLee AI" /> : null}
    <SettingsGroup title={!external && server ? "本机模型" : undefined}
      footnote={external ? "开启后，本机已接入的外部 AI 应用都将改用这个工作区。切换工作区或关闭窗口后暂停，回到主窗口可切回本地。"
        : "使用本机主窗口中选定的模型和额度。仅对这个窗口的当前工作区生效，运行时请保持连接。"}>
      <SettingsRow id={external ? "mcp-enabled" : "ai-local"} label={label} description={external ? root : models} error={error}>
        <SettingsSwitch label={label} checked={!!(external ? state?.external : state?.models)} disabled={busy || !state || !root} onChange={change} />
      </SettingsRow>
    </SettingsGroup>
  </>;
}
