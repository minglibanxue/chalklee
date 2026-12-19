import { useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import { getThemeColorOption, getThemedLogoSource, loadThemePreference, resolveAppearance } from "../theme/themes";
import { WindowControls } from "./WindowControls";
import { isServerPage, REMOTE_DEVICE_KEY, REMOTE_REMOVED_KEY } from "./browserApi";

/** How the device appears in ChalkLee's list; iPadOS presents itself as a Mac but has touch. */
export function remoteDeviceLabel(userAgent: string, touchPoints = 0) {
  const system = /iPad/.test(userAgent) || /Macintosh/.test(userAgent) && touchPoints > 1 ? "iPad"
    : /iPhone/.test(userAgent) ? "iPhone"
    : /Android/.test(userAgent) ? (/Mobile/.test(userAgent) ? "Android 手机" : "Android 平板")
    : /Windows/.test(userAgent) ? "Windows 电脑"
    : /Macintosh|Mac OS X/.test(userAgent) ? "Mac"
    : /CrOS/.test(userAgent) ? "Chromebook"
    : /Linux/.test(userAgent) ? "Linux 电脑" : "其他设备";
  // ChalkLee on another computer opening this one names itself in its window's user agent.
  const browser = /ChalkLee-Desktop\//.test(userAgent) ? "ChalkLee" : /MicroMessenger/.test(userAgent) ? "微信" : /Edg\//.test(userAgent) ? "Edge" : /Firefox\//.test(userAgent) ? "Firefox"
    : /Chrome\/|CriOS\//.test(userAgent) ? "Chrome" : /Safari\//.test(userAgent) ? "Safari" : "";
  // A space only between Latin and Chinese: “iPad 上的 Safari”, “Windows 电脑上的 Chrome”, “Android 手机上的微信”.
  const han = /\p{Script=Han}/u;
  return browser ? `${system}${han.test(system.at(-1)!) ? "" : " "}上的${han.test(browser[0]) ? "" : " "}${browser}` : system;
}

/** What another device shows until it is paired: the code from ChalkLee's settings, or from the scanned link. */
export function RemotePairing() {
  const fromLink = new URLSearchParams(location.hash.slice(1)).get("pair")?.replace(/\D/g, "").slice(0, 6) ?? "";
  const [code, setCode] = useState(fromLink);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removed] = useState(() => sessionStorage.getItem(REMOTE_REMOVED_KEY) === "1");
  const inputRef = useRef<HTMLInputElement>(null);
  const tried = useRef(false);
  const logo = themedMark();

  const pair = async (value: string) => {
    if (value.length !== 6 || busy) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/pair", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: value, name: remoteDeviceLabel(navigator.userAgent, navigator.maxTouchPoints) })
      });
      const reply = await response.json().catch(() => ({}));
      if (!response.ok || typeof reply.token !== "string") throw new Error(reply.error ?? "无法连接到 ChalkLee，请确认这台电脑上的 ChalkLee 已打开。");
      localStorage.setItem(REMOTE_DEVICE_KEY, reply.token);
      sessionStorage.removeItem(REMOTE_REMOVED_KEY);
      location.replace(location.pathname);
    } catch (cause) {
      setError(cause instanceof TypeError ? "无法连接到 ChalkLee，请确认这台电脑上的 ChalkLee 已打开。" : cause instanceof Error ? cause.message : "配对失败，请重试。");
      setCode("");
      setBusy(false);
      inputRef.current?.focus();
    }
  };
  // A scanned link carries the code: connect at once, a single time.
  useEffect(() => {
    if (fromLink.length === 6 && !tried.current) { tried.current = true; history.replaceState(null, "", location.pathname); void pair(fromLink); }
    else inputRef.current?.focus();
  }, []);

  const submit = (event: FormEvent) => { event.preventDefault(); void pair(code); };
  return <main className="remote-pairing">
    <WindowControls />
    <form className="remote-pairing-panel" onSubmit={submit}>
      <img className="remote-pairing-logo" src={logo} alt="" aria-hidden="true" />
      <h1>连接到 ChalkLee</h1>
      {/* A server without a window shows its code where it was started, and in its paired devices' settings. */}
      <p>{removed ? "这台设备已被移除。" : ""}{isServerPage() ? "输入服务器启动时显示的配对码，或已配对设备“设置 > 远程访问”中的配对码。" : "输入 ChalkLee 设置中“远程访问”显示的配对码。"}</p>
      <input ref={inputRef} className="remote-pairing-code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
        aria-label="配对码" placeholder="000000" disabled={busy}
        onChange={event => { const next = event.target.value.replace(/\D/g, "").slice(0, 6); setCode(next); setError(""); if (next.length === 6) void pair(next); }} />
      {error ? <p className="remote-pairing-error" role="alert"><AlertCircle size={14} aria-hidden="true" />{error}</p> : null}
      <button type="submit" className="remote-pairing-submit" disabled={busy || code.length !== 6}>
        {busy ? <><LoaderCircle size={15} className="settings-spin" aria-hidden="true" />正在连接…</> : "连接"}
      </button>
    </form>
  </main>;
}

function themedMark() {
  const preference = loadThemePreference();
  return getThemedLogoSource(getThemeColorOption(preference.color), resolveAppearance(preference.mode, window.matchMedia("(prefers-color-scheme: dark)").matches), "mark");
}

/** This computer's browser editor opened without the link's credential, as by typing the address. */
export function LocalLinkMissing() {
  return <main className="remote-pairing">
    <div className="remote-pairing-panel">
      <img className="remote-pairing-logo" src={themedMark()} alt="" aria-hidden="true" />
      <h1>请使用完整链接打开</h1>
      <p>这个地址缺少访问凭据，请从 ChalkLee 或外部 AI 应用重新打开链接。要长期在浏览器中使用，可以在 ChalkLee 设置的“远程访问”中添加设备。</p>
    </div>
  </main>;
}
