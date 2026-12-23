import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Copy, LoaderCircle } from "lucide-react";
import { encode } from "uqr";
import type { RecentWorkspace } from "../../../shared/contracts";
import type { RemoteAccessView } from "../../../shared/settings/app";
import { AppSelect } from "../ui/AppSelect";
import { SettingsGroup, SettingsPageHeader, SettingsRow, SettingsSwitch, settingsErrorMessage, useCopy } from "./settingsControls";

const KIND_LABEL = { lan: "局域网", tailscale: "Tailscale" } as const;

/** Drawn as one path of dark squares, so it stays sharp at any zoom. */
function QrCode({ text, label }: { text: string; label: string }) {
  const path = useMemo(() => {
    const { data, size } = encode(text, { ecc: "M", border: 0 });
    let d = "";
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (data[y][x]) d += `M${x} ${y}h1v1h-1z`;
    return { d, size };
  }, [text]);
  return <svg className="settings-remote-qr" viewBox={`-2 -2 ${path.size + 4} ${path.size + 4}`} role="img" aria-label={label} shapeRendering="crispEdges">
    <rect x={-2} y={-2} width={path.size + 4} height={path.size + 4} className="settings-remote-qr-light" />
    <path d={path.d} className="settings-remote-qr-dark" />
  </svg>;
}

function visitedLabel(at: number, now = Date.now()) {
  const date = new Date(at), today = new Date(now);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()) / 86_400_000);
  if (days === 0) return `今天 ${time}`;
  if (days === 1) return `昨天 ${time}`;
  return date.getFullYear() === today.getFullYear() ? `${date.getMonth() + 1}月${date.getDate()}日` : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

export function RemoteAccessSettings({ view, loadError, onView }: {
  view: RemoteAccessView | null;
  loadError?: string;
  onView(view: RemoteAccessView): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [folders, setFolders] = useState<RecentWorkspace[]>([]);
  const [folderError, setFolderError] = useState("");
  useEffect(() => {
    if (window.chalkLee.browser || !view?.enabled) return;
    window.chalkLee.listRecentWorkspaces().then(setFolders).catch(cause => setFolderError(settingsErrorMessage(cause)));
  }, [view?.enabled]);
  const [deviceError, setDeviceError] = useState("");
  const [chosen, setChosen] = useState("");
  const [copied, copy] = useCopy();
  const [now, setNow] = useState(() => Date.now());
  const expiresAt = view?.pairing?.expiresAt;
  // The code shown is replaced when it runs out; reading the view again gets the next one.
  useEffect(() => {
    if (!expiresAt) return;
    setNow(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    const renew = window.setTimeout(() => { window.chalkLee.getRemoteAccess().then(onView).catch(() => undefined); }, Math.max(0, expiresAt - Date.now()) + 500);
    return () => { window.clearInterval(tick); window.clearTimeout(renew); };
  }, [expiresAt]);

  // Opened from a device paired with a server without a window: the server always listens, and has no firewall prompt to answer here.
  const server = Boolean(window.chalkLee.browser?.server);
  const header = <SettingsPageHeader title="远程访问" description={server ? "在同一局域网或 Tailscale 网络中的其他设备上，用浏览器打开服务器上的工作区。"
    : "在同一局域网或 Tailscale 网络中的其他设备上，用浏览器打开这台电脑的工作区。"} />;
  if (!view) return <>{header}{loadError
    ? <p className="settings-load-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{loadError}</p>
    : <p className="settings-loading"><LoaderCircle size={15} className="settings-spin" aria-hidden="true" />正在读取设置…</p>}</>;

  const toggle = (enabled: boolean) => {
    setBusy(true); setError("");
    window.chalkLee.setRemoteAccessEnabled(enabled).then(onView).catch(cause => setError(settingsErrorMessage(cause))).finally(() => setBusy(false));
  };
  const share = (path: string, shared: boolean) => {
    setBusy(true); setFolderError("");
    window.chalkLee.setRemoteWorkspaceShared(path, shared).then(onView)
      .catch(cause => setFolderError(settingsErrorMessage(cause))).finally(() => setBusy(false));
  };
  const remove = (id: string) => {
    setDeviceError("");
    window.chalkLee.removeRemoteDevice(id).then(onView).catch(cause => setDeviceError(settingsErrorMessage(cause)));
  };
  const state = view.error ? { tone: "error", text: `启动失败：${view.error}` }
    : !view.enabled ? { tone: "off", text: "已关闭" }
    : view.running ? { tone: "on", text: "运行中" } : { tone: "off", text: "正在启动…" };
  const address = view.addresses.find(item => item.url === chosen) ?? view.addresses[0];
  const minutes = view.pairing ? Math.max(1, Math.ceil((view.pairing.expiresAt - now) / 60_000)) : 0;
  const code = view.pairing?.code ?? "";

  return <>
    {header}
    {server ? null : <SettingsGroup>
      <SettingsRow id="remote-enabled" label="允许其他设备访问" error={error || undefined}>
        <SettingsSwitch checked={view.enabled} disabled={busy} label="允许其他设备访问" onChange={toggle} />
      </SettingsRow>
      <SettingsRow id="remote-status" label="状态">
        <span className={`settings-state ${state.tone}`}><span aria-hidden="true" />{state.text}</span>
      </SettingsRow>
    </SettingsGroup>}
    {view.running ? <SettingsGroup id="remote-pairing" title="添加设备" footnote={server ? "新设备需与服务器在同一局域网，或登录同一个 Tailscale 账号。"
      : <>两台设备需连接同一局域网，或登录同一个 Tailscale 账号。<br />如果系统询问是否允许 ChalkLee 接受传入的网络连接，<span className="settings-footnote-keep">请选择“允许”。</span></>}>
      {address ? <div className="settings-remote-pairing">
        <QrCode text={`${address.url}/#pair=${code}`} label="用另一台设备的相机扫描，打开并连接" />
        <ol className="settings-remote-steps">
          <li>
            <span>在另一台设备的浏览器中打开这个地址，或用相机扫描二维码</span>
            <div className="settings-remote-address">
              {view.addresses.length > 1
                ? <AppSelect className="settings-remote-address-select" label="选择地址" value={address.url} menuWidth="fit"
                    options={view.addresses.map(item => ({ value: item.url, label: item.url, meta: KIND_LABEL[item.kind] }))} onChange={setChosen} />
                : <code>{address.url}</code>}
              <button type="button" className="settings-copy-button" aria-label="复制地址" title="复制地址"
                onClick={() => { setError(""); copy("address", address.url).catch(cause => setError(settingsErrorMessage(cause))); }}>
                {copied === "address" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{copied === "address" ? "已复制" : "复制"}
              </button>
            </div>
          </li>
          <li>
            <span>输入配对码</span>
            <div className="settings-remote-code">
              <strong aria-label={`配对码 ${code.split("").join(" ")}`}>{`${code.slice(0, 3)} ${code.slice(3)}`}</strong>
              <small>{minutes} 分钟内有效</small>
            </div>
          </li>
        </ol>
      </div> : <p className="settings-remote-empty">这台电脑没有连接网络，请连接 Wi-Fi 或网线后再试。</p>}
    </SettingsGroup> : null}
    {!server && view.enabled && (folders.length > 0 || folderError) ? <SettingsGroup id="remote-workspaces" title="始终允许访问的工作区"
      footnote="已配对的设备可以访问当前工作区。打开开关后，即使这台电脑切换了工作区，其他设备仍能访问对应的文件夹。">
      {folderError ? <p className="settings-row-error settings-remote-device-error" role="alert">{folderError}</p> : null}
      {folders.map(folder => <SettingsRow key={folder.path} label={folder.name} description={folder.path}>
        <SettingsSwitch checked={Boolean(view.sharedWorkspaces?.includes(folder.path))} label={`始终允许访问 ${folder.name}`}
          disabled={busy} onChange={shared => share(folder.path, shared)} />
      </SettingsRow>)}
    </SettingsGroup> : null}
    {view.devices.length || view.enabled ? <SettingsGroup id="remote-devices" title="已配对的设备">
      {deviceError ? <p className="settings-row-error settings-remote-device-error" role="alert">{deviceError}</p> : null}
      {view.devices.length ? view.devices.map(device => <SettingsRow key={device.id} label={device.name}
        description={device.lastSeenAt ? `上次访问 ${visitedLabel(device.lastSeenAt, now)}` : `配对于 ${visitedLabel(device.pairedAt, now)}`}>
        <button type="button" className="settings-secondary" onClick={() => remove(device.id)}>移除</button>
      </SettingsRow>) : <p className="settings-remote-empty">还没有配对的设备</p>}
    </SettingsGroup> : null}
  </>;
}
