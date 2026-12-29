import { AI_CLI_DEFAULT_MODEL, AI_PROVIDER_PRESETS, aiModelLabel, aiProviderPreset, isAiCliProvider, type AiProviderId, type AiServiceView } from "../../../shared/settings/aiProviders";
import { THEME_COLOR_OPTIONS } from "../theme/palette";

export type SettingsPage = "general" | "ai" | "mcp" | "remote" | "about";
export type McpClientTab = "workbuddy" | "doubao-work" | "qwen-work" | "codex" | "antigravity" | "json";

export const SETTINGS_PAGES: readonly { id: SettingsPage; label: string }[] = [
  { id: "general", label: "通用" },
  { id: "ai", label: "ChalkLee AI" },
  { id: "mcp", label: "外部 AI 连接" },
  { id: "remote", label: "远程访问" },
  { id: "about", label: "关于" }
];

/** Where a search result leads: a page, optionally a view inside it, and the row to highlight. */
export interface SettingsTarget {
  page: SettingsPage;
  aiSection?: "search" | "ocr";
  /** data-setting-id of the row to scroll to. */
  anchor: string;
  /** AI rows that live on a configuration's form open the current (or given) one; "new" opens an empty form. */
  service?: "current" | "new" | string;
  /** A provider-specific setting opens its configuration, or a new form for that provider. */
  provider?: AiProviderId;
  mcpTab?: McpClientTab;
}

export interface SettingsSearchItem {
  id: string;
  title: string;
  description: string;
  keywords: readonly string[];
  target: SettingsTarget;
}

const ai = (anchor: string, title: string, description: string, keywords: string[], service?: "current" | "new"): SettingsSearchItem =>
  ({ id: anchor, title, description, keywords, target: { page: "ai", anchor, ...(service ? { service } : {}) } });
const mcp = (anchor: string, title: string, description: string, keywords: string[], mcpTab?: McpClientTab): SettingsSearchItem =>
  ({ id: anchor, title, description, keywords, target: { page: "mcp", anchor, ...(mcpTab ? { mcpTab } : {}) } });
const general = (anchor: string, title: string, description: string, keywords: string[]): SettingsSearchItem =>
  ({ id: anchor, title, description, keywords, target: { page: "general", anchor } });
const remote = (anchor: string, title: string, description: string, keywords: string[]): SettingsSearchItem =>
  ({ id: anchor, title, description, keywords, target: { page: "remote", anchor } });
const about = (anchor: string, title: string, description: string, keywords: string[]): SettingsSearchItem =>
  ({ id: anchor, title, description, keywords, target: { page: "about", anchor } });

export const SETTINGS_SEARCH_ITEMS: readonly SettingsSearchItem[] = [
  { id: "search-key", title: "添加或修改联网搜索配置", description: "填写联网搜索的 API Key", keywords: ["联网", "搜索", "search", "fetch", "API Key", "密钥", "添加", "修改", "元宝", "腾讯", "wsa", "豆包搜索", "智谱联网搜索", "博查"], target: { page: "ai", aiSection: "search", anchor: "search-key" } },
  { id: "search-base-urls", title: "搜索和网页读取地址", description: "分别配置联网搜索和网页读取的 Base URL", keywords: ["Base URL", "Search", "Fetch", "endpoint", "接口地址", "搜索地址", "网页读取"], target: { page: "ai", aiSection: "search", anchor: "search-base-urls" } },
  { id: "ocr-keys", title: "添加或修改文字识别配置", description: "填写文字识别服务的 Key", keywords: ["ocr", "文字识别", "deepseek", "百度", "paddleocr", "pp-structure", "pp-ocr", "飞桨", "星河社区", "aistudio", "ai studio", "access token", "glm-ocr", "qwen-ocr", "qwen3.5-ocr", "qwen-vl-ocr", "mineru", "vlm", "pipeline", "somark", "doc2x", "本地部署", "服务地址", "业务空间", "api token", "api key", "secret key", "密钥", "添加", "修改"], target: { page: "ai", aiSection: "ocr", anchor: "ocr-keys" } },
  general("general-language", "语言", "界面显示的语言", ["language", "中文", "english", "英文", "简体"]),
  general("general-appearance", "外观模式", "浅色、深色或跟随系统", ["外观", "浅色", "深色", "暗色", "夜间", "跟随系统", "dark", "light", "mode"]),
  general("general-theme-color", "主题色", "界面的强调色", ["颜色", "主题", "配色", "color", "theme", ...THEME_COLOR_OPTIONS.flatMap(theme => [theme.light.name, theme.dark.name])]),
  general("general-close-to-tray", "关闭窗口时收进托盘", "关闭窗口后在后台继续运行", ["关闭", "关闭窗口", "退出", "托盘", "任务栏", "通知区域", "后台", "后台运行", "最小化", "close", "tray", "quit", "exit"]),
  general("general-chinese-font", "中文字体", "未单独设字体的文档默认使用的中文字体", ["字体", "中文", "正文", "宋体", "楷体", "仿宋", "黑体", "微软雅黑", "文档"]),
  general("general-latin-font", "英文字体", "文档里字母、数字与题号的字体", ["字体", "英文", "西文", "字母", "数字", "题号", "自动", "Times New Roman", "Computer Modern", "cmr", "LaTeX", "公式", "数学", "文档"]),
  ai("ai-services", "模型和服务", "已添加的 AI 大模型、文字识别和联网搜索，以及它们的 API Key", ["配置", "服务", "列表", "删除", "模型配置"]),
  ai("ai-chat-model", "对话模型", "ChalkLee AI 对话使用的模型，也可在输入框左下角切换", ["对话", "聊天", "模型", "对话模型", "大模型", "助手"]),
  ai("ai-conversion-model", "转换模型", "转换 PDF、Word、LaTeX 原稿和 Markdown 使用的模型，需支持图片输入", ["转换", "原稿", "模型", "转换模型", "大模型", "转换原稿", "pdf", "word", "docx", "latex", "tex", "markdown", "md", "识图", "图像", "视觉", "内置"]),
  ai("ai-conversion-ocr", "文字识别（OCR）", "转换扫描件、图片版 PDF 时，由 AI 大模型或添加的 OCR 模型识别", ["ocr", "文字识别", "图片识别", "扫描", "扫描件", "图片版", "识别", "deepseek", "自定义", "百度", "paddleocr", "pp-structure", "pp-ocr", "飞桨", "星河社区", "aistudio", "ai studio", "mineru", "somark", "doc2x", "本地部署", "转换"]),
  ai("ai-search", "联网搜索", "让 ChalkLee AI 上网找原题、找资料和阅读网页", ["联网", "搜题", "试卷", "资料", "搜索", "网页", "DeepSeek", "OpenAI", "自带", "search", "开关", "开启", "关闭", "停用"]),
  ai("ai-usage-limit", "自动限制 AI 用量", "对话中单次请求达到时间、调用次数或用量上限时自动停止", ["30分钟", "30 分钟", "50次", "50 次", "300万", "300 万", "tokens", "超时", "不限时", "自动停止", "额度"]),
  ai("ai-conversion-knowledge", "自动补充内置知识点标签", "关闭后，只使用当前工作区已有的标签", ["自动打标签", "知识点", "只用已有标签", "标签", "分类", "教材", "转换", "tag"]),
  ai("ai-conversion-fallback", "余额不足时自动切换", "转换模型或文字识别余额用完时，改用已添加的其他配置继续转换", ["余额", "额度", "充值", "欠费", "切换", "备用", "自动", "改用", "换模型", "转换", "文字识别", "ocr"]),
  ai("ai-conversion-requirements", "转换要求", "选填，用自然语言写下额外要求，每次转换后自动按此整理", ["要求", "提示词", "自然语言", "指令", "额外", "标点", "全角", "格式", "版式", "补答案", "转换", "prompt"]),
  ai("ai-redraw-model", "重画模型", "重画题图使用的模型，需支持图片输入，默认与转换模型相同", ["重画", "重绘", "题图", "图片", "模型", "重画模型", "大模型", "AI 重画", "识图", "图像", "视觉", "tikz"]),
  ai("ai-redraw-requirements", "重画要求", "选填，用自然语言写下额外要求，每次重画题图都照做", ["重画", "重绘", "题图", "图片", "要求", "提示词", "自然语言", "指令", "额外", "颜色", "黑白", "线条", "粗细", "字体", "斜体", "prompt"]),
  // Opens an empty AI model configuration at its provider dropdown.
  { ...ai("ai-provider", "添加 AI 大模型配置", "DeepSeek、Kimi、智谱、MiniMax、OpenAI 等 AI 大模型", ["添加配置", "新增", "新建", "类型", "AI 大模型", "AI 模型", "大模型", "服务商", "provider", "OCR", "百度", "Claude", "GLM", "百灵", "Ling", "AntDigital", "兼容服务", "命令行", "cli", "doubao", "agy", ...AI_PROVIDER_PRESETS.map(preset => preset.label)], "new"), id: "ai-add" },
  ai("ai-name", "配置名称", "选择模型时显示，默认使用提供商名称，手动输入后保持不变", ["名称", "重名", "改名"], "current"),
  ai("ai-provider", "提供商", "配置使用的服务商", ["服务商", "提供商", "provider", "切换"], "current"),
  { ...ai("ai-moonshot-plan", "服务方案", "Kimi Code 订阅或开放平台按量付费", ["Kimi订阅", "Kimi 会员", "月之暗面", "moonshot", "套餐", "计费"], "current"),
    target: { page: "ai", anchor: "ai-moonshot-plan", service: "current", provider: "moonshot" } },
  { ...ai("ai-bailian-plan", "服务方案", "阿里云百炼按量付费或 Token Plan", ["百炼", "token plan", "套餐", "方案", "计费"], "current"),
    target: { page: "ai", anchor: "ai-bailian-plan", service: "current", provider: "bailian" } },
  { ...ai("ai-qianwen-plan", "服务方案", "千问AI平台按量付费或 Token Plan", ["千问", "qianwen", "token plan", "套餐", "方案", "计费"], "current"),
    target: { page: "ai", anchor: "ai-qianwen-plan", service: "current", provider: "qianwen" } },
  ai("ai-region", "服务区域", "Kimi、智谱、MiniMax、百炼等的中国大陆站或国际站", ["区域", "地区", "国际", "中国", "大陆", "新加坡", "region", "z.ai", "byteplus"], "current"),
  ai("ai-key", "API Key", "在服务商控制台创建，加密保存在本机", ["密钥", "key", "token", "凭据", "秘钥"], "current"),
  ai("ai-base-url", "接口地址", "Base URL，选择提供商后自动填好", ["endpoint", "base url", "url", "地址", "服务地址", "接口"], "current"),
  ai("ai-model", "模型", "配置使用的模型，需支持图片输入，可选择或直接填写模型 ID", ["model", "模型 ID", "模型id", "模型名称", "模型列表", "切换", "图像", "视觉", "识图", "截图", "图片"], "current"),
  ai("ai-api", "接口格式", "按服务商支持的格式选择 Chat Completions 或 Responses，自定义服务也可选 Anthropic Messages", ["api", "协议", "兼容", "格式", "completions", "responses", "OpenAI"], "current"),
  ai("ai-command", "程序位置", "Claude Code、Codex 等命令行工具的安装位置，留空时自动查找", ["cli", "命令行", "路径", "安装位置", "可执行文件", "claude", "codex", "豆包 CLI", "doubao", "antigravity", "agy"], "current"),
  ai("ai-proxy", "网络代理", "不使用代理、跟随系统代理或自定义代理", ["proxy", "代理", "socks", "http", "vpn", "网络"], "current"),
  ai("ai-test", "测试连接", "向所选模型发送一条简短消息，检查 Key、地址和模型是否可用", ["测试", "连接", "检查", "test"], "current"),
  remote("remote-enabled", "允许其他设备访问", "同一局域网或 Tailscale 网络中的设备用浏览器打开这台电脑的工作区", ["远程", "远程访问", "局域网", "tailscale", "浏览器", "网页", "手机", "平板", "ipad", "其他设备", "另一台电脑", "开关"]),
  remote("remote-pairing", "添加设备", "地址、二维码和配对码", ["配对", "配对码", "二维码", "扫码", "地址", "端口", "5275", "添加设备", "连接"]),
  remote("remote-workspaces", "始终允许访问的工作区", "选择已配对设备可以切换到的工作区", ["共享", "授权", "远程工作区", "切换工作区", "文件夹"]),
  remote("remote-devices", "已配对的设备", "查看或移除可以访问的设备", ["设备", "已配对", "移除", "删除", "撤销", "访问记录"]),
  mcp("mcp-enabled", "允许外部 AI 应用连接", "WorkBuddy、豆包工作、千问办公、Codex、Antigravity 等连接并使用 ChalkLee", ["mcp", "开关", "开启", "关闭", "打开", "agent", "外部", "连接"]),
  mcp("mcp-status", "连接状态", "本机连接服务的地址和运行状态", ["状态", "端口", "地址", "127.0.0.1", "status", "port"]),
  mcp("mcp-ocr", "外部 AI 的文字识别（OCR）", "外部 AI 转换扫描件和图片页时识别更快、裁图更准", ["ocr", "文字识别", "扫描", "扫描件", "图片版", "识别", "调用", "外部", "workbuddy", "codex", "antigravity", "转换"]),
  mcp("mcp-ocr-fallback", "外部 AI 文字识别余额不足时自动切换", "所选文字识别余额用完时，改用已添加的其他配置继续识别", ["余额", "额度", "充值", "欠费", "切换", "备用", "自动", "改用", "ocr", "文字识别", "识别", "外部", "转换"]),
  mcp("mcp-conversion-knowledge", "外部 AI 自动补充内置知识点标签", "关闭后，只使用当前工作区已有的标签，与 ChalkLee AI 共用", ["外部", "自动打标签", "知识点", "只用已有标签", "标签", "分类", "教材", "转换", "tag"]),
  mcp("mcp-conversion-requirements", "外部 AI 的转换要求", "选填，用自然语言写下额外要求，与 ChalkLee AI 共用", ["要求", "提示词", "自然语言", "指令", "额外", "标点", "全角", "格式", "版式", "补答案", "转换", "外部", "prompt"]),
  mcp("mcp-redraw-requirements", "外部 AI 的重画要求", "选填，用自然语言写下额外要求，与 ChalkLee AI 共用", ["重画", "重绘", "题图", "图片", "要求", "提示词", "自然语言", "指令", "额外", "颜色", "黑白", "线条", "粗细", "字体", "斜体", "外部", "prompt"]),
  mcp("mcp-workbuddy", "在 WorkBuddy 中添加", "连接器 → 自定义连接器 → 添加 MCP", ["workbuddy", "codebuddy", "腾讯", "连接器"], "workbuddy"),
  mcp("mcp-doubao-work", "在豆包工作中添加", "插件 → 添加 → 新建自定义连接器，选择 STDIO", ["doubao", "豆包", "字节", "插件", "连接器", "stdio"], "doubao-work"),
  mcp("mcp-qwen-work", "在千问办公中添加", "扩展 → 连接器 → 添加 → 粘贴 JSON 配置", ["qwenwork", "qwen", "千问", "阿里", "连接器"], "qwen-work"),
  mcp("mcp-codex", "在 Codex 中添加", "设置 → 插件 → 添加 → 添加自定义 MCP 服务器，选择 STDIO", ["codex", "openai", "客户端", "插件", "stdio"], "codex"),
  mcp("mcp-antigravity", "在 Antigravity 中添加", "Plugins → Installed → MCP Servers，合并 JSON 配置", ["antigravity", "agy", "google", "gemini", "plugins", "mcp_config", "json"], "antigravity"),
  mcp("mcp-json", "在其他 AI 应用中添加", "通用 JSON 配置、命令与参数，以及 Claude Code 和 HTTP 的接入说明", ["json", "mcpservers", "通用", "cherry", "trae", "配置", "stdio", "claude", "claude code", "anthropic", "cursor", "mcp.json", "http", "streamable", "url", "token", "凭据"], "json"),
  mcp("mcp-usage", "添加后怎么使用", "在外部 AI 应用里直接说要做的事并带上“ChalkLee”，如查题库、补答案或组卷", ["怎么用", "怎么调用", "调用", "使用", "示例", "命令", "对话", "题库", "查题库", "改题", "组卷", "外部", "mcp"]),
  about("about-version", "版本", "ChalkLee 当前版本、检查更新与项目地址", ["version", "版本号", "更新", "检查更新", "新版本", "升级", "update", "release", "项目地址", "项目", "开源", "源码", "仓库", "github", "repository", "官网"]),
  about("about-runtime", "运行环境", "Electron、Chromium、Node.js 与系统版本", ["electron", "chromium", "chrome", "node", "系统", "macos", "windows"]),
  about("about-data", "数据目录", "ChalkLee AI 设置、外部 AI 应用的连接信息和转换任务的存放位置", ["数据", "目录", "文件夹", "位置", "userdata", "访达", "finder"]),
  about("about-backup", "备份与恢复", "把模板、我的样式、常用搜索、远程访问设备、AI 与文字识别设置导出成一个文件，导入后自动重启生效", ["备份", "导出", "导入", "恢复", "迁移", "换电脑", "重装", "还原", "backup", "export", "import", "restore"]),
  about("about-tips", "新手引导", "跟着提示走一遍打开文件夹、转换原稿、改题、导出和选题，跳过后可以接着走", ["引导", "教程", "提示", "入门", "上手", "帮助", "新手", "help"]),
  about("about-copy", "复制版本信息", "反馈问题时附上版本和运行环境", ["复制", "反馈", "bug", "问题"]),
  about("about-logs", "问题记录", "反馈问题时一起发送的运行日志", ["日志", "log", "logs", "反馈", "bug", "问题", "崩溃", "排查", "诊断"]),
  about("about-license", "许可证", "开源许可证与版权信息", ["许可", "license", "agpl", "开源", "版权", "第三方"])
];

export function settingsPageLabel(page: SettingsPage): string {
  return SETTINGS_PAGES.find(item => item.id === page)?.label ?? page;
}

/** Configured services are searchable by their own names and models. */
export function serviceSearchItems(services: readonly AiServiceView[]): SettingsSearchItem[] {
  return services.map(service => ({
    id: `service:${service.id}`, title: service.name,
    description: service.models.length ? service.models.map(model => model === AI_CLI_DEFAULT_MODEL && isAiCliProvider(service.provider) ? "默认模型" : aiModelLabel(service.provider, model)).join("、") : "未添加模型",
    // A command-line tool has no key; its form opens at the model.
    keywords: [service.baseUrl, aiProviderPreset(service.provider).label, "模型配置"], target: { page: "ai", anchor: isAiCliProvider(service.provider) ? "ai-model" : "ai-key", service: service.id }
  }));
}

const fold = (value: string) => value.toLocaleLowerCase().replace(/\s+/g, " ").trim();

/** Every word of the query must appear somewhere; title hits rank first. */
export function searchSettings(query: string, items: readonly SettingsSearchItem[]): SettingsSearchItem[] {
  const words = fold(query).split(" ").filter(Boolean);
  if (!words.length) return [];
  const scored = items.flatMap((item, index) => {
    const title = fold(item.title);
    const haystack = [title, fold(item.description), fold(settingsPageLabel(item.target.page)), ...item.keywords.map(fold)].join("\n");
    if (!words.every(word => haystack.includes(word))) return [];
    const phrase = words.join(" ");
    const score = title === phrase ? 0 : title.startsWith(phrase) ? 1 : title.includes(phrase) ? 2 : words.every(word => title.includes(word)) ? 3 : 4;
    return [{ item, score, index }];
  });
  return scored.sort((left, right) => left.score - right.score || left.index - right.index).map(entry => entry.item);
}
