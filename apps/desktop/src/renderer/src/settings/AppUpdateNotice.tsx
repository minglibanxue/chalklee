import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, ChevronUp, Download, ExternalLink, FolderOpen, Minimize2, Pause, RotateCw } from "lucide-react";
import { hasUnseenAppUpdate, type AppUpdateAction, type AppUpdateRelease, type AppUpdateState } from "../../../shared/settings/app";
import { updateProgress, UpdateProgress, UpdateProgressAction, UpdateTrack } from "./UpdateProgress";
import { ImportDialog } from "../conversion/SingleImport";
import { settingsErrorMessage } from "./settingsControls";
import { formatAssetSize, formatReleaseNotes, reminderTime, reminderId, remindLater, updateHighlights, updateInstallActions, waitForUpdatePrompt } from "./updateReminder";

interface NoticeProps {
  update: AppUpdateState;
  logo: string;
  onUpdate(state: AppUpdateState): void;
  toastVisible: boolean;
}

/** Only the desktop workspace owns the update. Editing can continue while it downloads. */
export function AppUpdateNotice(props: NoticeProps) {
  const { update, toastVisible, logo } = props;
  const [fullScreen, setFullScreen] = useState(!!window.chalkLee.onWindowFullScreen);
  useEffect(() => window.chalkLee.onWindowFullScreen?.(setFullScreen), []);
  const [expanded, setExpanded] = useState(false);
  const progress = updateProgress(update);
  const transferring = !!progress;
  useEffect(() => { if (!transferring || fullScreen) setExpanded(false); }, [transferring, fullScreen]);
  if (fullScreen || !update.release) return null;
  if (progress) {
    const Icon = progress.paused ? Pause : Download;
    return <>
      {!toastVisible ? <div className="update-download" hidden={expanded}>
        <button type="button" title="查看下载进度" aria-haspopup="dialog" onClick={() => setExpanded(true)}>
          <Icon size={15} aria-hidden="true" />{progress.title}
          <UpdateTrack progress={progress} />
          <span>{progress.percent}%</span><ChevronRight size={14} aria-hidden="true" />
        </button>
      </div> : null}
      {expanded ? <DownloadDialog logo={logo} version={update.release.version} progress={progress} onClose={() => setExpanded(false)} /> : null}
    </>;
  }
  const id = reminderId(update);
  // Keep the result in view if the teacher is already watching the transfer.
  return id && hasUnseenAppUpdate(update) ? <UpdatePrompt key={id} {...props} id={id} release={update.release} immediate={expanded} /> : null;
}

function UpdateDialog({ logo, title, subtitle, onClose, children }: {
  logo: string; title: string; subtitle: ReactNode; onClose(): void; children: ReactNode;
}) {
  return <div onKeyDown={event => event.stopPropagation()}>
    <ImportDialog title={title} className="app-update-dialog" initialFocus="h2" onClose={onClose}
      heading={<div className="update-heading">
        <img src={logo} alt="" draggable={false} />
        <div>
          <h2 tabIndex={-1}>{title}</h2>
          <div className="update-version">{subtitle}</div>
        </div>
      </div>}>
      {children}
    </ImportDialog>
  </div>;
}

function DownloadDialog({ logo, version, progress, onClose }: {
  logo: string; version: string; progress: NonNullable<ReturnType<typeof updateProgress>>; onClose(): void;
}) {
  const [error, setError] = useState("");
  const manage = (action: "download" | "cancel") => {
    setError("");
    window.chalkLee.manageAppUpdate(action, version).catch(cause => setError(settingsErrorMessage(cause)));
  };
  return <UpdateDialog logo={logo} title={progress.title} subtitle={"ChalkLee " + version} onClose={onClose}>
    <UpdateProgress progress={progress} />
    {error ? <div role="alert" className="update-error">{error}</div> : null}
    <footer>
      {progress.paused ? <button type="button" onClick={onClose}>收起</button> : null}
      <UpdateProgressAction progress={progress} manage={manage} />
      {!progress.paused ? <button type="button" className="primary settings-primary" onClick={onClose}>
        <Minimize2 size={14} aria-hidden="true" />{progress.verifying ? "后台校验" : "后台下载"}
      </button> : null}
    </footer>
  </UpdateDialog>;
}

function UpdatePrompt({ update, logo, onUpdate, id, release, immediate }: NoticeProps & {
  id: string; release: AppUpdateRelease; immediate: boolean;
}) {
  const [nextReminder, setNextReminder] = useState<number | null>(() => immediate ? null : reminderTime(id));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { transfer } = update;
  const { fallback, invalid, installLabel } = updateInstallActions(transfer);
  const message = error || transfer?.error || update.installError;
  const ready = transfer?.phase === "ready";
  const failed = transfer?.phase === "failed" || invalid;
  const size = formatAssetSize(release.assetSize);
  const title = ready ? "新版本已下载" : invalid ? "安装包无法使用" : failed ? "下载未完成" : "ChalkLee " + release.version + " 已发布";

  useEffect(() => {
    if (nextReminder === null) { remindLater(id); return; }
    let stop: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      stop = waitForUpdatePrompt(() => setNextReminder(null));
    }, Math.max(0, nextReminder - Date.now()));
    return () => { window.clearTimeout(timer); stop?.(); };
  }, [id, nextReminder]);

  if (nextReminder !== null) return null;
  const later = () => { setNextReminder(remindLater(id)); setError(""); };
  const act = async (action: "skip" | "release" | Exclude<AppUpdateAction, "cancel">) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (action === "skip") onUpdate(await window.chalkLee.dismissAppUpdate(release.version));
      else if (action === "release" || !transfer) {
        await window.chalkLee.openAppUpdateDownload(action === "release" ? "release" : "installer");
        later();
      } else {
        // A retry can fail again, even for the same version.
        if (transfer.error && action !== "reveal") remindLater(release.version + "/" + transfer.phase);
        await window.chalkLee.manageAppUpdate(action, release.version);
      }
    } catch (cause) { setError(settingsErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  const Icon = ready ? transfer.restart ? RotateCw : FolderOpen : transfer || release.downloadUrl ? Download : ExternalLink;
  const primary = ready ? installLabel
    : failed ? "重新下载" : transfer ? "下载更新" : release.downloadUrl ? "下载安装包" : "前往下载";
  return <UpdateDialog logo={logo} title={title} onClose={later} subtitle={<>
    <span>{ready || failed ? "ChalkLee " + release.version : "当前版本 " + update.currentVersion}</span>
    {size && !ready ? <span>安装包 {size}</span> : null}
  </>}>
    {ready && !message ? <p className="update-summary">{transfer.restart
      ? "ChalkLee 会先保存文档，再重启完成更新。"
      : "打开安装包，按提示完成更新。"}</p> : null}
    {!ready && !failed && release.notes ? <UpdateNotes notes={release.notes} /> : null}
    {message ? <div role="alert" className="update-error">{message}</div> : null}
    <footer>
      {invalid ? null : fallback ? <button type="button" className="update-quiet" disabled={busy} onClick={() => void act(fallback.action)}>{fallback.label}</button>
        : transfer?.error ? <button type="button" className="update-quiet" disabled={busy} onClick={() => void act("release")}>打开发布页</button>
        : !ready ? <button type="button" className="update-quiet" disabled={busy} onClick={() => void act("skip")}>跳过此版本</button> : null}
      {!invalid ? <button type="button" title="3 天后再提醒" onClick={later}>{ready || failed ? "稍后" : "稍后提醒"}</button> : null}
      <button type="button" className="primary settings-primary" disabled={busy} onClick={() => void act(ready ? "install" : "download")}>
        <Icon size={15} aria-hidden="true" />{primary}
      </button>
    </footer>
  </UpdateDialog>;
}

function UpdateNotes({ notes }: { notes: string }) {
  const [expanded, setExpanded] = useState(false);
  const { summary, details } = updateHighlights(notes);
  if (!summary) return null;
  return <>
    <div className="update-notes" tabIndex={expanded ? 0 : undefined} key={String(expanded)}>
      <p className="update-summary">{summary}</p>
      {expanded ? details.split(/\n+/).map((line, i) =>
        /^## /.test(line) ? <h3 key={i}>{formatReleaseNotes(line)}</h3>
          : /^### /.test(line) ? <h4 key={i}>{formatReleaseNotes(line)}</h4>
          : <p key={i}>{formatReleaseNotes(line)}</p>) : null}
    </div>
    {details ? <button type="button" className="update-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? <>收起详情<ChevronUp size={14} /></> : <>查看更新详情<ChevronDown size={14} /></>}
    </button> : null}
  </>;
}
