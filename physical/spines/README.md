# parallel · CD Spine 侧脊系统

实体唱片数字化系统的侧脊子系统。以 `stvlynn/spines`（原 `stvlynn/cd-spine-art-skill`）的侧脊渲染、主题与拼图流程为基础，为 `parallel` 的 Collection 增加一排按发行版绑定真实宽度的 CD 侧脊。

模块直接替换 Collection 默认态的旧 Three.js 侧脊展馆；点击侧脊仍进入既有的 `collection3d` Focus 鉴赏态，不修改播放器、Cover Flow、专辑库与既有 `window.collection3d` / `window.__c3archive` 接口。

## 素材三态

| 状态 | 含义 | 规则 |
| --- | --- | --- |
| `ORIGINAL` | 真实发行版侧脊扫描/正拍 | 只接受人工确认的原版素材；没有就显示缺原版占位，不用别的版本或照片裁切冒充 |
| `RECONSTRUCTED` | 基于真实发行资料重建的侧脊 | 颜色、文字、版式、目录号必须可追溯到发行版资料；属于推定重建 |
| `GENERATED` | 资料不足时的主题化侧脊 | 由真实封面取色 + 主题排版生成，明确标记为生成素材 |

右上角三个状态按钮切换全局视图；素材状态随单张专辑的发行版记录解析，解析失败时不会把生成素材标成原版。

## 目录

```
physical/spines/
  standards.js                  包装标准与尺寸解析（verified / estimated / unknown）
  build.js                      读取 releases/*/release.json，生成 spine.json、catalog.json 与 SVG
  releases/<release-id>/
    release.json                人工维护的发行版、尺寸、设计与来源记录
    spine.json                  build 产物：解析后的包装与 variants
    assets/reconstructed.svg    build 产物：重建侧脊
    assets/generated.svg        build 产物：生成侧脊
    source/                     原始参考图（封面/实拍）
  catalog.json                  build 产物：主进程读取的完整目录
  vendor/cd-spine-art/          上游 assemble.py 与 requirements.txt（原样保留）
  THIRD_PARTY_NOTICES.md

renderer/spines/
  spine-core.js                 上游 packages/spine 的浏览器 ES module 移植（主题/shell/竖排渲染）
  spine-shelf.js                DOM 侧脊架：发行版解析、状态切换、悬停、拖动、滚轮、抽出转场
  spine-shelf.css               侧脊架与聚焦转场样式
```

## 交互

- 横向滚动：触控板/滚轮横向滚动；垂直滚轮按 1.08 倍转为横向；鼠标拖拽 1:1 跟手并带 0.93/帧惯性，无逐张吸附。
- 悬停：只抬起鼠标所在那张侧脊，上方显示专辑名、艺人、年份与发行版/尺寸/素材状态行。
- 点击：抽出鼠标所在侧脊 → 平移到视口中央 → 以左侧为铰链从侧脊翻到正面封面 → 其余侧脊淡出 → 进入既有 Focus 鉴赏态。按 Esc 返回后恢复侧脊架。
- 状态切换：`ORIGINAL` / `RECONSTRUCTED` / `GENERATED`，保存在 `localStorage['parallel.spines.state']`，默认 `reconstructed`。
- 禁止弹窗：没有 `title` 悬停气泡、toast、alert/confirm；反馈只来自界面状态变化。

## 使用

```powershell
# 重新生成全部发行版记录与 catalog
node physical/spines/build.js

# 启动应用，进入 Collection 查看
npm start
```

在 Collection 中悬停任意侧脊可查看其发行版信息；点击任意侧脊进入 Focus。

### 补充 Original 侧脊

1. 把该发行版的侧脊平扫/正拍放入 `physical/spines/releases/<release-id>/assets/original.<png|jpg|webp>`，保留下载来源与拍摄/扫描说明。
2. 在对应 `release.json` 的 `"original"` 中填写 `"asset": "releases/<release-id>/assets/original.jpg"`，并保留 `reason` 说明。
3. 运行 `node physical/spines/build.js`，重启应用即可在 `ORIGINAL` 状态看到真实素材。

### 新增发行版

复制 `releases/jay-chou-qilixiang-tw-2004-cd-vcd/release.json` 为新的 `<release-id>/release.json`，按实际发行版填写 `albumKey`、`release` 元数据、`packaging`/`dimensions`、`reconstruction`/`generated` 与 `provenance`。`build.js` 会调用 `standards.js` 解析尺寸；没有实测依据的尺寸必须标 `estimated` 或 `unknown`，不得写成 `verified`。

## 七里香测试记录

- 发行版：台湾阿尔发版 CD + VCD（`jay-chou-qilixiang-tw-2004-cd-vcd`）
- MusicBrainz Release：`bf546753-256b-43cb-9310-e78d5b341075`（Release Group `f13d05fa-0e8d-3731-be94-2ca5cfaf5dc0`）
- 发行信息：2004-08-03 · TW · Alfa Music · CD + VCD · 10 tracks · 条码 `4716331042928` · 目录号 `AFD0429 B101007`
- 包装：`slipcase-jewel`（纸质全包滑套 + 透明宝石盒 + 白色全页 OBI）
- 侧脊尺寸：**13.0 × 146.2 mm**，状态 **ESTIMATED**（滑套深度 13 mm 为估算值；内盒 10.4 × 142 mm 为通用宝石盒 verified 参考值，非该件实测）
- `RECONSTRUCTED`：基于 7788 / BigGo 实拍确认的黑色滑套纵带与白色书法字标、CAA 正面与 MusicBrainz 发行信息重建；版式、字号、标徽位置为推定
- `GENERATED`：`clay` 主题、同色系真实比例生成
- `ORIGINAL`：不可用。未取得该发行版滑套/内盒侧脊的正拍或平扫；Cover Art Archive 仅有正面图
- 已知缺口：滑套实测尺寸、纸厚、开口方向未实测；OBI 尺寸与是否每张量产版附带未确认

其余 84 张已收藏专辑尚未逐个绑定发行版，当前按 `reference-specs.js` 或默认 Jewel Case（10.4 × 142 mm，ESTIMATED）以运行时 `GENERATED` 侧脊呈现，并在悬停信息行标记 `GENERATED`；绑定具体发行版后会自动替换为对应的 Reconstructed/Original 素材。

## 上游复用与取舍

- 复用：`packages/spine` 的八套主题、颜色/墨色推导、jewel case shell 结构、stack/row 渲染组织与单条 SVG 输出方式；`skills/cd-spine-art/scripts/assemble.py` 用于后续原版侧脊拼图。
- 调整：把固定 `slim/regular/wide` 宽度改为按真实毫米比例的数值 `thickness`；新增 `shell:false` 供纸滑套/Digipak 使用；字体改用系统字体 SVG `<text>`，不引入字体 JSON 与 opentype 运行时依赖。
- 未引入上游的 Node/TypeScript 构建链、Cloudflare Worker、外部字体二进制与任何新 npm 依赖。

## 当前限制

- 尚未提供应用内上传侧脊原版素材的界面；当前通过 `release.json` + `build.js` + 重启应用更新。
- 只完成了《七里香》一个发行版的真实绑定与验收；其余专辑需要逐一补充发行版记录。
- 侧脊渲染为矢量 SVG，无位图分辨率问题；Focus 鉴赏态仍使用既有 `collection3d` 模型与流程。