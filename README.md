# OOP

OOP 是一套面向论文写作、期刊查询和投稿准备的科研工具，集成了文献检索、期刊检索、LaTeX 公式编辑和 LaTeX 表格生成。

[查看发布版本](https://github.com/OctopusOptimization/oop/releases/latest)

## 安装与更新

- **Windows x64 安装版** — 下载 `OOP-<版本>-win-x64-setup.exe` 并运行。安装后可在 **设置 → 帮助与关于** 检查更新。
- **Windows x64 便携版** — 解压 `OOP-<版本>-win-x64.zip`，运行 `OOP.exe`。
- **Ubuntu 24.04 x64 安装版** — 使用 `.deb`，或运行用户级 `.run` 安装程序。安装后从应用菜单打开 OOP。[Linux 安装与构建说明](LINUX.md)
- **Linux x64 便携版** — 将 `OOP-<版本>-linux-x64.tar.gz` 解压到可写目录，运行 `./OOP`。

Windows 版使用 Microsoft Edge WebView2，Linux 版使用 WebKitGTK 4.1。收藏、草稿、模型和导出文件保存在可执行文件同级的 `data` 目录，可在 **设置 → 数据存储** 中查看。

## 主要功能

| 工具 | 用途 |
| --- | --- |
| 文献检索 | 每篇文献使用一个输入框，可填写 DOI、arXiv、ISBN、PMID、网址、标题或完整参考文献。点击「新增一条」可批量检索。可将结果收藏到本机文献库，并逐篇或批量生成引文。默认使用 BibTeX，并支持 GB/T 7714、APA、IEEE 等格式。 |
| 期刊检索 | 按刊名或 ISSN 查询期刊信息，查看 ISO 4 缩写和 NLM 简称。分区和影响因子按可用数据源显示，支持新锐分区、JCR、easyScholar 和中科院历史分区导入。 |
| LaTeX 公式编辑 | 支持源码与可视化编辑、实时预览、符号面板、公式模板和收藏。截图识别结果会自动格式化并填入源码框。 |
| LaTeX 表格生成 | 支持粘贴或导入 CSV、TSV，编辑单元格、合并、对齐和框线。可生成三线表与局部横线，预览后复制源码或导出 `.tex`。 |
| 排版整理 | 导入或粘贴 `.bib`，查看格式化前后的源码，按引文键、DOI 和题录查重，并导出新文件。也可整理 LaTeX 公式片段。 |
| 待办 | 支持清单、自定义分组、检查项和状态看板。桌面组件可并排查看所有待办与日程，支持快速添加和调整优先级。 |

引文和期刊检索需要联网。在 **设置 → 期刊检索** 可以配置 easyScholar SecretKey，并导入机构提供的中科院分区 CSV。

### 截图识别

打开 **LaTeX 公式 → 截图识别**，可粘贴截图、拖入图片或选择文件。首次使用点击 **下载并启用模型**，约 232 MB，校验通过后即可离线识别。复杂公式建议对照截图核对上下标、系数和不等号。

## 本地开发

网页开发需要 Node.js 22.13 或更新版本。在项目目录运行以下命令，打开 [本地网页](http://127.0.0.1:3600)。

```sh
npm ci
npm run local
```

桌面版基于 Tauri、Rust 和 React。Windows 构建需要 Node.js 24 和 Rust MSVC 工具链。[Windows 构建说明](TAURI.md) · [Linux 构建说明](LINUX.md)

```powershell
npm ci
node scripts/package-tauri.mjs
```

打包产物生成在 `outputs`。

## 数据来源与第三方组件

- 引文和期刊元数据来自 Crossref、DataCite、Open Library、Google Books、PubMed 等服务，显示内容取决于数据源返回的元数据。
- ISO 4 缩写使用 JabRef 数据，NLM 简称使用 NLM 清单，新锐分区来自承德医学院的 2026 年版公开存档。[JabRef 缩写表与许可](https://github.com/JabRef/abbrv.jabref.org/tree/17104778470d26f89e96dc308a439864c1a99f02) · [NLM 期刊清单](https://ftp.ncbi.nlm.nih.gov/pubmed/J_Medline.txt) · [新锐分区存档](https://kjc.cdmc.edu.cn/art/2026/4/1/art_299_101218.html)
- JCR 可通过 Clarivate Journals API 查询，需配置具备访问权限的密钥。中科院历史分区可导入 UTF-8 CSV，表头为 `ISSN,学科,分区,类别,年份`，类别填 `大类` 或 `小类`。[Clarivate 接口文档](https://developer.clarivate.com/apis/wos-journal)
- CSL 样式和语言文件保留各自的原始署名和许可。[CSL 样式快照](https://github.com/citation-style-language/styles/tree/e27b9b7e204b1a40998f774ff05c8a6ed6a5f7d8) · [CSL 语言快照](https://github.com/citation-style-language/locales/tree/2a7d750cb8b1d01ad838b42a2309d58a4d695c1b)
- 截图识别使用 PaddleOCR PP-FormulaNet_plus-S。[公式识别第三方声明](FORMULA-OCR-NOTICES.md)
