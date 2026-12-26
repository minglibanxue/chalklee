import { useEffect, useState, type MutableRefObject } from "react";
import { LoaderCircle } from "lucide-react";
import type { ExternalAiUse } from "../../../shared/remoteAi";
import type { AiServicesView } from "../../../shared/settings/aiProviders";
import type { LeaveGuard } from "./AiModelSettings";
import { useExternalConversionSettings } from "./externalConversionSettings";
import { SettingsGroup, SettingsPageHeader, SettingsRow, settingsErrorMessage } from "./settingsControls";

const USES: Record<ExternalAiUse, string> = {
  here: "这个远程工作区",
  local: "本地工作区",
  other: "另一个远程工作区",
  paused: "已暂停，原来使用的远程工作区已断开",
  off: "连接已关闭，需要先在主窗口中允许外部 AI 应用连接"
};

/**
 * 外部 AI 连接 in a window on another computer's workspace. The apps belong to the computer the person sits at, so this
 * only says which workspace they use; what conversions here go by is kept on the other computer.
 */
export function RemoteAiSettings({ root, server, services, onServices, leaveGuard }: {
  root: string | null; server: boolean; services: AiServicesView | null;
  onServices(view: AiServicesView): void; leaveGuard: MutableRefObject<LeaveGuard | null>;
}) {
  const [use, setUse] = useState<ExternalAiUse>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    const read = () => void window.chalkLee.getMcpSettings().then(value => { if (current) setUse(value.externalAiUse); },
      reason => { if (current) setError(settingsErrorMessage(reason)); });
    read();
    // Also chosen from the main window, or stopped as the connection drops.
    const unsubscribe = window.chalkLee.onMcpSettingsChanged?.(read);
    return () => { current = false; unsubscribe?.(); };
  }, []);
  const conversion = useExternalConversionSettings({ available: server, workspaceRoot: root, services, onServices, leaveGuard,
    footnote: "这些设置保存在远程电脑上，所有连接的设备共用。" });
  if (conversion.form) return conversion.form;
  const run = (action: () => Promise<unknown>) => {
    setBusy(true); setError("");
    action().catch(reason => setError(settingsErrorMessage(reason))).finally(() => setBusy(false));
  };
  const choose = (here: boolean) => run(async () => setUse((await window.chalkLee.setMcpEnabled(here)).externalAiUse));
  const openMain = <button type="button" className="settings-secondary" disabled={busy} onClick={() => run(async () => window.chalkLee.openLocalMcpSettings?.())}>打开主窗口设置</button>;
  return <>
    <SettingsPageHeader title="外部 AI 连接" description="本机的 WorkBuddy、Codex 等外部 AI 应用可以改为使用这个远程工作区。" />
    <SettingsGroup footnote={use === "off" ? undefined : "所有已添加的应用一起切换。关闭这个窗口或换到其他工作区后会暂停，不会自动改用本地工作区。"}>
      <SettingsRow id="mcp-enabled" label="外部 AI 使用的工作区" description={use && USES[use]} error={error || undefined}>
        {!use ? error ? null : <LoaderCircle size={15} className="settings-spin" aria-label="正在读取" />
          : use === "off" ? openMain
          : <button type="button" className="settings-secondary" disabled={busy || !root} onClick={() => choose(use !== "here")}>{use === "here" ? "切回本地" : "改用这个工作区"}</button>}
      </SettingsRow>
      {use && use !== "off" ? <SettingsRow id="mcp-clients" label="添加外部 AI 应用" description="在本机主窗口中添加，已添加的应用可以直接使用">{openMain}</SettingsRow> : null}
    </SettingsGroup>
    {conversion.groups}
  </>;
}
