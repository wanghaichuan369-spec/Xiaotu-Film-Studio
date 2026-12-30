# 组件、素材与许可

洗小土影视工作台公开版的[根目录 MIT 许可](LICENSE)适用于项目贡献者有权按 MIT 授权的原创代码。原作者的版权、许可文件、声明及署名继续适用于相应的第三方代码与资源。公开源码、构建时取得的依赖和安装包所含组件的范围不同。

本仓库默认不提供用户的个人素材、媒体示例与原教程音视频、课程原书、私人项目、用户 skill 索引、账户或凭据。自行补充内容时，请确认拥有相应使用和再分发权利。品牌名称、商标、月白应用图标及第三方标志的展示不授予商业品牌使用权，也不代表相关机构认可或赞助本项目。

## Atelier Canvas

本项目基于桥豆麻衣酱工作室与 Atelier Canvas 贡献者的[固定版本](https://github.com/zhengxinlan1995-code/Atelier-Canvas/tree/29e7300564350b62578f5f2e89611ba20fe450f4)。上游主要代码采用 MIT 许可。仓库保留[原版许可](modules/Atelier/LICENSE)、[适配说明](modules/Atelier/NOTICE.txt)、[上游第三方声明](modules/Atelier/THIRD_PARTY_NOTICES.md)与[依赖许可清单](modules/Atelier/DEPENDENCIES.txt)。上游声明涉及内置资源、按需加载的工具和实现参考。请按具体发行物核对实际包含的组件。

### 提供商图标的许可勘误

上游第三方声明第 1 节把 Cherry Studio 图标标为 Apache-2.0。该固定版本的 [SOURCES.md](https://github.com/zhengxinlan1995-code/Atelier-Canvas/blob/29e7300564350b62578f5f2e89611ba20fe450f4/src/features/apiAccess/logos/SOURCES.md) 将 CherryIN、ocoolai 的透明图标指向同目录的 [CHERRY-STUDIO-LICENSE](https://github.com/zhengxinlan1995-code/Atelier-Canvas/blob/29e7300564350b62578f5f2e89611ba20fe450f4/src/features/apiAccess/logos/CHERRY-STUDIO-LICENSE)，该文件载明 GNU Affero General Public License 第 3 版。此处保留原文并指出两者的差异。CherryIN 图标已由上游移除背景。再分发这些图标前应核实对应资源的授权，不能仅凭摘要按 Apache-2.0 处理。

[Lobe Icons](https://github.com/lobehub/lobe-icons) 的相应图标由 LobeHub 按 MIT 提供。两份许可原文和图标来源表构建后位于 `modules/Atelier/ui/licenses/provider-icons/`。表中的其他品牌图标仍各自保留权利。

### 抠图、编辑器与参考素材

- 图像抠图代码使用 [@imgly/background-removal 1.7.0](https://www.npmjs.com/package/@imgly/background-removal/v/1.7.0)。该版本随附 GNU AGPL 第 3 版，许可原文及该包的第三方依赖说明构建后位于 `modules/Atelier/ui/licenses/imgly-background-removal/`。向他人分发包含该组件的软件或通过网络提供修改版本时，请核实对应许可条件，包括向适用的接收者或用户提供对应源码的要求；如另有授权则依适用授权办理。
- PhotoCraft 由 @storytold、ArtCraft 团队及其贡献者提供，保留 MIT、Apache-2.0、NOTICE 和细分署名。Procedural Terrains 由 @ZyFou 按 MIT 提供，材质另有署名。DeepSeek-Bot 角色图由 @Fei2411 和贡献者按 Apache-2.0 提供。构建后请保留 `ui/photocraft/`、`ui/tools/procedural-terrains/` 与 `ui/third-party/ds-bot/` 中的许可和署名文件。
- 上游 npm 依赖声明中存在 Esoteric Software 的 Spine 包。本版通过覆盖文件保留独立的分层编辑功能，关闭需要另行许可的 Spine 原生骨骼预览。构建脚本检查生产分块，发现 Spine 运行时代码会停止构建。上游的 Spine 许可说明仍可保留。
- 上游的姿态参考项目 [ai-pose-gallery-zh](https://github.com/anhao/ai-pose-gallery-zh) 将图片及原始姿态数据标注为仅限非商业使用。按需取得的姿态、图像、提示词、角色或模型各有来源条款。引入 [handraw-style](https://github.com/yang0/handraw-style) 内容应保留 @yang0 与来源链接。不要将这类参考内容当作本仓库提供的商业素材。

## 其他组件

| 组件 | 许可与来源 |
| --- | --- |
| Three.js 与 GLTFExporter | 本地画布的 `director-three.js` 和 `director-export-vendor.js` 对应 Three.js 及其导出工具。保留 [Three.js 作者的 MIT 声明](modules/Canvas/ui/director-three-LICENSE.txt)。 |
| Tabler 图标 | Paweł Kuna 与贡献者。保留[首页](modules/Library/ui/TABLER-LICENSE.txt)、[分镜](modules/Board/ui/TABLER-LICENSE.txt)、[声音](modules/Sound/ui/icons-LICENSE.txt)、[学习](modules/Study/ui/TABLER-LICENSE.txt)的 MIT 声明和[本地画布 HTML](modules/Canvas/ui/index.html) 中原有的许可注释。 |
| 音频六轨分离 | Meta HTDemucs 6s 与 StemSplit 的 ONNX 导出。见[来源说明](modules/Sound/models/NOTICE.txt)、[Demucs 许可](modules/Sound/models/Demucs-LICENSE.txt)和 [StemSplit 许可](modules/Sound/models/StemSplit-LICENSE.txt)。 |
| 视频白模 | Depth Anything V2 Small 与 ONNX 转换。见[模型来源](modules/Canvas/models/NOTICE.txt)和 [Apache-2.0 许可](modules/Canvas/models/DepthAnything-LICENSE.txt)。 |
| 中英文字幕 | Helsinki-NLP OPUS-MT 与 Xenova 的 ONNX 转换。见[模型说明](modules/Study/subtitle_models/NOTICE.txt)、[许可](modules/Study/subtitle_models/LICENSE-Apache-2.0.txt)和[校验清单](modules/Study/subtitle_models/manifest.json)。 |
| macOS 构建 | Swift 宿主及原生组件使用系统框架和独立 Python。FFmpeg 与 x264 的源码、许可和重建材料随应用提供。见[构建说明](mac/README.md)和[固定依赖](mac/lock.json)。 |
| Windows 构建 | 请保留 Electron、Chromium、Python、SentencePiece、FFmpeg、[TinySoundFont](win/licenses/TinySoundFont-MIT.txt)、[TinyMidiLoader](win/licenses/TinyMidiLoader-Zlib.txt) 及 [GeneralUser GS](win/licenses/GeneralUser-GS.txt) 的适用许可。音色库需自行取得。见[构建说明](win/BUILD.md)。 |

## 构建和再分发

`tools/prepare.py` 在本机准备固定版本的上游源码、依赖和离线模型。构建目录 `atelier-upstream/`、生成目录 `modules/Atelier/ui/` 和模型权重由根目录的 [.gitignore](.gitignore) 排除。脚本不执行 Git 提交或发布。前端打包排除上游音频文件，并在完成附加资源复制后再次检查。原始许可与本说明的副本随构建放入 `ui/licenses/workbench/`。

发布安装包前，请对照实际依赖版本保留原始版权、许可、署名和修改说明，并核对 GPL、LGPL、AGPL 等组件对应源码及构建材料的提供方式。课程网站、海报库、在线画布与第三方服务的链接仅提供访问入口。内容的下载、使用、发布及账户服务另受相关权利人和平台条款约束。
