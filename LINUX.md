# OOP · Linux x64 便携版

在 Ubuntu 24.04 x64 上构建和验证。需要桌面会话及系统安装的 WebKitGTK 4.1、GTK 3 和 Ayatana AppIndicator。Ubuntu 24.04 可用以下命令补齐运行依赖。

```sh
sudo apt install libwebkit2gtk-4.1-0 libayatana-appindicator3-1
```

将 `OOP-<版本>-linux-x64.tar.gz` 解压到当前用户可写的目录，进入解压后的文件夹，执行 `./OOP`。首次启动会在 `OOP` 同级创建 `data`。待办、收藏、设置、模型和下载的文件都保存在这里。

Linux 版把 easyScholar 密钥保存在 `data/settings/easyscholar.secret`，文件权限仅允许当前用户读写。请在 Linux 上重新配置 Windows 版中使用的密钥。

升级时先退出 OOP，再把旧目录中的 `data` 复制到新版目录，或用新版的可执行文件覆盖旧文件。系统托盘的可用性取决于桌面环境，可在「设置 → 通用」关闭「关闭到系统托盘」。

### 从源码构建

准备 Node.js 24、Rust 和编译依赖。

```sh
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev
npm ci
node scripts/package-tauri.mjs
```

便携包生成在 `outputs`。首次使用截图识别时，应用会下载并校验模型。
