# 科研工具集

批量生成 BibTeX、APA、MLA、Chicago、Harvard、IEEE 与 GB/T 7714 参考文献。输入可以是 DOI、arXiv、ISBN、PMID、网址、标题或已排版的列表。

## 本地运行

需要 Node.js 22.13 或更高版本。在项目目录运行：

```sh
npm ci
npm run local
```

浏览器打开 http://127.0.0.1:3600。服务仅监听本机。

## Windows 桌面版

解压 Windows x64 压缩包后，双击其中的 `科研工具集.exe`。程序自带界面和本地服务，内置 CSL 文件和期刊缩写表。外部文献检索和 easyScholar 查询需要联网。easyScholar 密钥可在桌面版期刊页单独配置。

在 Windows x64 上运行 `npm ci` 后，使用 `npm run package:windows` 构建免安装 ZIP。如已有匹配版本的 Electron 和 rcedit，可用 `npm run package:windows -- <Electron ZIP> <rcedit EXE>`。产物保存在 `outputs`，桌面版服务监听 `127.0.0.1`。

## 数据源

DOI 使用 DOI 内容协商和 Crossref，标题与引文文本使用 Crossref。arXiv 使用 Atom API 和 DataCite，ISBN 使用 Open Library、Google Books 和 Crossref，PMID 使用 NCBI PubMed 和 Europe PMC。本地版通过 Microlink 查询普通公开网页的元数据，查询受接口配额和目标站访问限制。

可用 `GOOGLE_BOOKS_API_KEY` 配置自己的 Google Books 调用配额。可以设置 `ZOTERO_TRANSLATION_URL`，让工具优先通过自托管的 Zotero Translation Server 解析普通网址。该服务需要能从应用运行环境访问，并应只允许访问公开网页。未匹配条目可以手动补录后导出。

## 引文样式

`public/styles` 保留了 CSL 样式和语言文件的原始署名和许可。样式固定在 [CSL styles e27b9b7](https://github.com/citation-style-language/styles/tree/e27b9b7e204b1a40998f774ff05c8a6ed6a5f7d8)，语言包固定在 [CSL locales 2a7d750](https://github.com/citation-style-language/locales/tree/2a7d750cb8b1d01ad838b42a2309d58a4d695c1b)。`.bib` 文件用于 LaTeX，最终排版由论文模板控制。

## 期刊检索

- 期刊元数据来自 Crossref。ISO 4 缩写按刊名匹配 [JabRef 缩写表](https://github.com/JabRef/abbrv.jabref.org/tree/17104778470d26f89e96dc308a439864c1a99f02/journals)，保留原表标点，个别期刊可使用官网给出的缩写。运行 `python scripts/import-journal-abbreviations.py`，依次传入 JabRef 的 `ubc`、`geology_physics`、`lifescience`、`general`、`acs`、`ieee` CSV 文件可重建索引。JabRef 数据采用 [CC0 1.0](https://github.com/JabRef/abbrv.jabref.org/blob/17104778470d26f89e96dc308a439864c1a99f02/LICENSE.md)。
- NLM 简称按 ISSN 匹配 [NLM 期刊清单](https://ftp.ncbi.nlm.nih.gov/pubmed/J_Medline.txt)。新锐学科大类分区来自[承德医学院公开的 2026 年版存档](https://kjc.cdmc.edu.cn/art/2026/4/1/art_299_101218.html)。重新生成这两个索引可运行 `python scripts/import-journal-data.py NLM清单 快照日期 新锐工作簿`，需要安装 `openpyxl`。
- JCR 自动查询使用 [Clarivate Journals API](https://developer.clarivate.com/apis/wos-journal)。在机构许可覆盖的环境中设置服务器环境变量 `CLARIVATE_JOURNALS_API_KEY`。`CLARIVATE_JCR_YEAR` 指定数据年，默认为 `2025`，对应 2026 年发布版。
- 期刊页的「easyScholar 设置」支持验证并保存账号「开放接口」中的 SecretKey，或在当前浏览器停用。浏览器设置保存在作用域限定为 easyScholar 路由的 HttpOnly Cookie 中，30 天后过期。可用 `EASYSCHOLAR_SECRET_KEY` 提供服务器默认密钥；`EASYSCHOLAR_LOCAL_SECRET_KEY` 仅供本机地址访问时使用。不要将密钥提交到版本库。查询由服务端向 [easyScholar](https://www.easyscholar.cc/) 发起，分区和影响因子标记来源，接口未返回数据年时页面会说明。
- 中科院历史分区可导入机构提供的 UTF-8 CSV。表头为 `ISSN,学科,分区,类别,年份`，类别填写 `大类` 或 `小类`。每个学科占一行，显示同一期刊匹配到的最新年份。文件只在当前浏览器页面读取，不会上传。
