import { useEffect, useId, useRef, useState, type MutableRefObject } from "react";
import { ExternalLink } from "lucide-react";
import { uniqueName } from "../../../shared/settings/addedServices";
import {
  OCR_BUILT_IN_LABELS, ocrKeyLabel, ocrProvider, QWEN_LAYOUT_MODEL, QWEN_OCR_WORKSPACE_ID,
  type OcrConfigDraft, type OcrConfigView, type OcrKeyField, type OcrProviderId, type OcrSettingsView
} from "../../../shared/settings/ocr";
import { AppSelect } from "../ui/AppSelect";
import type { LeaveGuard } from "./AiModelSettings";
import {
  ConfigFooter, deleteQuestion, KeyRow, OCR_PREFIX, providerOptions, ServiceIcon, UNTOUCHED_KEY,
  type FormStatus, type Job, type KeyDraft
} from "./addedServices";
import { SettingsBackLink, SettingsDisclosure, SettingsGroup, SettingsPageHeader, SettingsRow, settingsErrorMessage } from "./settingsControls";

/**
 * What an OCR model is doing, said before it is deleted. External AI applications are named only when they read with it
 * alone; reading with ChalkLee AI's choice is that job too.
 */
export const ocrJobs = (view: OcrSettingsView | null, id: string): Job[] => view?.choice === id ? ["ocr"] : view?.external === id ? ["external"] : [];
/** The provider a new OCR model starts from: DeepSeek OCR until there is one, then PaddleOCR-VL. */
export const newOcrProviderId = (view: OcrSettingsView | null): OcrProviderId => view?.configs.some(item => item.provider === "deepseek") ? "baidu-paddleocr-vl" : "deepseek";

/** Adds an OCR model, which then recognizes scanned pages, or changes or deletes one. */
export function OcrForm({ view, config, provider: initialProvider, jobs, leaveGuard, onBack, from = "ChalkLee AI", external = false }: {
  view: OcrSettingsView;
  config?: OcrConfigView;
  provider: OcrProviderId;
  jobs: readonly Job[];
  leaveGuard: MutableRefObject<LeaveGuard | null>;
  onBack(): void;
  /** The page the form goes back to. */
  from?: string;
  /** Added from the 外部连接 page: it becomes what external AI applications read with. */
  external?: boolean;
}) {
  const id = useId();
  const [provider, setProvider] = useState<OcrProviderId>(config?.provider ?? initialProvider);
  const service = ocrProvider(provider);
  const takenNames = [...view.configs.filter(item => item !== config).map(item => item.name), ...Object.values(OCR_BUILT_IN_LABELS)];
  const defaultName = uniqueName(service.label, takenNames);
  const [name, setName] = useState(config?.name ?? defaultName);
  // Until edited, a new model's name follows its provider.
  const [nameTouched, setNameTouched] = useState(false);
  const shownName = config || nameTouched ? name : defaultName;
  const [keys, setKeys] = useState<Record<OcrKeyField, KeyDraft>>({ apiKey: UNTOUCHED_KEY, secretKey: UNTOUCHED_KEY });
  const [model, setModel] = useState(config?.model ?? service.models?.[0]);
  const aiStudio = provider === "aistudio-paddleocr-vl";
  const [workspaceId, setWorkspaceId] = useState(config?.workspaceId ?? "");
  // A self-hosted service starts from the usual address of one on this computer.
  const [baseUrl, setBaseUrl] = useState(config?.baseUrl ?? service.baseUrl ?? "");
  const [busy, setBusy] = useState<"save" | "test" | "delete" | null>(null);
  const [status, setStatus] = useState<FormStatus>(null);
  const saved = (field: OcrKeyField) => Boolean(config && (field === "apiKey" ? config.hasApiKey : config.hasSecretKey));
  const touched = service.keys.some(field => keys[field].touched);
  const dirty = touched || provider !== (config?.provider ?? initialProvider) || shownName.trim() !== (config?.name ?? defaultName)
    || model !== (config?.model ?? service.models?.[0])
    || provider === "qwen-ocr" && workspaceId.trim() !== (config?.workspaceId ?? "")
    || Boolean(service.baseUrl) && baseUrl.trim() !== (config?.baseUrl ?? service.baseUrl);
  const hasKey = (field: OcrKeyField) => keys[field].touched ? Boolean(keys[field].value.trim()) : saved(field);
  const ready = (service.keysOptional || service.keys.every(hasKey)) && (provider !== "qwen-ocr" || QWEN_OCR_WORKSPACE_ID.test(workspaceId.trim()))
    && (!service.baseUrl || Boolean(baseUrl.trim()));
  const fail = (error: unknown) => setStatus({ ok: false, message: settingsErrorMessage(error) });
  const draft = (): OcrConfigDraft => ({
    ...(config ? { id: config.id } : external ? { external: true } : {}), name: shownName.trim(), provider,
    ...(model ? { model } : {}),
    ...(provider === "qwen-ocr" ? { workspaceId: workspaceId.trim() } : {}),
    ...(service.baseUrl ? { baseUrl: baseUrl.trim() } : {}),
    ...Object.fromEntries(service.keys.filter(field => keys[field].touched).map(field => [field, keys[field].value]))
  });
  /** Saves in place, so the unsaved-changes question can carry on wherever the person was going. */
  const save = async () => {
    if (busy) return false;
    setBusy("save"); setStatus(null);
    try {
      await window.chalkLee.saveOcrConfig(draft());
      latest.current.dirty = false;
      return true;
    } catch (error) { fail(error); return false; }
    finally { setBusy(null); }
  };
  const remove = async () => {
    if (busy || !config) return;
    setBusy("delete"); setStatus(null);
    try {
      await window.chalkLee.deleteOcrConfig(config.id);
      latest.current.dirty = false;
      onBack();
    } catch (error) { fail(error); }
    finally { setBusy(null); }
  };
  const latest = useRef({ dirty, save, label: shownName }); latest.current = { dirty, save, label: shownName };
  useEffect(() => {
    leaveGuard.current = { dirty: () => latest.current.dirty, label: () => latest.current.label.trim() || "这个配置", save: () => latest.current.save() };
    return () => { leaveGuard.current = null; };
  }, [leaveGuard]);
  const test = async () => {
    if (busy) return;
    setBusy("test"); setStatus(null);
    try {
      const result = await window.chalkLee.testOcrConnection(draft());
      setStatus({ ok: true, message: `连接成功，用时 ${(result.latencyMs / 1000).toFixed(1)} 秒` });
    } catch (error) { fail(error); }
    finally { setBusy(null); }
  };
  const keyRow = (field: OcrKeyField) => <KeyRow key={`${provider}-${field}`} id={field === "apiKey" ? "ocr-api-key" : "ocr-secret-key"} inputId={`${id}-${field}`} label={ocrKeyLabel(provider, field)}
    hint={field !== "apiKey" ? undefined : service.keyUrl ? <a className="settings-inline-link" href={service.keyUrl} target="_blank" rel="noreferrer">获取 {ocrKeyLabel(provider, field)}<ExternalLink size={12} aria-hidden="true" /></a>
      : service.keysOptional ? "服务设置了 API Key 时填写" : undefined}
    saved={saved(field)} draft={keys[field]} disabled={Boolean(busy)} onError={fail} reveal={() => window.chalkLee.revealOcrKey(config!.id, field)}
    onChange={value => { setKeys(current => ({ ...current, [field]: { value, touched: true } })); setStatus(null); }} />;
  // A configuration keeps its provider; only a new one can switch.
  const options = config ? [{ value: `${OCR_PREFIX}${provider}`, label: service.label }] : providerOptions("ocr");
  const note = model === "PP-OCRv5" ? "PP-OCRv5 只识别文字。需要保留公式、表格和题图时，请选文档解析模型。"
    : model === QWEN_LAYOUT_MODEL ? "请填写已开通文档解析模型邀测权限的北京业务空间。" : service.note;
  const footnote = note || service.pricingUrl ? <>{note}{note && service.pricingUrl ? " " : null}
    {service.pricingUrl ? <a className="settings-inline-link" href={service.pricingUrl} target="_blank" rel="noreferrer">计费说明<ExternalLink size={12} aria-hidden="true" /></a> : null}</> : undefined;
  const testTitle = provider === "deepseek" ? "检查 Key 是否可用，不消耗额度"
    : provider === "baidu-paddleocr-vl" ? "检查 Key 和接口权限，不消耗识别额度"
      : service.local ? "识别一页测试图片"
        : provider === "doc2x" ? "检查 Key 和上传权限，不消耗识别额度" : "识别一页测试图片，可能消耗识别额度";
  return <div className="settings-form settings-ocr-form">
    <SettingsBackLink label={from} onClick={onBack} />
    <SettingsPageHeader title={config ? "修改文字识别配置" : "添加文字识别配置"} description="专用的 OCR 模型识别更快，题图裁得更准。" />
    <SettingsGroup id="ocr-keys" footnote={footnote}>
      <SettingsRow id="ocr-provider" label="提供商">
        <AppSelect className="settings-select" label="提供商" value={`${OCR_PREFIX}${provider}`} options={options} valueLabel={service.label} disabled={Boolean(busy)} menuWidth={260}
          renderOptionIcon={option => <ServiceIcon value={option.value} />}
          onChange={value => {
            // Keys belong to the provider they were typed for.
            const next = value.slice(OCR_PREFIX.length) as OcrProviderId;
            const nextService = ocrProvider(next);
            setProvider(next); setModel(nextService.models?.[0]); setKeys({ apiKey: UNTOUCHED_KEY, secretKey: UNTOUCHED_KEY });
            setWorkspaceId(""); setBaseUrl(nextService.baseUrl ?? ""); setStatus(null);
          }} />
      </SettingsRow>
      {service.models && model ? <SettingsRow id="ocr-model" label="模型">
        <AppSelect className="settings-select" label="模型" value={model} disabled={Boolean(busy)} menuWidth={260}
          options={service.models.map(value => ({ value, label: value, group: aiStudio ? (value === "PP-OCRv5" ? "仅识别文字" : "文档解析") : undefined }))}
          onChange={value => {
            const selected = service.models?.find(item => item === value);
            if (selected) { setModel(selected); setStatus(null); }
          }} />
      </SettingsRow> : null}
      {service.baseUrl ? <SettingsRow id="ocr-base-url" label="服务地址" htmlFor={`${id}-base-url`}>
        <input id={`${id}-base-url`} type="text" className="settings-input" value={baseUrl} maxLength={2048} placeholder={service.baseUrl} autoComplete="off" spellCheck={false} disabled={Boolean(busy)}
          onChange={event => { setBaseUrl(event.target.value); setStatus(null); }} />
      </SettingsRow> : null}
      {service.keys.map(keyRow)}
      {provider === "qwen-ocr" ? <SettingsRow id="ocr-workspace-id" label="业务空间 ID" htmlFor={`${id}-workspace`}>
        <input id={`${id}-workspace`} type="text" className="settings-input" value={workspaceId} maxLength={63} autoComplete="off" spellCheck={false} disabled={Boolean(busy)}
          onChange={event => { setWorkspaceId(event.target.value); setStatus(null); }} />
      </SettingsRow> : null}
    </SettingsGroup>
    <SettingsDisclosure title="高级">
      <SettingsRow id="ocr-name" label="配置名称" hint="选择时显示" htmlFor={`${id}-name`}>
        <input id={`${id}-name`} type="text" className="settings-input" value={shownName} maxLength={60} spellCheck={false} placeholder={defaultName} disabled={Boolean(busy)}
          onChange={event => { setName(event.target.value); setNameTouched(true); setStatus(null); }} />
      </SettingsRow>
    </SettingsDisclosure>
    <ConfigFooter settingId="ocr-test" busy={busy} status={status} canTest={ready}
      testTitle={testTitle}
      canSave={ready && (!config || dirty)} confirmation={config ? deleteQuestion(config.name, jobs, config.hasApiKey || config.hasSecretKey) : undefined}
      onTest={() => void test()} onSave={() => { void save().then(done => { if (done) onBack(); }); }} onDelete={() => void remove()} />
  </div>;
}
