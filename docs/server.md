# 无界面服务端

在一台没人操作的电脑上（例如学校机房的 Linux 服务器）不开窗口运行 ChalkLee，共享一个或多个工作区，其他设备用浏览器或 ChalkLee 连过去使用。设备配对、浏览器中能做的事和安全限制与[远程访问](remote-access.md)相同。

## 在 Linux 服务器上运行

以下以 Debian 和 Ubuntu 为例。

1. 安装运行所需的系统库和中文字体：

   ```sh
   sudo apt install libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libgtk-3-0 libgbm1 libasound2 libxss1 libxshmfence1 fonts-noto-cjk
   ```

2. 解压 Linux 版压缩包（`ChalkLee-<版本>-linux-x64.tar.gz`，ARM 服务器用 `linux-arm64`），并让 Chromium 的沙箱程序归 root 所有：

   ```sh
   tar -xzf ChalkLee-<版本>-linux-x64.tar.gz
   cd ChalkLee-<版本>-linux-x64
   sudo chown root:root chrome-sandbox && sudo chmod 4755 chrome-sandbox
   ```

3. 用普通账号启动，`--workspace` 后写工作区文件夹：

   ```sh
   ./chalklee --headless --workspace ~/题库
   ```

4. 启动后终端显示访问地址和配对码。在另一台设备的浏览器中打开地址并输入配对码，或在另一台电脑的 ChalkLee 中点工作区名称，选「连接到其他电脑…」，填写这个地址。

第一台设备配对前，配对码过期后终端会显示新的配对码。之后要添加设备，在已配对设备的「设置」→「远程访问」中查看配对码。

按 Ctrl+C 或向进程发送 `SIGTERM` 停止，停止前会像退出 ChalkLee 一样保存。

## 启动参数

| 参数 | 说明 |
| --- | --- |
| `--headless` | 不开窗口运行，始终接受已配对设备的连接 |
| `--workspace <文件夹>` | 可重复指定。第一个文件夹是默认工作区，相对路径从启动目录算起。省略时只打开上次使用的工作区 |
| `--port <端口>` | 其他设备连接的端口，默认 5275 |

要让已配对的设备在多个工作区之间独立切换，启动时逐个指定文件夹。每台设备都能访问列出的所有工作区。点左栏顶部的工作区名称即可切换。

```sh
./chalklee --headless --workspace ~/七年级 --workspace ~/八年级
```

一台电脑上同时只能运行一个 ChalkLee。服务端已在运行时再启动会提示后退出；要在同一台电脑上另开一份，用 `--user-data-dir=<文件夹>` 指定另一个数据文件夹。

Linux 上没有图形界面时，ChalkLee 自动用 Chromium 的无显示模式绘制转换和导出 PDF 所需的页面，不需要安装虚拟显示。

## 长期运行

用 systemd 开机自动启动，例如 `/etc/systemd/system/chalklee.service`：

```ini
[Unit]
Description=ChalkLee
After=network-online.target
Wants=network-online.target

[Service]
User=teacher
ExecStart=/opt/chalklee/chalklee --headless --workspace /home/teacher/题库
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

运行 `sudo systemctl enable --now chalklee` 启动，`journalctl -u chalklee` 查看终端输出和配对码。

在 Docker 等容器中运行时，容器默认不允许 Chromium 建立沙箱，需要在启动参数末尾加 `--no-sandbox`。

## 在已配对设备上设置

服务端没有窗口，已配对设备的「设置」中可以修改：

- **ChalkLee AI**：添加和删除模型，选择转换用的模型，设置文字识别和联网搜索。Key 只能填写和更换，已保存的 Key 不会再显示。
- **远程访问**：查看添加设备用的地址和配对码，移除已配对的设备。服务端的远程访问始终开启，没有开关。

ChalkLee AI 的配置保存在服务器上，所有连接的设备共用。服务器的 MCP 只在服务器本机地址上提供。用桌面版连接时，还可以在远程窗口的「外部 AI 连接」中让[这台电脑的外部 AI 应用访问远程工作区](remote-access.md#远程工作区的-ai)，并设置外部 AI 转换用的文字识别和转换要求，这些设置同样保存在服务器上。

## 数据保存在哪里

- 工作区中的文件和 `.chalklee/` 与桌面版相同。
- 设置、已配对设备和 Key 保存在数据文件夹中，Linux 上默认是 `~/.config/ChalkLee/`。
- 服务器没有系统密钥环时，Key 用数据文件夹中的 `server-secret.key`（只有运行 ChalkLee 的账号能读取）以 AES-256-GCM 加密保存。备份或迁移服务端时要连同这个文件一起；这个文件丢失后，需要重新填写各项 Key。桌面版没有可用的系统钥匙串时仍然不保存 Key。

## 在其他系统上运行

macOS 和 Windows 上同样可以加 `--headless` 启动，例如 macOS 上运行 `/Applications/ChalkLee.app/Contents/MacOS/ChalkLee --headless --workspace ~/题库`。

## 开发说明

- 在仓库根目录运行 `npm run package:linux` 生成 x64 和 arm64 的 `tar.gz`，产物位于 `dist/`。
- 服务端返回的页面除远程访问的标记外还带有 `<meta name="chalklee-server" content="headless">`，页面据此提供上述设置。已配对设备只有在服务端上才能调用这些设置，桌面版的远程访问不提供。
- 实现见 [`serverMode.ts`](../apps/desktop/src/main/serverMode.ts) 和 [`secrets.ts`](../apps/desktop/src/main/settings/secrets.ts)。
