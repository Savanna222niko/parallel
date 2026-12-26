# apple-music-downloader（amdl）

- 程序名：amdl.exe
- 版本：v0.1.4（Windows x64 Release，本机 `使用说明.md` 记录）
- 许可证：**上游仓库未声明许可证**（GitHub API `license` 为 `null`，仓库内未找到 LICENSE 文件）
- 类别：外部下载主程序（未复制进 parallel 仓库，运行时由 parallel 调用）
- 上游：https://github.com/zhaarey/apple-music-downloader （fork 自 https://github.com/alacleaker/apple-music-alac-downloader ）
- 本地路径：`bin/apple-music/amdl.exe`；另有同一版本副本 `D:\apple-music-downloader\amdl.exe`
- 调用方：`lib/apple-music-dl.js`（Apple Music 下载流程）
- 随包许可文件：无（上游未声明）

> 说明：因为上游没有声明开源许可证，这里只能记录来源与版本，**不能据此认定可以自由再分发**。如果打算公开分发 parallel 安装包，建议先联系上游作者确认授权，或用可替代的、许可证明确的组件替换。