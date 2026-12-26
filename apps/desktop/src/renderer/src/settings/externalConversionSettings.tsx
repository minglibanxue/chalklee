import { useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import { CircleOff } from "lucide-react";
import type { AiServicesView } from "../../../shared/settings/aiProviders";
import { OCR_NONE, type OcrProviderId, type OcrSettingsView } from "../../../shared/settings/ocr";
import { ConversionRequirementsRow, KnowledgeTagSetting, RedrawRequirementsRow, type LeaveGuard } from "./AiModelSettings";
import { ChoiceRow, OCR_PREFIX } from "./addedServices";
import { newOcrProviderId, OcrForm, ocrJobs } from "./OcrSettings";
import { SettingsGroup, SettingsRow, SettingsSwitch, settingsErrorMessage } from "./settingsControls";

/**
 * What external AI apps convert originals and redraw pictures by, kept where the workspace is: a teacher with no model in
 * ChalkLee sets it here. `form` takes the page's place while a recognition service is added or changed.
 */
export function useExternalConversionSettings({ available = true, workspaceRoot, services, footnote, onServices, leaveGuard }: {
  /** Off where these belong to another computer that does not offer them. */
  available?: boolean;
  workspaceRoot: string | null;
  services: AiServicesView | null;
  footnote?: string;
  onServices(view: AiServicesView): void;
  leaveGuard: MutableRefObject<LeaveGuard | null>;
}): { form: ReactNode; groups: ReactNode } {
  // The OCR models are the ones in ChalkLee AI's list; which one external AI applications may use is chosen here.
  const [ocr, setOcr] = useState<OcrSettingsView | null>(null);
  const [ocrError, setOcrError] = useState("");
  const [fallbackError, setFallbackError] = useState("");
  // This page has no list of services, so the chosen one is changed or deleted from its row.
  const [ocrForm, setOcrForm] = useState<{ provider: OcrProviderId } | { configId: string } | null>(null);
  useEffect(() => {
    if (ocrForm || !available) return;
    let current = true;
    window.chalkLee.getOcrSettings().then(value => { if (current) setOcr(value); }, error => { if (current) setOcrError(settingsErrorMessage(error)); });
    return () => { current = false; };
  }, [ocrForm, available]);
  if (!available) return { form: null, groups: null };
  if (ocrForm && ocr) {
    const config = "configId" in ocrForm ? ocr.configs.find(item => item.id === ocrForm.configId) : undefined;
    if (config || "provider" in ocrForm) return { groups: null, form: <OcrForm key={config?.id ?? "new"} view={ocr} config={config} provider={config?.provider ?? (ocrForm as { provider: OcrProviderId }).provider}
      jobs={config ? ocrJobs(ocr, config.id) : []} leaveGuard={leaveGuard} from="外部 AI 连接" external={!config} onBack={() => setOcrForm(null)} /> };
  }
  const chooseOcr = (choice: string) => {
    setOcrError("");
    window.chalkLee.chooseExternalOcr(choice).then(setOcr, error => setOcrError(settingsErrorMessage(error)));
  };
  return { form: null, groups: <><SettingsGroup id="mcp-conversion" title="外部 AI 转换">
    <ChoiceRow id="mcp-ocr" label="文字识别（OCR）" description="选填，外部 AI 转换扫描件和图片页时识别更快、裁图更准" view={ocr && { choice: ocr.external, configs: ocr.configs }}
      prefix={OCR_PREFIX} addLabel="添加文字识别…" error={ocrError}
      none={{ value: OCR_NONE, label: "由外部 AI 自己识别", title: "扫描件和图片页由外部 AI 自己识别", icon: <CircleOff size={14} /> }}
      onChoose={chooseOcr} onAdd={() => setOcrForm({ provider: newOcrProviderId(ocr) })} onEdit={configId => setOcrForm({ configId })} />
    {/* External AI's own: turning it on spends another account only on what external AI reads, not on ChalkLee AI's conversions. */}
    <SettingsRow id="mcp-ocr-fallback" label="余额不足时自动切换" description="所选文字识别余额用完时，改用已添加的其他配置继续识别" error={fallbackError || undefined}>
      <SettingsSwitch checked={ocr?.externalFallback ?? false} disabled={!ocr} label="余额不足时自动切换"
        onChange={enabled => { setFallbackError(""); window.chalkLee.setExternalOcrFallback(enabled).then(setOcr, error => setFallbackError(settingsErrorMessage(error))); }} />
    </SettingsRow>
    <KnowledgeTagSetting key={workspaceRoot} id="mcp-conversion-knowledge" root={workspaceRoot} />
    <ConversionRequirementsRow id="mcp-conversion-requirements"
      description="选填，直接用自然语言写下额外要求（如标点、公式、版式或补答案），与 ChalkLee AI 共用"
      saved={services?.conversionRequirements} onServices={onServices} />
  </SettingsGroup>
  <SettingsGroup id="mcp-redraw" title="外部 AI 重画题图" footnote={footnote}>
    <RedrawRequirementsRow id="mcp-redraw-requirements"
      description="选填，直接用自然语言写下额外要求（如颜色、字体或线条粗细），与 ChalkLee AI 共用"
      saved={services?.redrawRequirements} onServices={onServices} />
  </SettingsGroup></> };
}
