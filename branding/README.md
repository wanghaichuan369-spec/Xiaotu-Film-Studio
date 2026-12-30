# 月白应用图标

软件图标使用目录内的 Moon.png 原稿。文字与笔势为图案的一部分。首次构建可以直接使用仓库内的 mac/host/Studio.icns 和 win/icons/ 各尺寸 PNG，安装器会打包自己的 ICO。

如果需要从原图重新导出，可在 Mac 上从项目根目录执行以下命令。中间文件放在临时目录中。

```sh
tmpdir=$(mktemp -d)
cp branding/Moon.png "$tmpdir/Moon.png"
swift branding/icon.swift "$tmpdir"
iconutil -c icns "$tmpdir/Studio.iconset" -o mac/host/Studio.icns
cp "$tmpdir/size-128.png" modules/Library/ui/studio-mark.png
for n in 16 24 32 48 64 96 128 256
do
  cp "$tmpdir/size-$n.png" "win/icons/icon_${n}x${n}.png"
done
```

替换标志时请使用有权分发的原图。软件源代码的许可不代表对原标志的商标授权。
