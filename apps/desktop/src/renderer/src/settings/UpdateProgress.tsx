import { Pause, Play } from "lucide-react";
import type { AppUpdateState } from "../../../shared/settings/app";
import { formatAssetSize } from "./updateReminder";

export function updateProgress(state: AppUpdateState | null | undefined) {
  const transfer = state?.transfer;
  if (state?.status !== "available" || !state.release || !transfer ||
    (transfer.phase !== "downloading" && transfer.phase !== "paused")) return null;
  const total = state.release.assetSize;
  const paused = transfer.phase === "paused";
  const percent = total ? Math.floor(transfer.received * 100 / total) : 0;
  const verifying = !paused && percent === 100;
  const received = formatAssetSize(transfer.received) ?? "0 B";
  return {
    paused, verifying, percent,
    size: total ? received + " / " + formatAssetSize(total) : received,
    title: paused ? "下载已暂停" : verifying ? "正在校验更新" : "正在下载更新"
  };
}

type Progress = NonNullable<ReturnType<typeof updateProgress>>;

export function UpdateTrack({ progress }: { progress: Progress }) {
  return <span className="update-track" role="progressbar" aria-label={progress.title} aria-valuenow={progress.percent}>
    <span style={{ width: progress.percent + "%" }} />
  </span>;
}

export function UpdateProgress({ progress, inline = false }: { progress: Progress; inline?: boolean }) {
  return <div className="update-progress" data-paused={progress.paused || undefined}>
    <UpdateTrack progress={progress} />
    <div className="update-progress-values">
      <span>{inline ? progress.title + "　" : ""}{progress.size}</span>
      <strong>{progress.percent}%</strong>
    </div>
  </div>;
}

export function UpdateProgressAction({ progress, manage }: {
  progress: Progress; manage(action: "download" | "cancel"): void;
}) {
  if (progress.verifying) return null;
  const Icon = progress.paused ? Play : Pause;
  return <button type="button" className={progress.paused ? "primary settings-primary" : "settings-secondary"}
    onClick={() => manage(progress.paused ? "download" : "cancel")}>
    <Icon size={14} aria-hidden="true" />{progress.paused ? "继续下载" : "暂停下载"}
  </button>;
}
