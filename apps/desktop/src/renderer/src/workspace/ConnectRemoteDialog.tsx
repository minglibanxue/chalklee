import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import { settingsErrorMessage } from "../settings/settingsControls";

/** Asks for the address another computer's ChalkLee shows in “设置 > 远程访问”, then opens it in a window of its own. */
export function ConnectRemoteDialog({ onConnect, onClose }: {
  /** Resolves once the window is open; rejects, in words for the teacher, when nothing answers there. */
  onConnect(address: string): Promise<void>;
  onClose(): void;
}) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !address.trim()) return;
    setBusy(true); setError("");
    try { await onConnect(address); onClose(); }
    catch (cause) { setError(settingsErrorMessage(cause)); }
    finally { setBusy(false); }
  };
  return (
    <div className="chalklee-dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
      <form className="plugin-dialog connect-remote-dialog" role="dialog" aria-modal="true" aria-label="连接到其他电脑" onSubmit={submit}
        onKeyDown={event => { if (event.key === "Escape" && !busy) { event.stopPropagation(); onClose(); } }}>
        <h2>连接到其他电脑</h2>
        <p>填写那台电脑“设置 &gt; 远程访问”中显示的地址。</p>
        <input ref={inputRef} className="connect-remote-address" value={address} placeholder="例如 192.168.1.5:5275" aria-label="地址"
          autoComplete="off" spellCheck={false} disabled={busy} onChange={event => { setAddress(event.target.value); setError(""); }} />
        {error ? <p className="connect-remote-error" role="alert"><AlertCircle size={14} aria-hidden="true" />{error}</p> : null}
        <footer>
          <button type="button" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="is-primary" disabled={busy || !address.trim()}>
            {busy ? <><LoaderCircle size={14} className="settings-spin" aria-hidden="true" />正在连接</> : "连接"}
          </button>
        </footer>
      </form>
    </div>
  );
}
