# 洗小土影视工作台 Windows x64 构建说明

本目录作为 `win/` 放在源码根目录中，与 `modules/` 和 `common/` 同级。安装器面向 64 位 Windows 10 或 11。应用版本为 2.7，构建号为 31。构建机可以是 macOS 或 Linux。

## 构建环境

安装 Python 3.11 或更新版本、Node.js 20 或更新版本、npm、NSIS 3（含 Unicode 与 nsExec）、Zig 0.17.1 或 MinGW-w64。命令行应能找到 `python3`、`node`、`npm`、`makensis` 和选定的编译器。使用独立的构建目录，`win/release/` 是可重新生成的程序目录。

## 补齐本地文件

- 在 `win/dependencies/win_payload/tools/GeneralUser-GS.sf2` 放置 GeneralUser GS 2.0.3 音色库。可从已安装的发行版 `tools/` 取出，或从[作者的项目](https://github.com/mrbumpy409/GeneralUser-GS)获取。SHA-256 为 `9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe`。源码包只附许可文件，使用前请阅读 `licenses/GeneralUser-GS.txt`。
- 检查项目根目录下的 `common/`、`modules/` 是否齐全。八个模块为 Sound、Study、Board、Canvas、Film、Library、Atelier 和 Interactive，各自需要 `ui/index.html`。互动影游还需要 `modules/Interactive/ui/ExportRecovery.js`。请按根目录说明生成 Atelier 的 UI、第三方许可和前端资源，并把资源放到 `modules/Atelier/ui/`。如果源码分发未提供互动影游 HTML 或 Atelier 的编译资源，需使用获准的版本自行补齐。
- 离线模型按项目根目录的说明准备。音效需要 `modules/Sound/models/htdemucs_6s_fp16weights.onnx`，白模需要 `modules/Canvas/models/depth-small.onnx`。字幕需要 `modules/Study/subtitle_models/` 中的 manifest.json、许可证、NOTICE 和 en-zh、zh-en 两个完整目录。各目录中的模型、词表及配置文件必须与清单一致。保留所有模型的来源及许可说明。
- 只使用干净的共享模块源文件。请勿从个人工作目录复制工程、索引数据库、个性化技能清单、登录状态或密钥。

## 下载与编译

在本目录运行以下命令。第一条指令仅下载或检查打包依赖，使用 Zig 构建本地 MIDI 预览工具。第二条准备桌面程序并生成安装器。

```sh
python3 -B prepare_dependencies.py --download --compile-midi
python3 -B build.py --prepare --package
```

若音色库放在其他目录，在第一条命令末尾加 `--soundfont "/path/to/GeneralUser-GS.sf2"`。MinGW-w64 构建可追加 `--compiler x86_64-w64-mingw32-gcc`。已准备好本地依赖后，运行 `python3 -B prepare_dependencies.py` 可离线核对。重用已编译的 Windows MIDI 工具时放置在 `dependencies/win_payload/tools/midi_render.exe`。

下载使用 Electron 官方 GitHub 发布、Python 官方嵌入式发行包、PyPI 的 Windows x64 wheel、Gyan 的 FFmpeg essentials ZIP 和 npm 的 resedit 与 pe-library。哈希及文件名见 `dependencies.json`。若 FFmpeg 最新版有变化，需要手工提供与清单相符的 FFmpeg 9.1 essentials ZIP，文件名为 `win/ffmpeg-essentials.zip`。不要跳过校验。可从[发行站](https://www.gyan.dev/ffmpeg/builds/)查看历史版本。MIDI 预览使用随附的 TinySoundFont 和 TinyMidiLoader 头文件，许可见 `licenses/`。

离线缓存路径清单如下。

- `dependencies/crosswin/electron-win64.zip` 对应 Electron 45.5.0。
- `dependencies/python.zip` 对应 CPython 3.13.17 embed amd64。准备程序将其解压至 `dependencies/win_payload/runtime/`。
- `dependencies/crosswin/buildtools/node_modules/` 下需要 resedit 3.1.1 与 pe-library 2.0.3。
- `wheels/` 存放清单内的完整 wheel。不要在构建机上安装 Windows 版库。
- `ffmpeg-essentials.zip` 存放 9.1 essentials ZIP。

`STUDIO_WIN_DEPS` 可覆盖 `dependencies/` 的位置。`STUDIO_OUTPUT` 可指定安装器输出目录。默认输出为源码根目录的 `outputs/洗小土影视工作台-Windows-x64-安装.exe`。安装器没有自动签名。正式对外发布前，请评估二进制分发许可、商标、模型条款、FFmpeg 对应源码义务以及 Windows 代码签名要求。

## 技能扫描资源

请保留项目根目录的 `common/skill_scan.py` 和 `common/skill_files.py`。本地素材和分镜技能库共用扫描逻辑。分享版只读取用户授权的目录，不随安装包分发个人索引、授权记录或个人技能包。

## 验收与升级

```sh
node inspect.mjs release/洗小土影视工作台.exe
node test_arrange.cjs --release
node test_reel.cjs --release
node check_host.cjs
```

第一项检查 PE 版本及图标。其余命令使用模拟数据，检查布局、首页展示、悬停试听、快捷键、语言切换、原生授权与窗口隔离。模拟宿主通过本机回环验收帧传输，不启动 Electron 浏览器。建议在独立 Windows 测试账户完成安装、退出、覆盖升级和卸载测试。

`baseline-2.2.json` 和 `baseline-2.3.json` 只保存旧版本程序文件哈希。安装器在确认旧版登记目录和旧程序哈希一致后，才处理已废弃的旧版 JS、CSS、程序和直接指向它的快捷方式。用户数据使用原有的 `%LOCALAPPDATA%\XiXiaoTuStudio` 目录。
