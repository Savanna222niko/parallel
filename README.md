# parallel

iPod nano 5 的 **Cover Flow** × 液态玻璃（Liquid Glass）设计语言的 Windows 桌面音乐播放器，用 Electron + 原生 Web 实现。

![platform](https://img.shields.io/badge/platform-Windows-0078d4)
![electron](https://img.shields.io/badge/electron-33-2b2e3b)

## 功能

### 本地音乐
- 导入音乐文件夹（可多选），支持 26 种格式：MP3 / FLAC / M4A / WAV / OGG / OPUS / AAC / AIFF / WMA / APE / WV / MPC / DSF / DFF / MKA / WEBM / MP4 / TTA 等
- 自动读取标题、艺术家、专辑、时长、内嵌封面与内嵌歌词
- 旁挂文件：歌曲同名 `.jpg/.png` 作封面、同名 `.json` 补充信息、同名 `.lrc` 作歌词
- **歌曲属性**：右键歌曲可改名称 / 艺术家 / 专辑 / 封面，保存为本机覆盖数据，不改原始文件
- **专辑视图**：默认是满屏封面墙（缓慢自动漂移，单击进专辑、双击封面收藏、长按拖动排序），设置里可切回带名称的网格主题
- **收藏**：封面流 / 专辑墙 / 专辑详情都能收藏，收藏页按收藏顺序排成可拨动的机械转盘

### Cover Flow 与界面
- 3D 封面流：滚轮 / 拖拽 / 键盘 ←→ 浏览，Enter 或点击中心封面播放，带镜面倒影
- Click Wheel 复刻轮盘：沿圆环滑动浏览、分区点击控制，设置中可开关
- 液态玻璃界面 + 专辑色调氛围背景；全单色 SVG 图标
- 主题：深色液态 / 浅色 nano / 自定义强调色

### 播放视图
- 展开视图：左侧可倾斜拖拽的专辑封面，右侧随时间轴高亮的歌词列，两侧邻居专辑折叠浮出，背景透明度可调
- 小窗播放器：紧凑 / 歌词 / 封面三种形态，可置顶
- 桌面悬浮歌词：置顶玻璃胶囊，锁定后鼠标穿透，`Ctrl+Alt+L` 解锁

### 音源
- **本地**：全格式导入，非 Chromium 原生编码自动用 ffmpeg 转 FLAC 缓存后播放
- **Apple Music**
  - 分享链接导入：粘贴歌单 / 专辑分享链接，抓公开页面里的曲目表，补齐时长、封面、发行年份（不需要开发者账号）
  - 全源搜索：本地库 / 导入专区 / Apple Music 一次搜完
  - 官方试听：公开 iTunes 接口，直接播 30 秒片段（CN/TW/US 跨区回退）
  - **ALAC 无损下载**：在导入页勾选曲目后下载到本地音乐库并自动入库（见下方「下载功能」）
  - 桌面联动：读取 Windows 媒体会话，遥控 Apple Music 桌面版播放

## 运行

### 直接运行（不含源码）
本项目不随仓库提供已打包的运行时。自行构建请按下方步骤。

### 从源码运行

```bash
npm install
npm start
```

首次运行前需要准备 Apple 下载器（体积大且属第三方，未纳入仓库；只做本地播放可跳过）：

| 文件 | 放哪 | 来源 |
|---|---|---|
| `amdl.exe` | `bin\apple-music\amdl.exe` | 上游 [zhaarey/apple-music-downloader](https://github.com/zhaarey/apple-music-downloader) 的 Releases（Windows x64） |

ffmpeg 不再需要单独放进 `bin`，转码直接使用 `@ffmpeg-installer/ffmpeg` 随 npm 安装的二进制。

放好下载器后，也可直接双击 `scripts\启动parallel.bat` 运行（等价于 `npm start`）。

## 下载功能（Apple Music ALAC）

界面路径：左侧「Apple Music」页 → 粘贴歌单/专辑分享链接 → 「导入歌单」→ 在曲目网格上方：

- 卡片右下角 `＋ 选中` 勾选曲目，再点 `下载选中（N）` 只下勾选的
- 点 `下载本页全部（N）` 下当前列表全部
- 下载落在 `音乐库\<专辑名>\`，完成后自动扫描入库，封面流立即可播

实现链路：渲染进程 → IPC → `lib/apple-music-dl.js` → 拉起 wrapper-lite 解密后端（默认复用 `D:\apple-music-downloader\wrapper-lite`，可在 `%APPDATA%\parallel\settings.json` 用 `amdlLiteDir` 指定）→ 调用 `amdl.exe` 逐行回传日志。

**使用前提**：需要你自己的 Apple Music 账号与有效订阅，并用上游工具完成过一次登录（登录凭证缓存在后端目录）。本仓库不分发任何解密组件、密钥或音频。

## 目录结构

```
main.js               主进程入口：窗口、协议、扫描入库、IPC
preload.js            渲染进程可用的受限 API
lib/                  主进程功能模块
  apple-music-dl.js   下载调度：后端探活/自启、amdl 调用、日志流、取消
  am-import.js        Apple Music 分享页解析、元数据补齐、封面缓存
  musicdl-bridge.js   MusicDL Python sidecar 桥
  import-parse.js     手动歌单导入（CSV/JSON/TXT）
  catalog.js          在线专辑目录存储
  taste-store.js      本地偏好 / 推荐数据存储
scripts/              启动与本地辅助脚本
  am-smtc.ps1         Windows 媒体会话读取（WinRT SMTC）
  启动parallel.bat    双击启动（等价于 npm start）
  登录Apple账号.bat   Apple Music 登录入口
  生成AppleMusic令牌.bat  MusicKit Developer Token 生成
docs/                 说明文档、歌单模板与截图
  Apple Music下载说明.md
  README-歌单导入.md
  歌单导入模板.csv
  screenshots/
renderer/             全部界面（HTML/CSS/JS，无框架）
bin/apple-music/      下载器配置（config.yaml 用 __MUSIC_DIR__ 占位符，首次下载自动填充）
tools/                MusicDL sidecar、令牌生成配置
open-source/          开源项目许可与来源清单
```

用户数据存放在 `%APPDATA%\parallel\`（library.json / am-library.json / settings.json / covers / converted / lyrics.json）。

## 快捷键

| 按键 | 功能 |
|---|---|
| ← / → | 浏览封面 |
| Enter | 播放当前封面 / 进入选中专辑 |
| 空格 | 播放 / 暂停 |
| 媒体键 | 上一首 / 播放暂停 / 下一首 |
| Ctrl+Alt+L | 解锁桌面歌词 |
| 右键歌曲 | 属性编辑 |

## 技术要点

- Electron + 原生 Web，无前端框架；自定义 `gpmedia://` 协议流式读取本地音频
- `music-metadata` 解析元数据与封面；`ffmpeg` 按需转码非原生编码
- 全部网络请求走公开接口（Apple 分享页、iTunes Search/Lookup、lrclib），不依赖私有接口
- Windows 专属能力用 PowerShell + WinRT 实现（媒体会话、系统级媒体键）

## 已知限制

- 仅 Windows 10/11（依赖 SMTC、PowerShell WinRT、ffmpeg 转码）
- Apple Music 桌面联动需要本机已安装并登录 Apple Music 应用
- 下载功能受账号订阅与曲目版权限制，国区无版权的曲目会失败

## 免责声明

本项目仅用于个人学习与本地音乐管理。下载功能依赖第三方工具，需要使用者自备有效的 Apple Music 订阅，仅应用于下载自己有权访问的内容。请遵守 Apple 服务条款与当地法律，不要分发下载所得音频。仓库内不含任何受版权保护的音频、密钥或解密组件。

## License

MIT，见 [LICENSE](LICENSE)。
