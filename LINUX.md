# OOP · Linux x64

在 Ubuntu 24.04 x64 上构建和验证。需要桌面会话及系统安装的 WebKitGTK 4.1、GTK 3 和 Ayatana AppIndicator。Ubuntu 24.04 可用以下命令补齐运行依赖。

```sh
sudo apt install libwebkit2gtk-4.1-0 libayatana-appindicator3-1
```

### Ubuntu DEB 安装版

在下载目录运行 `sudo apt install ./OOP-<版本>-ubuntu-amd64.deb`。APT 会处理运行依赖，安装后可按 `Super` 搜索「OOP（DEB 安装版）」打开。

首次启动会为当前用户准备 `~/.local/opt/OOP-deb/OOP`，数据保存在同级的 `data`。安装新版 DEB 后，启动时会更新这里的程序，并保留 `data`。`sudo apt remove oop` 会移除系统安装和应用菜单入口，用户目录留在原位。已有便携版或 `.run` 安装版的用户可在退出 OOP 后，将其 `data` 复制到上述目录。

### 用户级安装版 (.run)

在下载目录运行 `bash OOP-<版本>-linux-x64-setup.run`。安装程序将 OOP 放在 `~/.local/opt/OOP`，并为当前用户添加应用菜单图标。之后按 `Super` 搜索 OOP 即可打开。安装步骤无需 `sudo`。

在安装命令末尾加上 `--desktop` 可同时创建桌面快捷方式。如果 Ubuntu 提示快捷方式尚未获准启动，右键点击图标并选择「允许启动」。

已有安装版可运行新版安装程序进行升级，原有 `~/.local/opt/OOP/data` 会保留。从便携版迁移时，先退出 OOP，再把便携目录中的 `data` 复制到安装目录。

### 便携版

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

安装版和便携版生成在 `outputs`。首次使用截图识别时，应用会下载并校验模型。

在 Ubuntu 24.04 x64 上构建 DEB 时，在上述打包命令后加 `--deb`。该选项使用 `dpkg-dev` 提供的 `dpkg-shlibdeps` 生成运行依赖。
