# ChalkLee 桌面应用

基于 Electron、React 和 Tiptap 的桌面应用，包含资料目录、PDF、Word 与 EE 预览、ChalkLee 文档和 Markdown 编辑、题库与选题篮、版本记录、ChalkLee AI、插件中心以及外部 AI 应用连接。

## 开发

以下命令在仓库根目录执行，常用命令也可以在本目录执行：

```bash
npm ci
npm run dev            # 启动开发版
npm run test:desktop   # 桌面应用测试
npm run build          # 类型检查与构建
npm start              # 预览已构建的应用
```

测试原稿转换效果时，可以让每次新转换（含“重新转换”）都重新识别，不复用以前转换同一原稿留下的结果：

```bash
CHALKLEE_CONVERSION_CACHE=fresh npm run dev
```

继续转换、自动继续和校对仍沿用这次转换的进度。转换缓存保存在应用数据目录的 `conversion-cache/import-cache/` 中，30 天未使用后自动清理。

## 代码结构

```text
src/main/          主进程：窗口、本地文件与后台服务
  agent/           ChalkLee AI、外部 AI 应用连接（MCP）和两者共用的工具
  conversion/      原稿转换流程与转换任务
  plugins/         插件包、沙箱服务、插件数据与内置插件
  questionBank/    题库索引与后台线程
  workspace/       工作区文件、版本和内部存储
  settings/        模型、文字识别、联网搜索与应用设置
  dev/             开发时使用的界面自动化，打包后不启用
src/preload/       渲染进程可用的桌面接口
src/renderer/src/  界面：app、editor、markdown、viewers、workspace、conversion、
                   assistant、questionBank、plugins、inspector、outline、settings、
                   ui、theme、styles
src/shared/        两个进程共用的类型与纯逻辑，按同样的功能划分
src/test-fixtures/ 编辑器测试使用的合成文档
scripts/           MCP 配置、插件检查与打包、标签预设、第三方许可证汇总
resources/         应用图标、文档图标和安装界面背景
```

主进程、共用代码和界面中的同名目录对应同一功能。界面通用控件放在 `ui/`，颜色映射位于 `theme/`，全局样式位于 `styles/`。

ChalkLee AI 和外部 AI 应用使用的工具在 `src/main/agent/tools/` 中只定义一次，用 `surfaces` 标明提供给哪一方，两边共用的工具不要各写一份。

AI 会话和模型传输库在第一次打开对话或执行模型任务时才加载，MCP SDK 在收到第一个外部请求时加载，题库线程在第一次使用时创建。新增功能时保留这些延迟加载的入口，不要在主进程启动时提前导入。

## 原稿预览、LaTeX 与 Markdown

DOC 和 DOCX 使用 ChalkWord 只读预览，不修改原稿。转换复用同一套解析器，提取正文、编号、表格、图片及受支持的可编辑公式，再由 ChalkLee AI 按原稿引用整理成题目。支持范围见 [Word 模块说明](../../packages/word/README.md)。

EE（`.wsd`）原稿用 ChalkWord 分页预览。点“转换为 ChalkLee”即可在本机按规则整理，保留原稿，在同目录另存可编辑文档。支持范围见 [Word 模块说明](../../packages/word/README.md)。

LaTeX（`.tex`）也是原稿，只转换，不编辑、不编译，打开时显示只读源码。转换前主进程读取它用 `\input`、`\include`、`\subfile` 引用的子文件和 `\includegraphics` 的图片（只读工作区内的普通文件），连同原稿交给转换窗口；`src/shared/latex/` 依次解码（UTF-8、GB18030、UTF-16）、去注释、展开文件中的自定义命令，再把正文解析成与 Word 相同的只读模型，交给同一套原稿引用流程。exam-zh 和 exam 文档类的题目、选项、`\paren`／`\fillin` 中的答案和解析按编译后的样子写出题号和【答案】【解析】。PDF 格式的插图在转换窗口按约 300 DPI 渲染；TikZ 等代码绘图不编译，保留待补图标记和原代码。被另一份 `.tex` 引用的子文件不在目录中单独显示。

Markdown（`.md`、`.markdown`，UTF-8，最大 10 MB）不算原稿，用 CodeMirror 直接编辑原文件，边写边显示排版效果。支持标题、强调、列表、待办、引用、表格、代码、链接以及 `$…$`、`$$…$$`、`\(…\)`、`\[…\]` 公式；原始 HTML 作为文字显示，图片只显示说明和地址。

保存时保留原文件的 BOM、换行符和行尾空格，写入前先把原文存为版本；文件在外部被修改过时拒绝覆盖。“转换为 ChalkLee”把保存后的文件另存为一份独立的 ChalkLee 文档，之后修改 Markdown 不会同步过去。Markdown 不参加文件夹的批量转换。

## 打包与发布

在仓库根目录运行 `npm run package:mac` 生成 macOS DMG，在 Windows 上运行 `npm run package:win` 生成 x64 NSIS 安装包，运行 `npm run package:linux` 生成供[无界面服务端](../../docs/server.md)使用的 x64 和 arm64 `tar.gz`，产物位于 `dist/`。`npm run package:dir` 生成当前平台的应用目录，供本地验证。这些命令都会先检查类型并构建，默认不发布。正式分发时按目标系统配置代码签名，macOS 还需要公证。

前端库和编译时使用的工作区包放在 `devDependencies`，由 Vite 编译进产物。`dependencies` 只保留主进程运行时仍需从 `node_modules` 加载的库。MathLive 的服务端公式处理也编译进主进程，并保留界面所需的字体和资源。Electron 语言资源只保留英文、简体中文和繁体中文。

`electron-builder.yml` 排除源码映射、类型声明、部分依赖的源码、Pi 独立命令行包和 PDF 库的浏览器构建。升级相关依赖时，核对运行时入口、工作线程和嵌套许可证是否仍在包内。部分许可证随源码分发，需按文件类型筛选。

应用内更新下载完整安装包。Windows 的 NSIS 安装包使用 7z 固实压缩，关闭差分打包。macOS 在 `scripts/pack-mac.cjs` 中为 DMG 设置 ULMO（LZMA）压缩，镜像生成后再计算更新清单所需的大小和摘要。

构建时把编译进主进程和界面的第三方包许可证及随应用分发的素材声明汇总为 `out/THIRD_PARTY_LICENSES.txt`，打包时与仓库的 `LICENSE`、`NOTICE` 一起放进应用资源目录。

从 Release 标签指向的提交构建安装包，并在同一 Release 中提供该提交的对应源码下载。
GitHub 的 `Source code` 下载项取自这个标签。若安装包另有下载页面，也在那里给出对应源码入口。

### 应用内更新

未配置更新源时，应用保留原有的版本检查和浏览器下载。启用签名更新时，在构建、打包和生成清单的进程中，将环境变量 `CHALKLEE_UPDATE_CONFIG` 指向同一个 JSON 文件的绝对路径。配置会编译进主进程，只能包含公开信息。

```json
{
  "publicKey": "<Ed25519 SPKI DER 的 Base64>",
  "feeds": ["https://updates.example.org/latest.json", "https://backup.example.org/latest.json"],
  "mirrors": ["https://downloads.example.org/releases/"],
  "macRestart": false,
  "windowsRestart": false
}
```

- `feeds` 按顺序尝试。清单的 `payload` 是 UTF-8 JSON 字符串，`signature` 是对字符串原始字节所作的 Ed25519 签名，以 Base64 表示。所有源都不可用或验签失败时停止检查。
- 首选更新源为 `https://chalklee.com/updates/latest.json` 时，安装包新下载并通过校验后，应用会向 `https://chalklee.com/api/downloads` 发送一次汇总计数请求。请求体仅包含目标版本、安装包平台和来源 `update`。不携带设备标识或文档信息。检查更新、复用缓存、安装时不计数。请求失败不重试，不影响安装。
- `mirrors` 填以斜线结尾的 HTTPS 目录，按顺序拼接 `v<版本>/<安装包文件名>`，最后尝试项目的 GitHub Releases。支持字节范围请求时可以断点续传。跨域重定向限于已允许的附件域名。
- 两个重启选项默认关闭。启用前需要用相邻版本验证安装、重启、保存失败和更新失败。Windows 静默安装仅用于已登记的当前用户单一安装。Mac 需要在可写的应用程序目录中以当前用户身份运行，打包机需要 Xcode 命令行工具。启用后打包步骤会编译含两种架构的更新程序。清单验签独立于操作系统对应用签名和公证的检查。
- Windows 使用系统自带的 Windows PowerShell 读取 64 位注册表。无法确认安装位置时只提供“打开安装包”。应用内重启时，安装器再次核对原安装目录。若旧版未改动或已完整恢复，重新打开旧版，在“关于”中提供重试和手动安装。启动安装向导失败后可在文件夹中定位安装包。两项操作均由主进程重新校验缓存文件后执行。恢复不完整时保留备份并显示位置。普通静默安装失败时不启动应用。

发布方持有 Ed25519 私钥（PKCS#8 PEM），保存在仓库和分发目录以外并妥善备份。可用 Node.js 的 `crypto.createPublicKey` 从私钥导出公钥并以 `{type: "spki", format: "der"}` 编码。客户端内置的公钥必须能验证下一版清单。切换密钥前要给已安装的客户端安排升级路径。

将正式版文件放在同一发布目录，名称为 `ChalkLee-<版本>-win-x64.exe`、`ChalkLee-<版本>-mac-arm64.dmg`、`ChalkLee-<版本>-mac-x64.dmg` 和 `release-notes-v<版本>.md`。在仓库根目录运行以下命令。版本取自桌面应用的 package.json。

```sh
npm run updates:sign -w @chalklee/desktop -- /absolute/release-directory /absolute/private-key.pem
```

命令会检查密钥是否匹配，计算文件大小和 SHA-256，签名后逐个平台验证，最后新建 `latest.json`。已有同名文件时会停止。先分发安装包和对应源码，确认各下载地址可以匿名访问，再发布同一份 `latest.json`。清单应使用短缓存，已发布的版本目录内不要替换文件。

## 文件关联与图标

macOS 应用包声明 `com.chalklee.document` 文件类型，Windows 安装程序注册 `.chalklee`。安装后可以在系统的“打开方式”中选择 ChalkLee，默认应用沿用系统和用户的选择。

双击文件、拖到 macOS 的 Dock 图标以及 Windows 的启动参数都走同一个打开流程，应用已运行时复用现有窗口。当前工作区内的文件已打开时切换到对应标签；其他位置的文件先保存当前工作区的编辑，再以文件所在文件夹为工作区打开，保存失败时留在原工作区，编辑内容不丢失。不存在的文件和 `.chalklee/` 内部文件拒绝打开。

开发模式不注册文件关联，构建后可以运行 `npx electron apps/desktop /absolute/path/to/document.chalklee` 检查打开入口。

应用图标与界面中的 `src/renderer/src/assets/logo.svg` 图形相同：macOS 使用 `resources/icon.*`，按系统图标网格在 1024 画布中放 824 的底板并带投影；Windows 使用铺满画布的 `resources/icon-windows.*`。文档图标 `resources/chalklee-document.*` 与目录树中的 `DocumentFileIcon` 一致。修改时同步更新这些 SVG，并重新导出 PNG 等位图。

## 外部 AI 应用连接

在设置的“外部 AI 连接”中开启后，按应用复制配置即可连接。开发时可以运行 `npm run mcp:config`，生成指向当前仓库的配置。接口说明见 [外部 AI 应用连接](../../docs/external-agent-mcp.md)。
