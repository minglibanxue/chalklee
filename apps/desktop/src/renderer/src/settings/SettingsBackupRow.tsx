import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Download, Eye, EyeOff, LockKeyhole, Upload } from "lucide-react";
import { BACKUP_LABELS, BACKUP_SECTIONS, selectedKeys, sensitiveSection, type BackupPreview, type BackupSection, type BackupSummary } from "../../../shared/settings/backup";
import { collectSettingsLocalStorage } from "../../../shared/settings/backupStorage";
import { SettingsRow, SettingsSwitch, settingsErrorMessage } from "./settingsControls";

type Action = { kind: "export"; summary: BackupSummary } | { kind: "import"; preview: BackupPreview } | { kind: "undo" };
const units = { layouts: "个", styles: "个", searches: "条", preferences: "项", ai: "个", services: "个", keys: "个", memory: "条" };

const unavailableNotice = (sections: BackupSection[]) => `无法读取${sections.map(key => "“" + BACKUP_LABELS[key] + "”").join("、")}，本次无法备份这些内容。`;

export function SettingsBackupRow() {
  const [action, setAction] = useState<Action>();
  const [undo, setUndo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const anchor = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    window.chalkLee.canUndoSettingsBackup?.().then(setUndo).catch(() => {});
  }, []);
  const open = async (kind: Action["kind"]) => {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (kind === "undo") setAction({ kind });
      else if (kind === "export") {
        const summary = await window.chalkLee.settingsBackupSummary(collectSettingsLocalStorage());
        if (!Object.values(summary.counts).some(Boolean)) {
          if (summary.unavailable?.length) setError(unavailableNotice(summary.unavailable));
          else setNotice("还没有可备份的设置。");
        }
        else setAction({ kind, summary });
      } else {
        const preview = await window.chalkLee.chooseSettingsBackup();
        if (preview) setAction({ kind, preview });
      }
    } catch (error) { setError(settingsErrorMessage(error)); }
    finally { setBusy(false); }
  };
  const host = anchor.current?.closest(".settings-dialog");
  const dialog = action && <BackupDialog action={action} close={message => { setAction(undefined); setNotice(message ?? ""); if (action.kind === "undo" && message) setUndo(false); }} />;
  return <>
    <SettingsRow id="about-backup" label="备份与恢复" description={<>备份模板、样式和使用偏好，换电脑后可导入。
      {undo && <button type="button" disabled={busy} className="settings-inline-link" onClick={() => open("undo")}>撤销上次导入</button>}</>}
      hint={notice} error={error}>
      <button ref={anchor} type="button" className="settings-secondary" disabled={busy} onClick={() => open("export")}><Download size={13} />导出备份</button>
      <button type="button" className="settings-secondary" disabled={busy} onClick={() => open("import")}><Upload size={13} />导入备份</button>
    </SettingsRow>
    {host && dialog ? createPortal(dialog, host) : dialog}
  </>;
}

function BackupDialog({ action, close }: { action: Action; close(message?: string): void }) {
  const exporting = action.kind === "export", undo = action.kind === "undo";
  const [summary, setSummary] = useState(exporting ? action.summary : action.kind === "import" ? action.preview.summary : undefined);
  const [sections, setSections] = useState(() => BACKUP_SECTIONS.filter(key => summary?.counts[key] && !sensitiveSection(key)));
  const [all, setAll] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const locked = !undo && !summary;
  const partial = action.kind === "import" && action.preview.protection === "sensitive";
  const sensitive = sections.some(sensitiveSection);
  const needsPassword = locked || (exporting ? all || sensitive : partial && sensitive);
  const options = BACKUP_SECTIONS.filter(key => summary?.counts[key]);
  const every = options.every(key => sections.includes(key));
  const title = undo ? "撤销上次导入？" : exporting ? "导出备份" : locked ? "解锁备份" : "导入备份";
  const keyCount = summary ? selectedKeys(summary, sections) : 0;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    form.current?.querySelector<HTMLElement>("input, [role=checkbox], .settings-secondary")?.focus();
    return () => { if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    if (needsPassword) form.current?.querySelector<HTMLElement>(".settings-backup-password")?.scrollIntoView?.({ block: "nearest" });
  }, [needsPassword]);
  const select = (next: BackupSection[]) => {
    if (!summary) return;
    if (!selectedKeys(summary, next)) next = next.filter(key => key !== "keys");
    setSections(next);
    setError("");
  };
  const submit = async () => {
    if (busy) return;
    setReveal(false);
    setError("");
    if (needsPassword && !password.trim()) { setError("请输入备份密码。"); return; }
    if (exporting && needsPassword && password.length < 8) { setError("密码至少需要 8 个字符。"); return; }
    if (exporting && needsPassword && password !== confirm) { setError("两次输入的密码不一致。"); return; }
    setBusy(true);
    try {
      const api = window.chalkLee;
      if (locked && action.kind === "import") {
        const unlocked = await api.unlockSettingsBackup(action.preview.ticket, password);
        if (!unlocked.summary) throw new Error("无法解锁备份。");
        setSummary(unlocked.summary);
        setSections(BACKUP_SECTIONS.filter(key => unlocked.summary?.counts[key]));
        setReveal(false);
        return;
      }
      const preferences = collectSettingsLocalStorage();
      if (exporting) {
        const file = await api.exportSettingsBackup({ preferences, sections, protection: all ? "all" : sensitive ? "sensitive" : "none",
          password: needsPassword ? password : undefined });
        if (file) close(`已导出到 ${file}`);
      } else {
        const result = undo ? await api.undoSettingsBackup(preferences) :
          await api.applySettingsBackup({ preferences, ticket: action.preview.ticket, sections, password: needsPassword || action.preview.protection === "all" ? password : undefined });
        if (result === "unchanged") close(undo ? "已保留导入前的设置。" : "选中的内容已在本机，无需导入。");
      }
    } catch (error) { setError(settingsErrorMessage(error)); }
    finally { setBusy(false); }
  };

  return <div className="settings-leave-layer settings-backup-layer" onMouseDown={event => {
    if (event.target === event.currentTarget && !busy) close();
  }}>
    <form ref={form} className="settings-leave-dialog settings-backup-dialog" role="dialog" aria-modal="true" aria-labelledby="backup-title"
      onSubmit={event => { event.preventDefault(); void submit(); }} onKeyDown={event => {
        if (event.key === "Escape") {
          event.stopPropagation();
          if (!event.nativeEvent.isComposing && !busy) close();
        } else if (event.key === "Tab") {
          event.stopPropagation();
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled")];
          if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus(); }
          else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0]?.focus(); }
        } else if (event.ctrlKey || event.metaKey) event.stopPropagation();
      }}>
      <strong id="backup-title">{title}</strong>
      <section className="settings-backup-body">
        {undo ? <p>将恢复上次导入前的设置并重启。如果这些设置后来又有改动，将保留当前设置。</p> : null}
        {summary && !exporting ? <small>{new Date(summary.exportedAt).toLocaleString("zh-CN", { dateStyle: "long", timeStyle: "short" })}　ChalkLee {summary.appVersion}</small> : null}
        {summary && <section>
          <header><span>{exporting ? "选择备份内容" : "选择恢复内容"}</span>
            <button type="button" className="settings-text-button" disabled={busy} onClick={() => select(every ? [] : options)}>{every ? "取消全选" : "全选"}</button>
          </header>
          {options.map(key => {
            const checked = sections.includes(key);
            const disabled = key === "keys" && !keyCount;
            const count = key === "keys" ? keyCount : summary.counts[key];
            return <button type="button" className="settings-backup-option" role="checkbox" aria-label={BACKUP_LABELS[key]} aria-checked={checked}
              key={key} disabled={disabled || busy} title={disabled ? "请先选择对应的服务配置" : undefined}
              onClick={() => select(checked ? sections.filter(item => item !== key) : [...sections, key])}>
              <span>{checked && <Check size={12} strokeWidth={3} />}</span>{BACKUP_LABELS[key]}
              {(partial || exporting) && sensitiveSection(key) && <LockKeyhole size={13} aria-label="需要密码" />}
              <small>{disabled ? "请先选择服务" : `${count} ${units[key]}`}</small>
            </button>;
          })}
        </section>}
        {exporting && summary?.unavailable?.length ? <small role="alert">{unavailableNotice(summary.unavailable)}</small> : null}
        {exporting && <section className="settings-backup-scope">
          {sensitive ? <><span>保护范围</span><div className="settings-segmented">
            {[false, true].map(full => <button disabled={busy} key={String(full)} type="button" className={all === full ? "active" : ""}
              aria-pressed={all === full} onClick={() => { setAll(full); setError(""); }}>{full ? "加密整个备份" : "仅加密敏感内容"}</button>)}
          </div></> : <><span>加密整个备份</span><SettingsSwitch label="加密整个备份" disabled={busy} checked={all} onChange={setAll} /></>}
        </section>}
        {needsPassword && <section className="settings-backup-password">
          <span className="settings-input-group">
            <input className="settings-input" type={reveal ? "text" : "password"} value={password} disabled={busy} maxLength={256} spellCheck={false}
              autoComplete="off" aria-label="备份密码" placeholder={exporting ? "设置密码，至少 8 个字符" : "输入备份密码"} onChange={event => { setPassword(event.target.value); setError(""); }} />
            <button type="button" className="settings-icon-button settings-key-toggle" aria-label={reveal ? "隐藏密码" : "显示密码"} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={15} /> : <Eye size={15} />}</button>
          </span>
          {exporting && <input type="password" className="settings-input" value={confirm} disabled={busy} maxLength={256} autoComplete="off" aria-label="确认密码"
            placeholder="再次输入密码" onChange={event => { setConfirm(event.target.value); setError(""); }} />}
          {exporting && <small>{all ? "忘记密码后无法恢复整个备份。" : "密钥和长期记忆需要密码才能恢复，其他内容可直接读取。"}</small>}
        </section>}
        {summary && !exporting && <small>已有内容会保留，重名时另存副本。{sections.includes("preferences") ? "界面与编辑偏好按备份恢复。" : ""}{!sections.includes("keys") && (sections.includes("ai") || sections.includes("services")) ? "新服务的密钥需重新填写。" : ""}</small>}
      </section>
      {error && <span className="settings-row-error" role="alert">{error}</span>}
      <div><span />
        <button type="button" className="settings-secondary" disabled={busy} onClick={() => close()}>取消</button>
        <button type="submit" className="settings-primary" disabled={busy || Boolean(summary && !sections.length)}>
          {busy ? "正在处理…" : locked ? "解锁" : undo ? "撤销并重启" : exporting ? "导出备份" : "导入并重启"}
        </button>
      </div>
    </form>
  </div>;
}
