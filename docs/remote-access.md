# 远程访问

在同一局域网或同一 Tailscale 网络中的其他电脑、平板或手机上，用浏览器打开这台电脑的 ChalkLee 工作区，查看和编辑文档。

## 开启和添加设备

1. 在这台电脑的 ChalkLee 中打开「设置」→「远程访问」，打开「允许其他设备访问」。
2. 如果系统询问是否允许 ChalkLee 接受传入的网络连接，选择「允许」。
3. 在另一台设备的浏览器中打开「添加设备」显示的地址，输入配对码。手机和平板也可以用相机扫描二维码，打开后自动连接。

每台设备只需配对一次。配对码 10 分钟内有效，用过一次或连续输错 5 次后自动更换。

## 在外面访问：Tailscale

没有公网 IP 也能在家和学校之间访问：在这台电脑和另一台设备上都安装 Tailscale 并登录同一个账号，「添加设备」中会多出一个 Tailscale 地址（`100.x.x.x`），用它配对即可，传输由 Tailscale 加密。

已用 `tailscale serve` 把 5275 端口发布为 `https://<设备名>.<tailnet>.ts.net` 的，也可以用这个 HTTPS 地址打开。远程访问不接受 Tailscale Funnel 转来的公网请求。

## 管理设备

「已配对的设备」列出每台设备和上次访问的时间。点「移除」后这台设备立即无法访问，页面回到配对界面，再次使用需要重新配对。关闭「允许其他设备访问」后所有设备都无法访问；已配对的设备会保留，重新开启后可以继续使用。

## 在浏览器中能做什么

可以浏览工作区、打开原稿、编辑 ChalkLee 和 Markdown、使用题库和选题篮。插入图片时从正在使用的设备上选择；导出的 PDF、Word 和 Markdown 下载到正在使用的设备，带图片的 Markdown 打包成一个 zip 文件。

切换工作区、设置、ChalkLee AI 对话、导入、合并和拆分文件、版本历史、讲解白板，以及在访达或资源管理器中显示文件，仍需在这台电脑上操作。Markdown 要导出 PDF，可以用浏览器的打印功能存储为 PDF。

这台电脑上的 ChalkLee 需要保持打开，电脑休眠后无法访问。不要在两台设备上同时修改同一份文档：保存时会检查版本，后保存的一方会提示冲突。

## 安全

- 远程访问默认关闭。开启后只接受本机、局域网（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`fc00::/7`、`fe80::/10`）和 Tailscale（`100.64.0.0/10`）地址的连接，并且只响应以 IP 地址、`localhost` 或 `*.ts.net` 名称打开的页面，其他网站无法借自己的域名访问。
- 每台设备持有自己的 256 位凭据，保存在它的浏览器中；ChalkLee 只在数据目录的 `remote-access.json` 中保存凭据的 SHA-256 摘要。
- 同一地址连续 10 次配对码或凭据错误后，10 分钟内拒绝它的请求。
- 外部 AI 连接（MCP）只在本机地址上提供，远程访问的端口不提供。
- 局域网地址使用 HTTP，同一网络中的其他人有可能截获传输内容。在公共 Wi-Fi 等不信任的网络中，请改用 Tailscale 地址。

## 开发说明

- 远程访问监听所有网络接口的 5275 端口，开发版可用环境变量 `CHALKLEE_REMOTE_PORT` 改用其他端口。
- 页面与本机的浏览器编辑器相同，远程访问提供的页面带有 `<meta name="chalklee-access" content="remote">`。浏览器在非 HTTPS 的局域网地址下不提供 `crypto.randomUUID` 和 `crypto.subtle`，页面改用自带的实现，SHA-256 结果与浏览器原生实现一致。
- 接口：`POST /api/pair`（请求 `{ code, name }`，返回 `{ token, name }`）；`POST /api/invoke`、`GET /api/events` 和 `GET /api/device` 需带 `Authorization: Bearer <token>`，凭据无效时返回 401 和 `unpaired: true`。远程设备不能调用作用于这台电脑屏幕、对话框或剪贴板的操作，导出通过 `chalklee:download` 返回文件内容。
- 开发版没有打包好的页面，本机服务和远程访问都从渲染进程的开发服务器读取页面。

实现见 [`remoteAccess.ts`](../apps/desktop/src/main/agent/remoteAccess.ts) 和 [`localServer.ts`](../apps/desktop/src/main/agent/localServer.ts)。
