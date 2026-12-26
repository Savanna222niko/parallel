# wrapper-lite

- 版本 / 构建：2026-11-25 官方构建（本机 `使用说明.md` 记录；无独立版本号文件）
- 许可证：MIT（Copyright (c) 2026 WorldObservationLog）
- 类别：外部下载后端（未复制进 parallel 仓库，但运行时会被调用）
- 上游：WorldObservationLog（https://github.com/WorldObservationLog）；本机目录：`D:\apple-music-downloader\wrapper-lite`
- 调用方：`lib/apple-music-dl.js` 启动 `wrapper-lite-qemu.exe`，提供 Apple Music 解密 / 歌词 / WebPlayback 本地 HTTP 服务；另外用于获取 Apple syllabic lyrics
- 随包核心文件：`wrapper-lite-qemu.exe`、`qemu/`（自带 QEMU 虚拟化运行时与 guest 镜像）
- 本目录收录的许可材料：`LICENSE`（wrapper-lite MIT）、`LICENSE-qemu-launcher-MIT.txt`（`qemu/` 目录自带 LICENSE）、`README.md`、`qemu-README.md`、`edk2-licenses.txt`（QEMU 固件 edk2 许可汇总）

> 注意：`wrapper-lite` 自身为 MIT；其 `qemu/` 中捆绑的 QEMU 可执行文件、固件与其它第三方组件仍遵循各自许可证（上游包内提供 `qemu/bin/edk2-licenses.txt` 等文件）。本归档只记录来源与已提供的许可文件，未复制体积较大的 QEMU 二进制。
