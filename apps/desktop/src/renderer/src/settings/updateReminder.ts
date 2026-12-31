import type { AppUpdateState } from "../../../shared/settings/app";

const REMINDER_KEY = "chalklee.update-reminder";
const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

/** The notice and About must offer the same actions for the verified installer. */
export function updateInstallActions(transfer: AppUpdateState["transfer"]) {
  const action = transfer?.phase === "ready" ? transfer.fallback : undefined;
  return {
    invalid: transfer?.phase === "invalid",
    installLabel: !transfer?.restart ? "打开安装包" : action ? "重试更新" : "重启并更新",
    fallback: action ? { action, label: action === "manual" ? "手动安装" : "打开所在文件夹" } : undefined
  };
}

/** A completed download gets its own reminder, even if the release notes were seen earlier. */
export function reminderId(state: AppUpdateState | null | undefined) {
  if (state?.status !== "available" || !state.release) return;
  const phase = state.transfer?.phase ?? "available";
  if (phase === "downloading" || phase === "preparing" || phase === "paused") return;
  return state.release.version + "/" + (state.transfer?.error ? "error" : phase);
}

export function remindLater(id: string) {
  const until = Date.now() + THREE_DAYS;
  try { localStorage.setItem(REMINDER_KEY, JSON.stringify({ id, until })); }
  catch { /* The open window can still honor the delay. */ }
  return until;
}

export function reminderTime(id: string) {
  try {
    const value = JSON.parse(localStorage.getItem(REMINDER_KEY) ?? "null");
    if (value?.id === id && Number.isFinite(value.until)) return Math.min(Date.now() + THREE_DAYS, value.until);
  } catch { /* Ignore unreadable preferences. */ }
  return 0;
}

/** Wait for a quiet moment in the foreground. A presentation may still be open without native full screen. */
export function waitForUpdatePrompt(show: () => void) {
  let timer: number;
  let composing = false;
  let dragging = false;
  function schedule() {
    window.clearTimeout(timer);
    if (document.hidden || !document.hasFocus() || document.fullscreenElement || composing || dragging) return;
    const editing = document.activeElement?.closest('input, textarea, [contenteditable="true"], math-field');
    timer = window.setTimeout(() => {
      if (document.hidden || !document.hasFocus() || document.fullscreenElement) return;
      const overlays = document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .modal-overlay, .wb-overlay');
      if (Array.from(overlays).some(element => element.checkVisibility?.() !== false)) schedule();
      else show();
    }, editing ? 8000 : 1200);
  }
  const activity = (event: Event) => {
    if (event.type === "compositionstart") composing = true;
    const lostFocus = event.type === "blur" && event.target === window;
    if (event.type === "compositionend" || lostFocus) composing = false;
    if (event.type === "pointerdown") dragging = true;
    if (["pointerup", "pointercancel", "dragend"].includes(event.type) || lostFocus) dragging = false;
    schedule();
  };
  const events = ["keydown", "input", "compositionstart", "compositionend", "pointerdown", "pointerup", "pointercancel", "dragend", "wheel", "focus", "blur"];
  for (const name of events) window.addEventListener(name, activity, { capture: true, passive: true });
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("fullscreenchange", schedule);
  schedule();
  return () => {
    window.clearTimeout(timer);
    for (const name of events) window.removeEventListener(name, activity, true);
    document.removeEventListener("visibilitychange", schedule);
    document.removeEventListener("fullscreenchange", schedule);
  };
}

export function formatAssetSize(bytes: number | undefined): string | undefined {
  if (!bytes || bytes <= 0) return undefined;
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + " MB";
  if (bytes >= 1024) return Math.round(bytes / 1024) + " KB";
  return bytes + " B";
}

export function formatReleaseNotes(notes: string): string {
  return notes
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*[-*]\s+/gm, "• ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Keep any compatibility notice above the first section. Installer instructions belong on the release page. */
export function updateHighlights(notes: string) {
  const text = notes.replace(/\r\n?/g, "\n").split(/^##\s+下载\s*$|^完整更新记录[：:]/m)[0].trim();
  const section = text.search(/^#{2,3} /m);
  return {
    summary: formatReleaseNotes(section > 0 ? text.slice(0, section) : text),
    details: section > 0 ? text.slice(section).trim() : ""
  };
}
