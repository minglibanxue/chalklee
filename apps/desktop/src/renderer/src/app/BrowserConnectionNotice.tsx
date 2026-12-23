import { useEffect, useState } from "react";
import { AlertCircle, LoaderCircle } from "lucide-react";
import type { BrowserConnection } from "../../../shared/contracts";

/** In a browser: says so while this computer's ChalkLee cannot be reached, and goes once it can be again. */
export function BrowserConnectionNotice() {
  const browser = window.chalkLee.browser;
  const [state, setState] = useState<BrowserConnection>(() => browser?.connection() ?? "connected");
  useEffect(() => browser?.onConnectionChange(setState), [browser]);
  if (!browser || state === "connected") return null;
  return <div className="complete-toast browser-connection-notice" role="status">
    {state === "expired"
      ? <><AlertCircle size={16} aria-hidden="true" />链接已失效，请从 ChalkLee 重新打开。</>
      : state === "workspace-unavailable"
      ? <><AlertCircle size={16} aria-hidden="true" />当前工作区已无法访问，请切换工作区或在远程电脑上恢复访问。</>
      : <><LoaderCircle size={16} className="settings-spin" aria-hidden="true" />连接不到这台电脑上的 ChalkLee，正在重新连接…</>}
  </div>;
}
