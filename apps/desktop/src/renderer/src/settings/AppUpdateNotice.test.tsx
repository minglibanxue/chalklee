import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { parseHTML } from "linkedom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hasUnseenAppUpdate, type AppUpdateState } from "../../../shared/settings/app";
import { AppUpdateNotice } from "./AppUpdateNotice";
import { AboutSettings } from "./AboutSettings";

const release = {
  version: "1.2.0", tagName: "v1.2.0", releaseUrl: "https://example.org/", assetSize: 100,
  notes: "排版更灵活。\n\n旧版需升级后才能打开新文档。\n\n## 排版\n\n- 支持双栏\n\n## 下载\n\n安装步骤"
};
const available: AppUpdateState = {
  status: "available", release, currentVersion: "1.1.0", transfer: { phase: "available", received: 0, restart: true }
};
const ready: AppUpdateState = { ...available, transfer: { phase: "ready", received: 100, restart: true } };
let root: Root;
let fullScreen: (value: boolean) => void;
let focused: boolean;
const manage = vi.fn(async (_action: string, _version: string) => {});
const external = vi.fn(async (_target: string) => {});
const dismiss = vi.fn(async (version: string) => ({ ...available, dismissedVersion: version }));
const dialog = () => document.querySelector('[role="dialog"]');
const wait = (ms = 2500) => act(() => { vi.advanceTimersByTime(ms); });
const click = (label: string) => act(async () => {
  const button = [...document.querySelectorAll("button")].find(element => element.textContent === label);
  if (!button) throw Error("按钮不存在 " + label);
  button.click();
});
function render(update: AppUpdateState) {
  root.render(hasUnseenAppUpdate(update) ? <AppUpdateNotice update={update} logo="" toastVisible={false} onUpdate={render} /> : null);
}
const show = (update: AppUpdateState) => act(() => { render(update); });

beforeEach(() => {
  vi.useFakeTimers();
  const { window, document } = parseHTML('<html><body><div id="root"></div></body></html>');
  vi.stubGlobal("window", window);
  vi.stubGlobal("document", document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) });
  focused = true;
  document.hasFocus = () => focused;
  Object.assign(window, { chalkLee: {
    onWindowFullScreen: (notify: typeof fullScreen) => { fullScreen = notify; notify(false); return () => {}; },
    manageAppUpdate: manage, openAppUpdateDownload: external, dismissAppUpdate: dismiss
  } });
  root = createRoot(document.getElementById("root")!);
});
afterEach(() => {
  act(() => root.unmount());
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the compatibility note visible and postpones the same release across window reopens for three days", async () => {
  show(available); wait();
  expect(dialog()?.textContent).toContain("旧版需升级");
  expect(dialog()?.textContent).not.toContain("支持双栏");
  await click("查看更新详情");
  expect(dialog()?.textContent).toContain("支持双栏");
  expect(dialog()?.textContent).not.toContain("安装步骤");
  await click("稍后提醒");
  show({ ...available, status: "idle" }); show(available);
  wait(3 * 86400000 - 1);
  expect(dialog()).toBeNull();
  wait();
  expect(dialog()).toBeTruthy();
  expect(manage).not.toHaveBeenCalled();
  expect(dismiss).not.toHaveBeenCalled();
});

it("leaves a skipped version to About but offers a newer release", async () => {
  show(available); wait();
  await click("跳过此版本");
  expect(dismiss).toHaveBeenCalledWith("1.2.0");
  expect(dialog()).toBeNull();
  show({ ...available, release: { ...release, version: "1.3.0" } }); wait();
  expect(dialog()?.textContent).toContain("1.3.0");
});

it("waits for the foreground, native full screen, presentations and composition to finish", () => {
  focused = false;
  show(available); wait();
  expect(dialog()).toBeNull();
  act(() => fullScreen(true));
  focused = true;
  window.dispatchEvent(new window.Event("focus")); wait();
  expect(dialog()).toBeNull();
  const slide = document.createElement("div");
  slide.setAttribute("role", "dialog");
  document.body.append(slide);
  act(() => fullScreen(false)); wait();
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
  slide.remove();
  window.dispatchEvent(new window.Event("compositionstart")); wait(10000);
  expect(dialog()).toBeNull();
  window.dispatchEvent(new window.Event("compositionend")); wait();
  expect(dialog()).toBeTruthy();
});

it("continues in the background and requires separate consent after verification", async () => {
  show(available); wait();
  await click("下载更新");
  expect(manage).toHaveBeenCalledWith("download", "1.2.0");
  show({ ...available, transfer: { phase: "downloading", received: 42, restart: true } });
  expect(dialog()).toBeNull();
  expect(document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("42");
  act(() => document.querySelector("button")!.click());
  expect(dialog()?.textContent).toContain("正在下载更新");
  expect(dialog()?.textContent).toContain("42 B / 100 B");
  await click("后台下载");
  expect(dialog()).toBeNull();
  show(ready); wait();
  expect(manage).toHaveBeenCalledTimes(1);
  await click("重启并更新");
  expect(manage).toHaveBeenLastCalledWith("install", "1.2.0");
});

it("keeps a paused transfer accessible, resumes it in place and waits for verification", async () => {
  const transfer = (phase: "downloading" | "paused", received: number) => show({
    ...available, transfer: { phase, received, restart: true }
  });
  transfer("downloading", 42);
  act(() => document.querySelector("button")!.click());
  await click("暂停下载");
  expect(manage).toHaveBeenLastCalledWith("cancel", "1.2.0");
  transfer("paused", 42);
  expect(dialog()?.textContent).toContain("下载已暂停");
  await click("收起");
  expect(dialog()).toBeNull();
  expect(manage).toHaveBeenCalledTimes(1);
  act(() => document.querySelector("button")!.click());
  await click("继续下载");
  expect(manage).toHaveBeenLastCalledWith("download", "1.2.0");
  transfer("downloading", 70);
  expect(dialog()?.textContent).toContain("70%");
  transfer("downloading", 100);
  expect(dialog()?.textContent).toContain("正在校验更新");
  expect(dialog()?.textContent).not.toContain("暂停下载");
  expect(dialog()?.textContent).not.toContain("重启并更新");
  show(ready);
  expect(dialog()?.textContent).toContain("重启并更新");
  expect(manage).toHaveBeenCalledTimes(2);
});

it("allows a failed download to be retried even when the same error happens twice", async () => {
  const failure: AppUpdateState = { ...available, transfer: { phase: "failed", received: 0, restart: true, error: "空间不足" } };
  for (let i = 0; i < 2; i++) {
    show(failure); wait();
    expect(dialog()?.textContent).toContain("空间不足");
    await click("重新下载");
    show({ ...available, transfer: { phase: "downloading", received: 0, restart: true } });
  }
  expect(manage).toHaveBeenCalledTimes(2);
  show({ ...ready, transfer: { phase: "ready", received: 100, restart: false } }); wait();
  await click("打开安装包");
  expect(manage).toHaveBeenLastCalledWith("install", "1.2.0");
});

it("offers manual installation after recovery and the folder only when the installer cannot open", async () => {
  show({ ...ready, installError: "更新未完成，已保留原版本。",
    transfer: { phase: "ready", received: 100, restart: true, fallback: "manual" } });
  wait();
  expect(dialog()?.textContent).toContain("已保留原版本");
  expect(dialog()?.textContent).toContain("重试更新");
  expect(dialog()?.textContent).not.toContain("打开所在文件夹");
  await click("手动安装");
  expect(manage).toHaveBeenLastCalledWith("manual", "1.2.0");

  const blocked: AppUpdateState = { ...ready, transfer: {
    phase: "ready", received: 100, restart: true, fallback: "reveal", error: "无法打开安装包。"
  } };
  show(blocked); wait();
  expect(dialog()?.textContent).not.toContain("打开发布页");
  await click("打开所在文件夹");
  expect(manage).toHaveBeenLastCalledWith("reveal", "1.2.0");
  show({ ...ready, transfer: { phase: "preparing", received: 100, restart: true } });
  show(blocked); wait();
  expect(dialog()).toBeNull();
});

it("only offers a fresh download when the cached installer is no longer valid", async () => {
  show({ ...ready, transfer: { phase: "invalid", received: 0, restart: true, error: "无法验证安装包，请重新下载。" } });
  wait();
  expect(dialog()?.querySelector("footer")?.textContent).toBe("重新下载");
  await click("重新下载");
  expect(manage).toHaveBeenCalledWith("download", "1.2.0");
  expect(external).not.toHaveBeenCalled();
});

it("uses the browser on builds without an in-app transfer", async () => {
  show({ ...available, transfer: undefined }); wait();
  await click("前往下载");
  expect(external).toHaveBeenCalledWith("installer");
  expect(manage).not.toHaveBeenCalled();
  expect(dialog()).toBeNull();
});

it("does not repeat the version already seen in About", () => {
  act(() => root.render(<AboutSettings info={{ name: "ChalkLee", version: "1.1.0", electron: "1", chrome: "1", node: "1",
    os: "macOS", arch: "arm64", dataDirectory: "/data" }} logoSrc="" update={available} onLater={() => {}} />));
  show(available); wait();
  expect(dialog()).toBeNull();
  show(ready); wait();
  expect(dialog()?.textContent).toContain("新版本已下载");
});
