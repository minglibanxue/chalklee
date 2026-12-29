import { useState } from "react";
import { AlertCircle, Check, Copy, Download, ExternalLink, FileText, FolderOpen, LoaderCircle, Play, RefreshCw, RotateCcw, Upload } from "lucide-react";
import type { AboutInfo, AppUpdateState } from "../../../shared/settings/app";
import { SETTINGS_BACKUP_FILE_LABELS, type SettingsBackupPreview, type SettingsBackupSummary } from "../../../shared/settings/backup";
import { SettingsGroup, SettingsRow, settingsErrorMessage, useCopy } from "./settingsControls";
import { applySettingsLocalStorage, collectSettingsLocalStorage } from "./settingsBackupStorage";

export function aboutSummary(info: AboutInfo): string {
  return [`${info.name} ${info.version}`, `Electron ${info.electron}`, `Chromium ${info.chrome}`, `Node.js ${info.node}`, `${info.os} (${info.arch})`].join("\n");
}

function formatPublishedDate(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
}

function formatAssetSize(bytes: number | undefined): string | undefined {
  if (!bytes || bytes <= 0) return undefined;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

/** Strips light Markdown punctuation from GitHub release notes so they read cleanly as plain text. */
function formatReleaseNotes(notes: string): string {
  return notes
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatBackupTime(iso: string): string {
  if (!iso) return "未知时间";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "未知时间";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function backupContents(summary: SettingsBackupSummary): string {
  const labels = summary.files.map(file => SETTINGS_BACKUP_FILE_LABELS[file]);
  return labels.length ? labels.join("、") : "没有可恢复的设置项";
}

export function AboutSettings({ info, loadError, logoSrc, update, onUpdate, onLater, tips }: {
  /** The first-run tips: on from where they were skipped, or from the start. */
  tips?: { label: "开始" | "继续" | "重新开始"; onStart(): void };
  info: AboutInfo | null;
  loadError?: string;
  logoSrc: string;
  update?: AppUpdateState | null;
  onLater(): void;
  onUpdate?(state: AppUpdateState): void;
}) {
  const [error, setError] = useState("");
  const [licenseError, setLicenseError] = useState("");
  const [logsError, setLogsError] = useState("");
  const [updateActionError, setUpdateActionError] = useState("");
  const [backupError, setBackupError] = useState("");
  const [backupNotice, setBackupNotice] = useState("");
  const [backupBusy, setBackupBusy] = useState<"" | "export" | "choose" | "apply">("");
  const [pendingImport, setPendingImport] = useState<SettingsBackupPreview | null>(null);
  const [copied, copy] = useCopy();

  const exportBackup = () => {
    if (backupBusy) return;
    setBackupError("");
    setBackupNotice("");
    setBackupBusy("export");
    window.chalkLee.exportSettingsBackup(collectSettingsLocalStorage())
      .then(result => {
        if (result.canceled || !result.filePath || !result.summary) return;
        setBackupNotice(`已导出到 ${result.filePath}（${backupContents(result.summary)}）`);
      })
      .catch(cause => setBackupError(settingsErrorMessage(cause)))
      .finally(() => setBackupBusy(""));
  };

  const chooseBackup = () => {
    if (backupBusy) return;
    setBackupError("");
    setBackupNotice("");
    setBackupBusy("choose");
    window.chalkLee.chooseSettingsBackup()
      .then(preview => { if (preview) setPendingImport(preview); })
      .catch(cause => setBackupError(settingsErrorMessage(cause)))
      .finally(() => setBackupBusy(""));
  };

  const applyBackup = () => {
    if (!pendingImport || backupBusy) return;
    setBackupError("");
    setBackupNotice("");
    setBackupBusy("apply");
    window.chalkLee.applySettingsBackup(pendingImport.filePath, collectSettingsLocalStorage())
      .then(result => {
        try {
          applySettingsLocalStorage(result.localStorage);
        } catch (cause) {
          setPendingImport(null);
          setBackupBusy("");
          setBackupError(`设置文件已恢复，但界面偏好没有写入：${settingsErrorMessage(cause)}`);
          return;
        }
        setPendingImport(null);
        setBackupNotice("已导入设置，ChalkLee 正在重启以生效…");
        window.chalkLee.restartApp().catch(cause => {
          setBackupBusy("");
          setBackupError(`设置已导入，但自动重启失败，请手动退出并重新打开 ChalkLee：${settingsErrorMessage(cause)}`);
        });
      })
      .catch(cause => {
        setPendingImport(null);
        setBackupBusy("");
        setBackupError(settingsErrorMessage(cause));
      });
  };

  const checking = update?.status === "checking";
  const release = update?.status === "available" ? update.release : undefined;
  const transfer = release && update?.transfer;
  const busy = transfer?.phase === "downloading" || transfer?.phase === "preparing";
  const percent = transfer && release?.assetSize ? Math.floor(transfer.received * 100 / release.assetSize) : 0;
  const manage = (action: "download" | "cancel" | "install") => {
    if (!release) return;
    setUpdateActionError("");
    window.chalkLee.manageAppUpdate(action, release.version).catch(cause => setUpdateActionError(settingsErrorMessage(cause)));
  };
  const publishedDate = formatPublishedDate(release?.publishedAt);
  const assetSize = formatAssetSize(release?.assetSize);
  const notes = release?.notes ? formatReleaseNotes(release.notes) : undefined;
  const dismissed = Boolean(release && update?.dismissedVersion === release.version);

  const versionDescription = checking
    ? "正在检查更新…"
    : update?.status === "up-to-date"
      ? "已是最新版本"
      : release
        ? `发现新版本 ${release.version}`
        : undefined;

  const checkUpdate = () => {
    if (checking) return;
    setUpdateActionError("");
    window.chalkLee.checkAppUpdate()
      .then(state => onUpdate?.(state))
      .catch(cause => setUpdateActionError(settingsErrorMessage(cause)));
  };

  const openProject = () => {
    setUpdateActionError("");
    window.chalkLee.openProjectHome().catch(cause => setUpdateActionError(settingsErrorMessage(cause)));
  };

  const openDownload = (target: "installer" | "release") => {
    setUpdateActionError("");
    window.chalkLee.openAppUpdateDownload(target).catch(cause => setUpdateActionError(settingsErrorMessage(cause)));
  };

  const dismiss = () => {
    if (!release) return;
    setUpdateActionError("");
    window.chalkLee.dismissAppUpdate(release.version)
      .then(state => onUpdate?.(state))
      .catch(cause => setUpdateActionError(settingsErrorMessage(cause)));
  };

  return <>
    <header className="settings-about-hero">
      <img src={logoSrc} alt="ChalkLee" />
    </header>
    {!info ? loadError
      ? <p className="settings-load-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{loadError}</p>
      : <p className="settings-loading"><LoaderCircle size={15} className="settings-spin" aria-hidden="true" />正在读取…</p>
    : <>
      <SettingsGroup>
        <SettingsRow id="about-version" label="版本" description={versionDescription} error={update?.status === "error" ? update.error : updateActionError || undefined}>
          <div className="settings-about-version-control">
            <span className="settings-value">{info.version}</span>
            <button type="button" className="settings-secondary" disabled={checking || busy} onClick={checkUpdate}>
              {checking ? <LoaderCircle size={13} className="settings-spin" aria-hidden="true" /> : <RefreshCw size={13} aria-hidden="true" />}
              {checking ? "正在检查…" : "检查更新"}
            </button>
            <button type="button" className="settings-secondary" onClick={openProject}>
              <ExternalLink size={13} aria-hidden="true" />项目地址
            </button>
          </div>
        </SettingsRow>
        {release ? <div className="settings-update-panel" data-setting-id="about-update-release">
          <div className="settings-update-header">
            <strong className="settings-update-title">新版本 {release.version}</strong>
            {publishedDate ? <span className="settings-update-meta">发布于 {publishedDate}</span> : null}
          </div>
          {notes ? <div className="settings-update-notes">{notes}</div> : null}
          {transfer && (transfer.phase === "downloading" || transfer.phase === "paused") ? <>
            <div className="settings-update-progress" role="progressbar" aria-label="下载更新" aria-valuenow={percent}>
              <div style={{ width: percent + "%" }} />
            </div>
            <span className="settings-update-asset">
              {transfer.phase === "paused" ? "已暂停" : percent === 100 ? "正在校验" : "正在下载"} {percent}%（{formatAssetSize(transfer.received) ?? "0 B"} / {assetSize}）
            </span>
          </> : transfer?.phase === "ready" ? <span className="settings-update-asset" role="status">新版本已下载</span>
          : release.assetName ? <p className="settings-update-asset">安装包：{release.assetName}{assetSize ? `（${assetSize}）` : ""}</p> : null}
          {transfer?.error ? <span role="alert" className="settings-update-error">{transfer.error}</span> : null}
          <div className="settings-update-actions">
            {transfer ? transfer.phase === "downloading" ?
              <button type="button" className="settings-secondary" onClick={() => manage("cancel")}>取消</button>
              : transfer.phase === "ready" || transfer.phase === "preparing" ?
                <button type="button" disabled={busy} className="settings-primary" onClick={() => manage("install")}>
                  {busy ? "正在准备…" : transfer.restart ? "重启并更新" : "打开安装包"}
                </button>
              : <button type="button" className="settings-primary" onClick={() => manage("download")}>
                  <Download size={13} aria-hidden="true" />
                  {transfer.phase === "paused" ? "继续下载" : transfer.phase === "failed" ? "重新下载" : "下载更新"}
                </button>
            : <button type="button" className="settings-primary" onClick={() => openDownload("installer")}>
                {release.downloadUrl ? <Download size={13} aria-hidden="true" /> : <ExternalLink size={13} aria-hidden="true" />}
                {release.downloadUrl ? "下载安装包" : "前往下载"}
              </button>}
            {release.downloadUrl && (!transfer || transfer.error) ? <button type="button" className="settings-secondary" onClick={() => openDownload("release")}>
              <ExternalLink size={13} aria-hidden="true" />打开发布页
            </button> : null}
            {transfer?.phase === "ready" ? <button type="button" className="settings-text-button" onClick={onLater}>稍后</button>
              : !dismissed && !busy ? <button type="button" className="settings-text-button" onClick={dismiss}>暂不提醒</button> : null}
          </div>
        </div> : null}
        <SettingsRow id="about-runtime" label="运行环境" description={`${info.os}（${info.arch}）`}>
          <span className="settings-value settings-runtime">
            <span>Electron {info.electron}</span><span>Chromium {info.chrome.split(".")[0]}</span><span>Node.js {info.node}</span>
          </span>
        </SettingsRow>
        <SettingsRow id="about-data" label="数据目录" description={<span className="settings-path" title={info.dataDirectory}>{info.dataDirectory}</span>}
          error={error || undefined}>
          <button type="button" className="settings-secondary" onClick={() => { setError(""); window.chalkLee.revealAppData().catch(cause => setError(settingsErrorMessage(cause))); }}>
            <FolderOpen size={13} aria-hidden="true" />打开
          </button>
        </SettingsRow>
        <SettingsRow id="about-backup" label="备份与恢复"
          description="把模板、我的样式、常用搜索、远程访问设备、AI 与文字识别配置、界面偏好等导出成一个文件；换电脑或重装后导入即可恢复。"
          hint={backupNotice || undefined} error={backupError || undefined}>
          <button type="button" className="settings-secondary" disabled={Boolean(backupBusy)} onClick={exportBackup}>
            {backupBusy === "export" ? <LoaderCircle size={13} className="settings-spin" aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}导出备份
          </button>
          <button type="button" className="settings-secondary" disabled={Boolean(backupBusy)} onClick={chooseBackup}>
            {backupBusy === "choose" ? <LoaderCircle size={13} className="settings-spin" aria-hidden="true" /> : <Upload size={13} aria-hidden="true" />}导入备份
          </button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup>
        {tips ? <SettingsRow id="about-tips" label="新手引导" description={tips.label === "继续" ? "从上次跳过的地方接着走。" : "跟着提示走一遍转换、改题、导出和选题。"}>
          <button type="button" className="settings-secondary" onClick={tips.onStart}>
            {tips.label === "重新开始" ? <RotateCcw size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}{tips.label}
          </button>
        </SettingsRow> : null}
        <SettingsRow id="about-copy" label="复制版本信息" description="反馈问题时附上，方便定位原因。">
          <button type="button" className="settings-secondary" onClick={() => { setError(""); copy("about", aboutSummary(info)).catch(cause => setError(settingsErrorMessage(cause))); }}>
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}{copied ? "已复制" : "复制"}
          </button>
        </SettingsRow>
        <SettingsRow id="about-logs" label="问题记录" description="反馈问题时与版本信息一起发送。" error={logsError || undefined}>
          <button type="button" className="settings-secondary" onClick={() => { setLogsError(""); window.chalkLee.revealLogs().catch(cause => setLogsError(settingsErrorMessage(cause))); }}>
            <FolderOpen size={13} aria-hidden="true" />打开
          </button>
        </SettingsRow>
        <SettingsRow id="about-license" label="许可证" description="© 2026 seven0x16，采用 GNU AGPL 3.0 开源协议"
          error={licenseError || undefined}>
          <button type="button" className="settings-secondary" onClick={() => { setLicenseError(""); window.chalkLee.openLicense().catch(cause => setLicenseError(settingsErrorMessage(cause))); }}>
            <FileText size={13} aria-hidden="true" />查看
          </button>
        </SettingsRow>
      </SettingsGroup>
      {pendingImport ? <div className="settings-leave-layer settings-backup-layer" onMouseDown={event => { if (event.target === event.currentTarget && backupBusy !== "apply") setPendingImport(null); }}>
        <div className="settings-leave-dialog settings-backup-dialog" role="alertdialog" aria-modal="true" aria-labelledby="settings-backup-title" aria-describedby="settings-backup-text">
          <strong id="settings-backup-title">导入设置备份？</strong>
          <p id="settings-backup-text">将用备份中的设置覆盖这台电脑上的同名设置，备份里没有的项目保持不变。导入前会自动保存一份当前设置的快照，导入完成后 ChalkLee 将自动重启。</p>
          <dl className="settings-backup-summary">
            <div><dt>备份时间</dt><dd>{formatBackupTime(pendingImport.summary.exportedAt)}</dd></div>
            <div><dt>导出版本</dt><dd>{pendingImport.summary.appVersion || "未知"}</dd></div>
            <div><dt>包含</dt><dd>{backupContents(pendingImport.summary)}</dd></div>
            <div><dt>界面偏好</dt><dd>{pendingImport.summary.localStorageCount ? `${pendingImport.summary.localStorageCount} 项` : "无"}</dd></div>
          </dl>
          <div>
            <span />
            <button type="button" className="settings-secondary" disabled={backupBusy === "apply"} onClick={() => setPendingImport(null)}>取消</button>
            <button type="button" className="settings-primary" autoFocus disabled={backupBusy === "apply"} onClick={applyBackup}>{backupBusy === "apply" ? "正在导入…" : "导入并重启"}</button>
          </div>
        </div>
      </div> : null}
    </>}
  </>;
}
