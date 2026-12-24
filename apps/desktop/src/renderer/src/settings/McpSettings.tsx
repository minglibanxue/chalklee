import { Fragment, useEffect, useState, type MutableRefObject, type ReactNode } from "react";
import { AlertCircle, AlertTriangle, Check, ChevronDown, ChevronRight, CircleOff, Copy, Ellipsis, LoaderCircle, MessageSquare } from "lucide-react";
import { mcpServersJson, type McpSettingsView } from "../../../shared/settings/app";
import workbuddyLogo from "../assets/ai-providers/workbuddy-color.svg";
import codexLogo from "../assets/ai-providers/codex-color.svg";
import antigravityLogo from "../assets/ai-providers/antigravity-color.svg";
import doubaoWorkLogo from "../assets/external-apps/doubao-work.png";
import qwenWorkLogo from "../assets/external-apps/qwen-work.png";
import type { McpClientTab } from "./settingsSearch";
import type { AiServicesView } from "../../../shared/settings/aiProviders";
import { OCR_NONE, type OcrProviderId, type OcrSettingsView } from "../../../shared/settings/ocr";
import { ConversionRequirementsRow, KnowledgeTagSetting, type LeaveGuard } from "./AiModelSettings";
import { ChoiceRow, OCR_PREFIX } from "./addedServices";
import { newOcrProviderId, OcrForm, ocrJobs } from "./OcrSettings";
import { SettingsBackLink, SettingsCopyBlock, SettingsGroup, SettingsPageHeader, SettingsRow, SettingsSwitch, settingsErrorMessage, useCopy } from "./settingsControls";

interface McpClientEntry {
  id: McpClientTab;
  label: string;
  guideTitle: string;
  anchor: string;
  logo?: string;
  framedLogo?: boolean;
  tileLogo?: boolean;
}

const CLIENTS: readonly McpClientEntry[] = [
  { id: "workbuddy", label: "WorkBuddy", guideTitle: "在 WorkBuddy 中添加 ChalkLee", anchor: "mcp-workbuddy", logo: workbuddyLogo },
  { id: "doubao-work", label: "豆包工作", guideTitle: "在豆包工作中添加 ChalkLee", anchor: "mcp-doubao-work", logo: doubaoWorkLogo },
  { id: "qwen-work", label: "千问办公", guideTitle: "在千问办公中添加 ChalkLee", anchor: "mcp-qwen-work", logo: qwenWorkLogo },
  { id: "codex", label: "Codex", guideTitle: "在 Codex 中添加 ChalkLee", anchor: "mcp-codex", logo: codexLogo, framedLogo: true },
  { id: "antigravity", label: "Antigravity", guideTitle: "在 Antigravity 中添加 ChalkLee", anchor: "mcp-antigravity", logo: antigravityLogo, framedLogo: true, tileLogo: true },
  { id: "json", label: "其他 AI 应用", guideTitle: "在其他 AI 应用中添加 ChalkLee", anchor: "mcp-json" }
];

const USAGE_EXAMPLE = "用 ChalkLee 从题库里挑 5 道题组成一份随堂练习";

function ConnectionMethod({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return <details className="settings-connection-details" name="mcp-other-method">
    <summary>
      <span className="settings-connection-heading"><span>{title}</span><small>{description}</small></span>
      <ChevronDown size={15} aria-hidden="true" />
    </summary>
    <div className="settings-connection-body">{children}</div>
  </details>;
}

function ClientIcon({ logo, framed, tile, size = "row" }: { logo?: string; framed?: boolean; tile?: boolean; size?: "row" | "header" }) {
  const cls = ["settings-client-icon", size === "header" && "header", tile && "tile", framed && "framed"].filter(Boolean).join(" ");
  return logo
    ? <img className={cls} src={logo} alt="" aria-hidden="true" />
    : <span className={`${cls} generic`} aria-hidden="true"><Ellipsis size={size === "header" ? 14 : 16} /></span>;
}

export function McpSettings({ settings, loadError, client, onClient, onSettings, workspaceRoot, requirements, onServices, leaveGuard }: {
  settings: McpSettingsView | null;
  loadError?: string;
  client: McpClientTab | null;
  onClient(client: McpClientTab | null): void;
  onSettings(view: McpSettingsView): void;
  workspaceRoot: string | null;
  requirements?: string;
  onServices(view: AiServicesView): void;
  leaveGuard: MutableRefObject<LeaveGuard | null>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [usageError, setUsageError] = useState("");
  const [copiedExample, copyExample] = useCopy();
  // The OCR models are the ones in ChalkLee AI's list; which one external AI applications may use is chosen here.
  const [ocr, setOcr] = useState<OcrSettingsView | null>(null);
  const [ocrError, setOcrError] = useState("");
  const [fallbackError, setFallbackError] = useState("");
  // This page has no list of services, so the chosen one is changed or deleted from its row.
  const [ocrForm, setOcrForm] = useState<{ provider: OcrProviderId } | { configId: string } | null>(null);
  useEffect(() => {
    if (ocrForm) return;
    let current = true;
    window.chalkLee.getOcrSettings().then(value => { if (current) setOcr(value); }, error => { if (current) setOcrError(settingsErrorMessage(error)); });
    return () => { current = false; };
  }, [ocrForm]);
  if (ocrForm && ocr) {
    const config = "configId" in ocrForm ? ocr.configs.find(item => item.id === ocrForm.configId) : undefined;
    if (config || "provider" in ocrForm) return <OcrForm key={config?.id ?? "new"} view={ocr} config={config} provider={config?.provider ?? (ocrForm as { provider: OcrProviderId }).provider}
      jobs={config ? ocrJobs(ocr, config.id) : []} leaveGuard={leaveGuard} from="外部 AI 连接" external={!config} onBack={() => setOcrForm(null)} />;
  }
  const chooseOcr = (choice: string) => {
    setOcrError("");
    window.chalkLee.chooseExternalOcr(choice).then(setOcr, error => setOcrError(settingsErrorMessage(error)));
  };
  const header = <SettingsPageHeader title="外部 AI 连接" description="让 WorkBuddy、Codex 等外部 AI 应用连接 ChalkLee，它们使用自己的模型。" />;
  if (!settings) return <>{header}{loadError
    ? <p className="settings-load-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{loadError}</p>
    : <p className="settings-loading"><LoaderCircle size={15} className="settings-spin" aria-hidden="true" />正在读取设置…</p>}</>;
  const toggle = (enabled: boolean) => {
    setBusy(true); setError("");
    window.chalkLee.setMcpEnabled(enabled).then(onSettings).catch(cause => setError(settingsErrorMessage(cause))).finally(() => setBusy(false));
  };
  const state = settings.error ? { tone: "error", text: `启动失败：${settings.error}` }
    : !settings.enabled ? { tone: "off", text: "已关闭，外部 AI 应用无法连接" }
    : settings.running ? { tone: "on", text: `运行中，${settings.url}` } : { tone: "off", text: "正在启动…" };
  const active = client ? CLIENTS.find(item => item.id === client) ?? CLIENTS[0] : null;
  if (active) {
    const json = mcpServersJson(settings.launch);
    // ChalkLee normally finds a path without spaces itself; this shows only when Windows offers none.
    const pathNote = settings.platform === "win32" && settings.launchUnsafe ? <p className="settings-connection-note" role="note">
      <AlertTriangle size={15} aria-hidden="true" />ChalkLee 装在带空格或符号的文件夹中，这个应用可能连不上。请重新安装到 D:\ChalkLee 这样的文件夹，再复制下面的值。
    </p> : null;
    const steps = (items: ReactNode[]) => <ol className="settings-steps">{items.map((item, index) => <li key={index}>{item}</li>)}</ol>;
    const launchFields = (commandLabel = "命令") => <dl className="settings-connection-fields">
      <dt>{commandLabel}</dt><dd><SettingsCopyBlock text={settings.launch.command} label={commandLabel} onError={setError} /></dd>
      {settings.launch.args.map((value, index) => <Fragment key={index}>
        <dt>参数 {index + 1}</dt><dd><SettingsCopyBlock text={value} label={`参数 ${index + 1}`} onError={setError} /></dd>
      </Fragment>)}
      {Object.entries(settings.launch.env).map(([key, value]) => <Fragment key={key}>
        <dt>环境变量</dt>
        <dd><div className="settings-connection-env">
          <div className="settings-connection-env-row"><span className="settings-connection-env-label">变量名</span><SettingsCopyBlock text={key} label={`环境变量名 ${key}`} onError={setError} /></div>
          <div className="settings-connection-env-row"><span className="settings-connection-env-label">值</span><SettingsCopyBlock text={value} label={`环境变量 ${key}`} onError={setError} /></div>
        </div></dd>
      </Fragment>)}
    </dl>;
    const content: Record<McpClientTab, ReactNode> = {
      workbuddy: <div className="settings-guide-body">
        {steps([<>打开 WorkBuddy，进入「专家·技能·连接器」→「连接器」→「自定义连接器」→「添加 MCP」。</>,
          <>把下面的配置合并到已有配置中，保留其他服务，然后保存。</>,
          <>信任本机的 chalklee 服务后，在新任务里带上“ChalkLee”直接提问即可。</>])}
        <SettingsCopyBlock text={json} label="WorkBuddy 配置" onError={setError} />
      </div>,
      "doubao-work": <div className="settings-guide-body">
        {steps([<>打开豆包工作，在「插件」页面点击「添加」→「新建自定义连接器」。</>,
          <>「服务器名称」填 <code>chalklee</code>，「传输类型」选 <code>STDIO</code>，「命令」填下方的值。</>,
          <>在「参数」和「环境变量」下分别点击「添加」，参数按顺序逐项填写，环境变量按「变量名称」和「变量值」填写，然后点击「保存」。</>,
          <>点击「新工作任务」，运行位置选「本地电脑」，在「插件」中选择 chalklee，带上“ChalkLee”直接提问即可。</>])}
        {pathNote}
        {launchFields()}
      </div>,
      "qwen-work": <div className="settings-guide-body">
        {steps([<>打开千问办公，进入「扩展」→「连接器」，点击「添加」→「粘贴 JSON 配置」。</>,
          <>在「通过 JSON 导入」窗口粘贴下面的配置，点击「导入」，在「已安装」中确认 chalklee 已启用。</>,
          <>点击「新任务」，运行环境选「此电脑」，带上“ChalkLee”直接提问即可。</>])}
        <SettingsCopyBlock text={json} label="千问办公配置" onError={setError} />
      </div>,
      codex: <div className="settings-guide-body">
        {steps([<>打开 Codex 客户端，进入「设置」→「插件」，点击「添加」→「添加自定义 MCP 服务器」。</>,
          <>「名称」填 <code>chalklee</code>，「类型」选 <code>STDIO</code>，「启动命令」填下方的值。</>,
          <>点击「添加参数」按顺序逐项填写参数，点击「添加环境变量」，「键」填变量名称，「值」填下方的值，然后点击「保存」。</>,
          <>在「MCP」中确认 chalklee 已启用，再新建对话，带上“ChalkLee”直接提问即可。</>])}
        {launchFields("启动命令")}
      </div>,
      antigravity: <div className="settings-guide-body">
        {steps([<>打开 Antigravity，点击左侧「Plugins」→ 右上角「Installed」，在「MCP Servers」右侧点击复制按钮获取配置文件路径。</>,
          settings.platform === "darwin"
            ? <>打开访达，按 <code>⌘⇧G</code> 粘贴路径定位到文件，用文本编辑等编辑器打开，把下面的配置合并进去，保留其他服务并保存。</>
            : settings.platform === "win32"
              ? <>打开记事本，点击「文件」→「打开」，粘贴路径打开文件，把下面的配置合并进去，保留其他服务并保存。</>
              : <>用文本编辑器打开该路径的文件，把下面的配置合并进去，保留其他服务并保存。</>,
          <>回到「MCP Servers」确认 chalklee 已连接，再新建对话，带上“ChalkLee”直接提问即可。</>])}
        <SettingsCopyBlock text={json} label="Antigravity 配置" onError={setError} />
      </div>,
      json: <div className="settings-guide-methods">
        <ConnectionMethod title="支持 JSON 配置 MCP 的应用" description="Claude Code、Cursor、Trae、Cherry Studio 等">
          {steps([<>打开应用的 JSON 配置：Claude Code 在 Claude 客户端的「设置」→「开发者」→「编辑配置」中打开 <code>claude_desktop_config.json</code>；Cursor 可编辑 <code>~/.cursor/mcp.json</code>。</>,
            <>把下面的配置合并到已有 JSON 配置中，保留其他服务并保存。</>,
            <>重新打开应用，确认 chalklee 已启用；Claude Code 在「Code」标签中新建本地会话，带上“ChalkLee”直接提问即可。</>])}
          <SettingsCopyBlock text={json} label="JSON 配置" onError={setError} />
        </ConnectionMethod>
        <ConnectionMethod title="需要手动配置 MCP 的应用" description="分别填写命令、参数和环境变量">
          <p>名称填 <code>chalklee</code>，连接类型选 <code>STDIO</code>，按顺序填写下方各项。</p>
          {pathNote}
          {launchFields()}
        </ConnectionMethod>
        <ConnectionMethod title="支持 HTTP 连接 MCP 的应用" description="使用服务地址和令牌">
          {steps([<>支持 Streamable HTTP 的应用可以直接连接下面的地址，请求头需带 <code>Authorization: Bearer &lt;token&gt;</code>。</>,
            <>token 保存在数据目录的 <code>agent-connection.json</code> 中，ChalkLee 每次启动都会更换，需重新填写。</>])}
          <SettingsCopyBlock text={settings.url || "ChalkLee 本机服务尚未启动"} label="服务地址" onError={setError} />
        </ConnectionMethod>
      </div>
    };
    return <div className="settings-form">
      <SettingsBackLink label="外部 AI 连接" onClick={() => onClient(null)} />
      <SettingsPageHeader title={<span className="settings-client-header">{active.logo ? <ClientIcon logo={active.logo} framed={active.framedLogo} tile={active.tileLogo} size="header" /> : null}<span>{active.guideTitle}</span></span>} />
      {error ? <p className="settings-load-error" role="alert"><AlertCircle size={15} aria-hidden="true" />{error}</p> : null}
      <SettingsGroup id={active.anchor} title={active.id === "json" ? "选择连接方式" : "添加步骤"}
        footnote="配置中的路径指向当前安装的 ChalkLee，移动或重新安装应用后请重新复制。">
        {content[active.id]}
      </SettingsGroup>
      <SettingsGroup id="mcp-usage" title="添加后怎么使用"
        footnote="操作的是当前打开的资料文件夹；转换原稿也可以点原稿顶部的“交给外部 AI 应用”。">
        <div className="settings-usage">
          <p>在新对话里直接说要做的事并带上“ChalkLee”，即可查题库、改题、补答案或组卷。</p>
          <div className="settings-usage-example">
            <span className="settings-usage-prompt"><MessageSquare size={15} aria-hidden="true" /><span>{USAGE_EXAMPLE}</span></span>
            <button type="button" className="settings-usage-copy" aria-label={`复制示例：${USAGE_EXAMPLE}`} title="复制示例"
              onClick={() => { setUsageError(""); copyExample("usage", USAGE_EXAMPLE).catch(cause => setUsageError(settingsErrorMessage(cause))); }}>
              {copiedExample === "usage" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              {copiedExample === "usage" ? "已复制" : "复制"}
            </button>
          </div>
          {usageError ? <p className="settings-usage-error" role="alert">{usageError}</p> : null}
        </div>
      </SettingsGroup>
    </div>;
  }
  return <>
    {header}
    <SettingsGroup>
      <SettingsRow id="mcp-enabled" label="允许外部 AI 应用连接" error={error || undefined}>
        <SettingsSwitch checked={settings.enabled} disabled={busy} label="允许外部 AI 应用连接" onChange={toggle} />
      </SettingsRow>
      {settings.enabled && settings.activeAgentConversions ? <div className="settings-row-note" role="note">
        <AlertTriangle size={14} aria-hidden="true" />有 {settings.activeAgentConversions} 个外部 AI 应用的转换正在进行，关闭后这些转换会中断。
      </div> : null}
      {settings.remoteTarget ? <SettingsRow label="外部 AI 正在使用的工作区" description={settings.remoteTarget}>
        <button type="button" className="settings-secondary" disabled={busy} onClick={() => {
          setBusy(true);
          window.chalkLee.useLocalWorkspaceForMcp!().then(onSettings).catch(cause => setError(settingsErrorMessage(cause))).finally(() => setBusy(false));
        }}>切回本地</button>
      </SettingsRow> : null}
      <SettingsRow id="mcp-status" label="状态">
        <span className={`settings-state ${state.tone}`}><span aria-hidden="true" />{state.text}</span>
      </SettingsRow>
    </SettingsGroup>
    <SettingsGroup id="mcp-clients" title="添加到外部 AI 应用"
      footnote="添加后，在外部 AI 的新对话里带上“ChalkLee”直接提问即可；转换原稿也可点原稿顶部的“交给外部 AI 应用”。">
      <div className="settings-client-grid">
        {CLIENTS.map(item => <button key={item.id} type="button" className="settings-service-row settings-client-row"
          data-setting-id={item.anchor} onClick={() => { setError(""); onClient(item.id); }}>
          <ClientIcon logo={item.logo} framed={item.framedLogo} tile={item.tileLogo} />
          <span className="settings-service-text">
            <span className="settings-service-title"><strong>{item.label}</strong></span>
          </span>
          <ChevronRight size={15} className="settings-row-chevron" aria-hidden="true" />
        </button>)}
      </div>
    </SettingsGroup>
    <SettingsGroup id="mcp-conversion" title="外部 AI 转换">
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
        saved={requirements} onServices={onServices} />
    </SettingsGroup>
  </>;
}
