import { useEffect, useState } from "react";
import { SettingsGroup, SettingsPageHeader, SettingsRow, SettingsSwitch, settingsErrorMessage } from "./settingsControls";

export function RemoteAiSettings({ root }: { root: string | null }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    window.chalkLee.getMcpSettings().then(value => { if (current) setEnabled(value.enabled); }, reason => { if (current) setError(settingsErrorMessage(reason)); });
    return () => { current = false; };
  }, []);
  const change = (next: boolean) => {
    setBusy(true); setError("");
    window.chalkLee.setMcpEnabled(next).then(value => setEnabled(value.enabled))
      .catch(reason => setError(settingsErrorMessage(reason))).finally(() => setBusy(false));
  };
  const label = "让本机外部 AI 使用这个工作区";
  return <>
    <SettingsPageHeader title="外部 AI 连接" description="先在本机主窗口接入 WorkBuddy、Codex 等应用。" />
    <SettingsGroup footnote="开启后，本机已接入的外部 AI 应用都将改用这个工作区。切换工作区或关闭窗口后暂停，回到主窗口可切回本地。">
      <SettingsRow id="mcp-enabled" label={label} description={root} error={error}>
        <SettingsSwitch label={label} checked={!!enabled} disabled={busy || enabled === undefined || !root} onChange={change} />
      </SettingsRow>
    </SettingsGroup>
  </>;
}
