# 洗小土影视工作台 · macOS 构建

这组脚本生成 Apple 芯片版应用和可拖入“应用程序”的 DMG。应用最低系统为 macOS 13.0，分轨、视频转白模和字幕翻译依赖的 ONNX Runtime 需要 macOS 13.3 或更新版本。原生前景分离优先在 macOS 14 或以上使用 Vision。

## 2.7 构建 31 的在线入口与技能扫描

按 ⌘4 打开画布。顶部可切换本地画布以及 LibTV、NeoWoW、即梦、TapNow、Higgsfield、WorkRally 和 MOKE AIGC。窗口较窄时，在线页面的返回、刷新等操作会排列在标签下方。也可按 ⌘2，从“在线学习”打开 WorkRally 和 MOKE AIGC。在线网站需要联网，第三方账号由用户自行管理。

在“本地素材”首页点击底部“技能”，或在“素材库”将类型切换为“技能”，再点“一键扫描”。也可以按 ⌘3 打开“分镜”，进入“技能库”点击“一键扫描”。分享版只在“本地素材”中已授权且未暂停的文件夹内查找技能。未授权时，请先点击“授权文件夹”。单独添加文件不会授权所在目录。普通素材仍可使用“重新检索”。

## 准备源码

请在 Apple 芯片 Mac 上使用原生 arm64 终端，安装 Apple 的 Xcode 命令行工具及 Python 3.11 以上版本。可以通过 [Apple Developer](https://developer.apple.com/download/all/) 获取开发工具，通过 [Python 官网](https://www.python.org/downloads/macos/) 获取 Python。构建过程使用系统的 curl、tar、clang++、swiftc、codesign 与 hdiutil。建议为首次构建留出 6 GB 空间，构建目录优先选择不含空格的路径。

默认的仓库结构如下。

```text
common/                    共享 Python 服务、界面语言脚本及词典
modules/
  Library/
  Sound/                   含 models 下的模型来源说明及许可
  Study/                   含 subtitle_models/manifest.json、来源说明及许可
  Board/
  Film/
  Canvas/                  含 models 下的模型来源说明及许可
  Atelier/                 含构建后的 ui/、LICENSE 和第三方声明
  Interactive/             含 ui/index.html 与 ui/ExportRecovery.js
mac/
  build_macos.py
  build_media.py
  runtime.py
  lock.json
  INSTALL.txt
  host/                    Swift 桌面框架、图标和应用属性
  native/                  Swift、C++ 原生辅助组件
```

前端与服务需使用本次发布的配套版本。Mac 编译器直接复制各模块的可运行网页资源。如果源码包只提供了 Atelier 开发源码，请先按仓库说明构建前端，确保存在 `modules/Atelier/ui/index.html`。文件夹布局不同时可在命令后添加 `--source-root /path/to/repository`，指向同时含有 common 和 modules 的目录。

## 编译并验收

从仓库根执行以下命令。首次运行会下载依赖，使用 SHA-256 校验并保存在 `mac/build/cache/`。脚本不会访问本机的历史项目或个人资料库。

```sh
python3 -B mac/build_macos.py all
```

如果需要分步执行，使用以下顺序。下载完成后可以断开网络。

```sh
python3 -B mac/build_macos.py download
python3 -B mac/build_macos.py runtime --offline
python3 -B mac/build_macos.py media --offline
python3 -B mac/build_macos.py native --offline
python3 -B mac/build_macos.py app --offline
python3 -B mac/build_macos.py verify --offline
python3 -B mac/build_macos.py dmg --offline
```

- `runtime` 组装应用内置的 Python 3.12，按锁文件解包 14 个轮子，保留 arm64 架构并给原生扩展签名。
- `media` 从源码静态编译 x264、FFmpeg、FFprobe 与音频探测组件。禁用 FFmpeg 网络协议，保留 H.264 及所需音频编码。
- `native` 编译宿主、MIDI 渲染、PDF 与分镜辅助程序、前景分离和剧本文本读取。
- `app` 重新生成构建目录下的 image，校验模型和资源，生成本地签名。不要把自己的文件放进此临时目录。
- `verify` 验证签名、模块入口、依赖导入、模型校验值和 H.264 短片编码。
- `dmg` 创建并验证只读压缩镜像，在只读挂载点复核后自动卸载并输出校验值。

产物是 `mac/build/image/洗小土影视工作台.app` 与 `mac/build/洗小土影视工作台-Mac-Apple芯片.dmg`。可将环境变量 `STUDIO_MAC_BUILD` 指向单独、可写的构建目录。复用相同缓存可以加快构建。变更 SDK 或编译目标后，选择新的空目录可以避免复用旧的编译产物。

## 依赖及模型

- [Python Build Standalone](https://github.com/astral-sh/python-build-standalone/releases/tag/20260825) 提供 CPython 3.12.14 arm64 安装包。扩展包从 [PyPI](https://pypi.org/) 获取，精确文件名和校验值在 `lock.json`。SentencePiece 的许可来自 [上游代码仓库](https://github.com/google/sentencepiece/blob/v0.2.1/LICENSE)。
- 视频工具源自 [FFmpeg](https://ffmpeg.org/releases/) 和 [x264 源码镜像](https://github.com/mirror/x264/tree/b35605ace3ddf7c1a5d67a2eb553f034aef41d55)。应用的 `Contents/Resources/OpenSource` 目录含对应压缩源码、授权文件和媒体探测组件构建材料。再分发时请保留这些材料及上游声明。
- 音效采用 [HTDemucs 6s 的 ONNX 权重](https://huggingface.co/StemSplitio/htdemucs-6s-onnx/tree/49df9b6989cf2150840ea65b0bef77a2e471b678)。视频白模采用 [Depth Anything V2 Small](https://huggingface.co/onnx-community/depth-anything-v2-small/tree/4472b7362082ad9968fee890ca0f1e5aca36b93d)。字幕翻译文件逐项按 `modules/Study/subtitle_models/manifest.json` 的版本和散列校验。原始模型已存在且校验正确时会直接复用，否则尝试下载到构建缓存。缺少授权说明或前端资源时请先补齐配套源码。
- 运行环境的扩展许可证位于 `Contents/Resources/runtime/lib/python3.12/site-packages`。模型各自的说明位于对应模块的 models 或 subtitle_models 子目录。

## 测试边界

在 Apple 芯片 Mac 上，已从固定版本缓存分步重建 Python 运行时、视频组件及 Mac 原生程序，组装八模块 .app，生成临时 DMG 并只读挂载，核验签名、模型、运行库和 H.264 编码。复测使用了已下载并核对过的公共依赖与完整模型。未在完全无缓存的新机器上逐一验证网络下载，也未在各个最低系统版本和 Intel Mac 上实测。不同 SDK、签名时间和压缩镜像的元数据会使构建产物的哈希不同。

脚本默认使用本地临时签名。公开分发如需 Developer ID 签名与 Apple 公证，请使用分发者自己的开发者账号和证书。源码中不包含开发者凭据。
