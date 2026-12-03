import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Check, ClipboardPaste, ExternalLink, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { AI_SETUP_PROVIDERS, aiProviderPreset, aiSetupProviderFor, namingService, type AiServiceView, type AiSetupProvider, type AiSetupView } from "../../../shared/settings/aiProviders";
import { AiProviderLogo } from "../ui/AiProviderLogo";
import { SettingsGroup, settingsErrorMessage } from "./settingsControls";

/** The clipboard's text, or nothing when it cannot be read. */
const readClipboard = () => Promise.resolve().then(() => window.chalkLee.readText()).then(text => text.trim(), () => "");

/** Where a service hands out keys: its China Mainland site, where the guide sends teachers first. */
const keyPage = (guided: AiSetupProvider) => {
  const place = guided.places[0];
  const preset = aiProviderPreset(place.provider);
  return preset.regions?.find(region => region.id === (place.region ?? "cn"))?.keyUrl ?? preset.keyUrl ?? guided.consoleUrl;
};

/** Step instructions per service: DeepSeek has verified page names and measured cost; Qianwen explains Token Plan in Chinese. */
const STEPS: Record<string, { pay: string; key: string }> = {
  deepseek: {
    pay: "用手机号登录开放平台充值，费用付给 DeepSeek，10 元可转换几百页原稿",
    key: "在“API keys”页点“创建 API key”（名称随意），创建后立即复制 sk- 开头的那串字符"
  },
  qianwen: {
    pay: "注册登录后开通套餐（Token Plan），或充值按量付费，费用付给千问",
    key: "在 API Key 页面新建一个，创建后立即复制下来"
  }
};
const stepsOf = (guided: AiSetupProvider) => STEPS[guided.id] ?? { pay: "注册登录开放平台并充值，按实际用量计费", key: "在 API Key 页面新建一个，创建后立即复制下来" };

type Status =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "error"; message: string }
  | { kind: "unpaid"; balance?: string }
  | { kind: "ready"; balance?: string };

/**
 * The way in for a teacher who has never used an API: pick a service (DeepSeek unless they already have another),
 * then three steps done mostly on its site. A key copied there is filled in when the teacher comes back, checked
 * with the service and saved, with no save button; every other service stays one click away in the full form.
 */
export function ModelSetup({ footnote, initialUnpaid, onSaved, onOther }: {
  footnote?: ReactNode;
  /** A key saved earlier whose account still lacked balance, restored when settings reopen. */
  initialUnpaid?: AiServiceView;
  /** Each time a service accepted a key and it was saved; `available` says whether the account can pay for a conversion. */
  onSaved(view: AiSetupView): void;
  onOther(): void;
}) {
  const [guided, setGuided] = useState<AiSetupProvider>(() => aiSetupProviderFor(initialUnpaid?.provider) ?? AI_SETUP_PROVIDERS[0]);
  const [key, setKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [status, setStatus] = useState<Status>(() => initialUnpaid ? { kind: "unpaid" } : { kind: "idle" });
  const savedId = useRef<string | undefined>(initialUnpaid?.id);
  const request = useRef(0);
  const latest = useRef({ key, status, guided, savedId: savedId.current, onSaved, change: (_value: string) => {} });

  const check = async (value: string) => {
    const id = ++request.current;
    setStatus({ kind: "checking" });
    try {
      const result = await window.chalkLee.setupAiService(guided.id, value, savedId.current);
      if (id !== request.current) return;
      savedId.current = result.savedId;
      setStatus(result.available ? { kind: "ready", balance: result.balance } : { kind: "unpaid", balance: result.balance });
      latest.current.onSaved(result);
    } catch (error) {
      if (id === request.current) setStatus({ kind: "error", message: settingsErrorMessage(error) });
    }
  };
  /** A key shaped like the service's own, or one just pasted, is checked at once; anything typed waits for 检查 or Enter. */
  const change = (value: string, pasted = false) => {
    setKey(value);
    request.current++;
    const trimmed = value.trim();
    if (trimmed && (pasted || guided.keyPattern?.test(trimmed))) void check(trimmed);
    else setStatus(savedId.current && !trimmed ? { kind: "unpaid" } : { kind: "idle" });
  };
  latest.current = { key, status, guided, savedId: savedId.current, onSaved, change };
  const paste = async () => {
    const text = await readClipboard();
    if (text) change(text, true);
    else setStatus({ kind: "error", message: namingService(`剪贴板里没有内容，请先在${guided.label}复制 API Key。`) });
  };
  const choose = (next: AiSetupProvider) => {
    if (next.id === guided.id) return;
    request.current++;
    // A key saved for one service is not updated with another's.
    savedId.current = undefined;
    setGuided(next); setKey(""); setShowKey(false); setStatus({ kind: "idle" });
  };
  // Coming back from the service with a key copied fills it in; only text shaped like its keys is taken.
  useEffect(() => {
    const pickUp = () => {
      if (latest.current.key || latest.current.savedId || latest.current.status.kind === "checking") return;
      void readClipboard().then(text => {
        const { key: current, savedId: existing, guided: service } = latest.current;
        if (!current && !existing && service.keyPattern?.test(text)) latest.current.change(text);
      });
    };
    pickUp();
    window.addEventListener("focus", pickUp);
    return () => window.removeEventListener("focus", pickUp);
  }, [guided]);

  const trimmed = key.trim();
  const saved = status.kind === "ready" || status.kind === "unpaid";
  const hasStoredUnpaid = Boolean(!trimmed && savedId.current && status.kind === "unpaid");
  const steps = stepsOf(guided);
  return <SettingsGroup id="ai-services" title="接上 AI 大模型" footnote={footnote}
    action={<button type="button" className="settings-text-button" data-setting-id="ai-add" onClick={onOther}>使用其他服务</button>}>
    <div className="model-setup-providers" role="radiogroup" aria-label="AI 大模型服务">
      {AI_SETUP_PROVIDERS.map((item, index) => <button key={item.id} type="button" role="radio" aria-checked={item.id === guided.id}
        className={item.id === guided.id ? "selected" : undefined} onClick={() => choose(item)}>
        <AiProviderLogo provider={item.places[0].provider} /><span>{item.label}</span>
        {index === 0 ? <small className="model-setup-rec">推荐</small> : null}
      </button>)}
    </div>
    <div className="model-setup-step">
      <span className="model-setup-number" aria-hidden="true">1</span>
      <div className="settings-row-text">
        <span className="settings-row-label">注册并充值</span>
        <span className="settings-row-description">{steps.pay}</span>
      </div>
      <a className="settings-secondary" href={guided.consoleUrl} target="_blank" rel="noreferrer">{namingService(`打开${guided.label}`)}<ExternalLink size={13} aria-hidden="true" /></a>
    </div>
    <div className="model-setup-step">
      <span className="model-setup-number" aria-hidden="true">2</span>
      <div className="settings-row-text">
        <span className="settings-row-label">创建 API Key</span>
        <span className="settings-row-description">{steps.key}</span>
      </div>
      <a className="settings-secondary" href={keyPage(guided)} target="_blank" rel="noreferrer">打开 API Key 页面<ExternalLink size={13} aria-hidden="true" /></a>
    </div>
    <div className="model-setup-step" data-setting-id="ai-key">
      <span className={`model-setup-number${saved ? " done" : ""}`} aria-hidden="true">{saved ? <Check size={13} strokeWidth={2.5} /> : 3}</span>
      <div className="settings-row-text">
        <label className="settings-row-label" htmlFor="model-setup-key">粘贴 API Key</label>
        <span className="settings-row-description">{guided.keyPattern ? "复制后回到这里，会自动填入并验证" : "粘贴后会自动验证"}</span>
      </div>
      <div className="model-setup-field">
        <div className="settings-input-group">
          <input id="model-setup-key" className="settings-input" type={showKey ? "text" : "password"} autoComplete="off" spellCheck={false} value={key}
            placeholder={hasStoredUnpaid ? "已保存 API Key，也可粘贴新的 Key" : namingService(`粘贴${guided.label}的 API Key`)}
            onChange={event => change(event.target.value, (event.nativeEvent as InputEvent).inputType === "insertFromPaste")}
            onKeyDown={event => { if (event.key === "Enter" && trimmed && status.kind !== "checking") { event.preventDefault(); void check(trimmed); } }} />
          {key ? <button type="button" className="settings-icon-button settings-key-toggle" aria-label={showKey ? "隐藏 API Key" : "显示 API Key"} aria-pressed={showKey}
            title={showKey ? "隐藏" : "显示"} onClick={() => setShowKey(value => !value)}>{showKey ? <EyeOff size={14} /> : <Eye size={14} />}</button> : null}
        </div>
        {trimmed && status.kind === "idle"
          ? <button type="button" className="settings-secondary" onClick={() => void check(trimmed)}>检查</button>
          : <button type="button" className="settings-secondary" onClick={() => void paste()}><ClipboardPaste size={14} aria-hidden="true" />粘贴</button>}
      </div>
      <SetupStatus status={status} guided={guided} onRetry={() => void check(trimmed)} />
    </div>
  </SettingsGroup>;
}

function SetupStatus({ status, guided, onRetry }: { status: Status; guided: AiSetupProvider; onRetry(): void }) {
  if (status.kind === "idle") return null;
  if (status.kind === "checking") return <p className="settings-status model-setup-status" role="status"><LoaderCircle size={14} className="settings-spin" aria-hidden="true" /><span>{namingService(`正在验证${guided.label}的 API Key…`)}</span></p>;
  if (status.kind === "error") return <p className="settings-status error model-setup-status" role="alert"><AlertCircle size={14} aria-hidden="true" /><span>{status.message}</span></p>;
  if (status.kind === "ready") return <p className="settings-status ok model-setup-status" role="status"><Check size={14} aria-hidden="true" /><span>{status.balance ? `已接好，余额 ${status.balance}` : "已接好"}</span></p>;
  const unpaidText = status.balance
    ? `Key 已保存，但账户余额不足（${status.balance}）。在第 1 步充值后，点“重新检查”。`
    : guided.id === "qianwen"
      ? "Key 已保存，但账户余额不足或还没开通套餐。在第 1 步充值或开通套餐后，点“重新检查”。"
      : "Key 已保存，但账户余额不足。在第 1 步充值后，点“重新检查”。";
  return <div className="settings-status warn model-setup-status" role="alert">
    <AlertCircle size={14} aria-hidden="true" />
    <span>{unpaidText}</span>
    <button type="button" className="settings-text-button" onClick={onRetry}>重新检查</button>
  </div>;
}
