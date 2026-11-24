# 素材放这里

本插件不附带任何图片或视频：上游两个仓库的素材都是作者自留版权的作品，
不能沿着 fork 一起分发。缺素材时插件仍然完全可用——启动动画会走内置的
CSS 版本，壁纸则是「无」。

## 启动动画短片

放到下面任意一处，刷新页面即可生效（不需要重启）：

```
<本插件目录>/assets/videos/           随包自带，更新插件时会被覆盖
$DSH_HOME/storages/dsh-columbina-theme/videos/    推荐：自己的片子放这里
```

- 支持 `.mp4` / `.m4v` / `.webm` / `.mov`
- 目录里最新的一个会被自动选中，也可以在设置卡片里指定
- 建议竖屏或横屏满屏构图、H.264、8～12 秒、10 MB 以内
- **务必确认 faststart**（`moov` 在文件头部），否则浏览器要下完整个文件
  才能出第一帧，启动动画反而变成一段等待：

  ```powershell
  ffmpeg -i in.mp4 -c:v libx264 -crf 20 -movflags +faststart out.mp4
  ```

## 壁纸

```
$DSH_HOME/storages/dsh-columbina-theme/backgrounds/   文件名（不含扩展名）= 壁纸 id
<本插件目录>/assets/backgrounds/                      随包自带
```

支持 `.png` / `.jpg` / `.jpeg` / `.webp` / `.gif`（**不支持 SVG**）。
例如放一个 `myroom.jpg`，就会在设置卡片里出现一个 `myroom` 的壁纸选项，
调色板 JSON 里写 `"wallpaper": "myroom"` 也能引用它。
