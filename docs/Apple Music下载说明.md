# Apple Music 下载功能说明（parallel 内置）

## 怎么用

1. 用 `scripts\启动parallel.bat` 打开软件，左侧导航进「Apple Music」页。
2. 粘贴歌单 / 专辑分享链接，点「导入歌单」（这一步只拿元数据，不碰音频）。
3. 在歌单列表里选中某一个歌单（按钮变成高亮），右侧会出现 **「下载音频（无损）」**。
4. 点它：下方会出现下载进度和实时日志；正在下载时按钮显示「下载中…」，可随时点「取消」。
5. 下载完成后软件会自动扫描 `音乐库` 文件夹并入曲库，封面流和列表立刻刷新，直接能播。

下载的文件位置：`音乐库\<专辑名>\01. 歌曲名.m4a`（ALAC 无损，已内嵌封面与歌词）。

## 结构

```
parallel\
├─ lib\apple-music-dl.js    下载调度（主进程）
├─ scripts\启动parallel.bat 启动脚本
├─ 音乐库\                  下载落地目录（自动入库）
└─ bin\apple-music\
   ├─ amdl.exe              下载主程序 v0.1.4
   └─ config.yaml           输出目录/画质/语言等配置

后端（wrapper-lite，含登录缓存）保留在 D:\apple-music-downloader\wrapper-lite，
软件直接调用该路径，不再在软件目录里存副本（那份副本会被系统策略拦下且白占 654MB，已清理）。
```

## 关于后端路径（重点）

Windows 的「智能应用控制」只放行过 `D:\apple-music-downloader\wrapper-lite` 这个路径下的
`wrapper-lite-qemu.exe`，新复制出来的副本会被策略拦下（启动时报“应用程序控制策略已阻止此文件”）。
所以下载模块会按顺序尝试：

1. `settings.json` 里的 `amdlLiteDir`（可在 `%APPDATA%\parallel\settings.json` 手写）
2. `D:\apple-music-downloader\wrapper-lite`（当前实际使用）
3. 软件目录内的 `bin\apple-music\wrapper-lite`（当前已清理；若你以后关掉智能应用控制，
   可把整个 wrapper-lite 文件夹复制回这里，模块会自动优先尝试配置项、再试这两处）

**因此 `D:\apple-music-downloader` 不要删**，账号登录凭证就在它的 `qemu\data.img` 里。
若想让后端完全搬进软件目录，需要关闭「智能应用控制」（Windows 安全中心 → 应用和浏览器控制 →
智能应用控制 → 关闭；该开关关闭后需重置系统才能再开启，请自行权衡）。

## 改配置

- 想下杜比全景声 / AAC：编辑 `bin\apple-music\config.yaml`，或在软件里改用命令行不适用（界面固定走默认无损）。
- 想改输出目录：改 `config.yaml` 的 `paths.alac/atmos/aac`。注意改完这句要同步改 `lib\apple-music-dl.js`
  里的 `MUSIC_DIR`，否则自动入库扫描不到。
- 换账号：重新跑 `D:\apple-music-downloader\第一步-登录Apple账号.bat`。
