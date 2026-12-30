<p align="center">
  <img src="branding/Moon.png" width="108" alt="洗小土影视工作台 · 月白">
</p>

# 洗小土影视工作台 · Xiaotu Film Studio

给导演、编剧和剪辑师的本地影视工作台。可以把一段文字、一张参考图和一段试拍素材连在同一张画布上，再整理成分镜或可播放的互动故事。

Local-first filmmaking tools for macOS and Windows. Organize footage, build storyboards, edit a node canvas and export interactive stories.

[简体中文](#从哪里开始) · [English](#english) · [macOS](mac/README.md) · [Windows](win/BUILD.md) · [MIT](LICENSE) · [第三方组件](THIRD_PARTY.md)

## 从哪里开始

本仓库是 2.7 版（构建 31）的公开源码。八个工作区共用一个桌面应用，从首页右上角的「设置」可以切换简体中文和 English。

| 工作区 | 从这里开始 | 代码 |
| --- | --- | --- |
| 孙导音效 | 搜索、试听与收藏。将一段混音估算分离为六个 WAV 文件 | [Sound](modules/Sound) |
| 学习 | 访问影视课程和参考网站，加载字幕并选择中英翻译 | [Study](modules/Study) |
| 分镜 | 拆解镜头，安排角色与摄影机，导出分镜工程 | [Board](modules/Board) |
| 画布 | 导入素材，建立节点和连线，一键整理，生成白模风格视频 | [Canvas](modules/Canvas) |
| 拉片 | 分析镜头、静帧与时间线，记录看片练习 | [Film](modules/Film) |
| 本地素材 | 授权目录、分类检索、添加标签和自定义首页 | [Library](modules/Library) |
| Atelier | 使用第二套节点编辑器，按需配置自己的模型 | [适配源码](atelier-changes) · [本机服务](modules/Atelier) |
| 互动影游 | 创建分支、热区、字幕和选项，导出独立 HTML 播放包 | [Interactive](interactive/README.md) |

公开版保留编辑、导入、预览和导出功能。个人素材库、私人项目、原教程音视频和个人整理的技能目录没有随仓库发布。首次打开后，可在“本地素材”添加自己的作品。公开版的示例和课程目录与个人安装版有差异。

首页左上角和应用图标共用「月白」标志，切换皮肤后保留原图的黑白笔触。

## 首页设置

| 页面 | 可以调整的内容 |
| --- | --- |
| 外观 | 选择月白、苔青、琥珀或鸢尾，也可以自选强调色、背景色和首页光轨亮度。预览后点「取消」可以还原。 |
| Agent | 选择已有客户端或「自定义 Agent」，设置名称和默认权限，复制本机 MCP 配置并自检。打开画布或 Atelier 后仍要单独授权。 |
| 通用 | 选择进入本地素材时显示的页面，调整鼠标跟随动效、悬停播放视频和随机试听音乐。 |
| 语言 | 简体中文和 English 与桌面语言菜单同步，只更改界面，保留作品内容和字幕。 |

点击「保存」后，外观和预览偏好保存在本机。背景光效应用于本地素材、音效、学习、分镜和拉片，保留两套画布和素材原色。Agent 使用本机标准输入输出（stdio）连接，配置中含本机路径，请勿直接分享或提交到 Git。

## 在线创作网站

- 打开「画布」，从顶部选择 [WorkRally](https://workrally.qq.com/) 或 [MOKE AIGC](https://www.mokeaigc.ai/)。点击「本地画布」可回到项目。
- 在「学习 → 在线学习 → 提示词与工具」也能找到这两个网站。可以按平台名称或网址搜索。
- 网站在点选后加载。登录、上传素材和使用付费功能均由你在网站中操作。

## 一键扫描技能

- 在「本地素材 → 授权文件夹」选择存放技能的目录。仅添加单个文件不会允许扫描它所在的文件夹。
- 打开「分镜 → 技能库」，点击搜索框右侧的「一键扫描」。扫描结束会刷新目录，有新增时会切到「本次新增」。相同内容的副本合并显示，保留来源位置，原有的技能说明和组合不改动。
- 打开「本地素材 → 技能」也能单独扫描。素材页按文件计数，分镜按技能入口展示。一个 ZIP 中有多个技能时两边的数量可能不同。扫描会跳过暂停的来源和未授权目录。
- 支持 SKILL.md、包含技能声明的 Markdown、以技能命名的常见文本和 DOCX、文本或 ZIP 形式的 .skill 及 ZIP 内的多个技能。扫描只在本地读取并记录信息，不会安装或执行其中的内容。加密、损坏、嵌套或超出读取上限的压缩包可能被跳过。请等扫描完成后再切换工作区。

## 构建

准备 Git、Python 3.11 或更新版本、Node.js 22 和 npm。以下命令在仓库根目录运行。首次构建需要联网，离线模型和平台运行时按清单单独下载。

```sh
python3 -B tools/prepare.py --all
```

也可以分步构建。仅修改互动影游时，运行第三条即可。

```sh
python3 -B tools/prepare.py --prepare-ui
python3 -B tools/prepare.py --build-ui
python3 -B tools/prepare.py --interactive
python3 -B tools/prepare.py --models
```

- **Mac** 请在 Apple 芯片 Mac 上按 [mac/README.md](mac/README.md) 准备 Xcode 命令行工具，执行 `python3 -B mac/build_macos.py all`。应用最低系统为 macOS 13.0，离线模型功能需要 13.3 或更新系统。
- **Windows** 目标系统为 Windows 10 或 11 x64。构建工具在 macOS 或 Linux 上运行。请按 [win/BUILD.md](win/BUILD.md) 配置 NSIS、交叉编译器和独立的 GeneralUser GS 音色库，再运行依赖与打包命令。

`--prepare-ui` 检出 [Atelier Canvas 的固定提交](https://github.com/zhengxinlan1995-code/Atelier-Canvas/tree/29e7300564350b62578f5f2e89611ba20fe450f4)，将 `atelier-changes/` 覆盖到 `atelier-upstream/`。上游工作目录和生成的页面不进入 Git。修改 Atelier 时，请将改动按原路径放回 `atelier-changes/`。如已缓存上游 Git 仓库，可加入 `--atelier-repo /path/to/checkout`。

## 本地数据与 Agent

- 自动检索仅覆盖用户明确授权的文件夹。导入工程时会复制所选资产。清除检索会撤销检索授权并清空索引，原文件和工程副本仍在。重新授权同一路径可恢复收藏和标签。
- 画布和 Atelier 的“Agent”面板可以生成本机 MCP 配置。支持 Codex、Antigravity、Claude、WorkBuddy、DeepSeek Harness 等 stdio 客户端。授权仅作用于当前画布，最多 30 分钟，可随时断开。先用“连接自检”验证 9 个工具是否可用。
- [画布适配器](common/canvas_mcp.py) 不提供付费生成、任意文件读取和命令执行工具。授权读取画布后，客户端可能把节点文字和提示词发送给自己的模型，请勿在节点中放置密钥。客户端名称是本机配置标签，不能用来认证同一系统账户下的不同进程。
- [DeepSeek 电脑操作](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/computer-use-mcp.zh.md) 需要另行安装和授权。工作台不会自动授予屏幕录制、鼠标或键盘权限。
- 在线平台、网页字幕和外部模型受服务商、网络和账户条件影响。六轨、白模与字幕翻译在本机运行，结果可能有误差。白模输出是视频，无法直接作为可编辑的三维网格使用。

## 开发与测试

```sh
node qa/31/test_sites.cjs
node win/check_host.cjs --source --offline-sites
node win/test_reel.cjs
node win/test_arrange.cjs
node interactive/build.js
node interactive/self-test.js
python3 -I -B qa/27/check_agent_preferences.py
python3 -I -B qa/30/test_skill_files.py
python3 -I -B qa/30/test_skill_scan.py
```

提交问题时请附操作系统、工作区、操作步骤和预期结果。复现工程请使用自己可公开的最小样例，移除密钥、个人路径和客户素材。

## English

The public source includes eight workspaces, a local media index, Chinese and English UI options, and a permission-based MCP bridge. Start with Git, Python 3.11+, Node.js 22 and npm. Run `python3 -B tools/prepare.py --all` from the repository root, then follow the [macOS](mac/README.md) or [Windows](win/BUILD.md) build guide. Models and runtimes are downloaded separately. Use your own media for editing and tests. WorkRally and MOKE AIGC are available in Canvas and in Study → Online learning → Prompts and tools. Home → Settings includes four palettes, custom colors, startup and hover preferences, UI language and custom stdio MCP client setup. Permission is granted separately in the active canvas. To refresh skills, allow a folder in Local Media, then choose Scan now in Storyboards → Skills or scan from the Skills filter in Local Media. The scanner reads metadata without installing or executing skills.

## 许可

本项目的原创代码按 [MIT License](LICENSE) 发布，允许修改、再分发和商用，请保留版权及许可声明。第三方组件、模型、素材和品牌标志各有独立的权利范围。发布包含依赖的应用前，请阅读 [THIRD_PARTY.md](THIRD_PARTY.md)。
