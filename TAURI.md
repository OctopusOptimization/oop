# OOP · Windows

Windows x64 优先使用 `setup.exe` 安装到当前用户。便携版可解压整个 ZIP 后运行 `OOP.exe`。应用使用 Microsoft Edge WebView2 Runtime。引文和期刊的网络查询需要联网。

桌面版使用 Tauri 2 和系统 WebView2。Rust 处理引文检索、期刊检索、ISO 4 缩写匹配、新锐分区、Clarivate 和 easyScholar 查询。easyScholar 密钥通过 Windows DPAPI 加密后保存在安装目录下的 `data\settings`。

LaTeX 公式编辑器的「截图识别」使用 PaddleOCR PP-FormulaNet_plus-S。首次使用时点击「下载并启用模型」，程序从魔搭下载约 232 MB 的 ONNX 文件，校验通过后自动启用。下载可以在切换工具时继续，中断后可点击重试。校验完成后可离线识别。识别整张截图，结果会直接填入公式编辑器。

安装版与便携版都在可执行文件所在目录创建 `data` 文件夹。收藏和草稿放在 `data\webview`，下载和导出放在 `data\downloads`，校验通过的模型放在 `data\models\formula-ocr`。首次打开会接续旧版收藏、草稿和模型。正常卸载保留这份数据，重装时选择同一个目录即可继续使用。

React 界面、公式编辑和引文格式化所需的静态资源打包在可执行文件中。桌面程序在 `127.0.0.1:37651` 提供这些资源，沿用旧 Tauri 原型的地址和应用标识，可读取已有的公式收藏。引文查询和期刊查询通过 Tauri 命令调用 Rust。

## 任务

在程序坞打开「任务」。新任务默认当天截止，默认时分为 18:00，可在设置中调整。旧版只保存了日期的任务会补上 18:00。可按截止时间查看逾期任务，并使用搜索、来源和日期筛选，或切换状态看板。

「任务」包含「默认清单」，也可新建「工作」「生活」等清单。选择一个清单后，可通过「重命名清单」修改名称。每个清单都有「默认分组」，也可通过「新建分组」添加自定义分组。双击分组名称即可修改。点分组底部的「新建任务」时，表单会预选该清单和分组。

列表支持折叠分组、排序和选择显示字段。拖动表头右边缘可调整列宽，列宽会自动保存。检查项默认展开，可点击进度折叠。点击任务行或详情图标可打开右侧抽屉，窄窗口使用弹窗。任务搜索也匹配检查项内容，筛选可按任务状态和优先级组合使用。

任务和早期版本创建的项目、文档保存在安装目录的 `data\oop.sqlite`，项目附件位于 `data\projects\<项目 ID>\attachments`。退出软件后，复制安装目录内的 `data` 可以备份本机数据。

## 构建

准备 Windows x64、MSVC C++ 构建工具、Rust MSVC 工具链与 Node.js 24。Node.js 用于构建 Vite 前端，运行便携版只需要系统 WebView2。

```powershell
npm ci
node scripts/package-tauri.mjs
```

安装器与便携 ZIP 位于 `outputs`。打包安装器需要 Tauri CLI 和 NSIS，首次打包时 Tauri CLI 会准备 NSIS。

打包脚本在构建时获取并校验分词器和两个 ONNX Runtime Web 运行文件。已有这些文件时，可用 `CITATION_STUDIO_OCR_MODEL_DIR` 指定它们的目录。

## 发布更新

在构建终端设置 Tauri 的 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。打包脚本会签署 Windows 安装器，并在同一输出目录生成 `latest.json` 和安装器的 `.sig` 文件。私钥只用于构建签名。

在 GitHub Releases 以 `v<版本号>` 发布同名安装器、签名和 `latest.json`。应用的「设置 → 软件更新」读取该发布清单，安装版会验证签名和版本后安装。便携版可检查版本并进入发布页。
