# 实体唱片数字化系统（Phase 1）

> 本阶段只做**素材收集、分类、发行版本匹配、来源/可信度记录、人工上传补充、完整度检测**；不制作、不修改最终 3D 展示界面。  
> 所有素材必须绑定具体 MusicBrainz Release；未知尺寸一律标记为 `estimated` / `unknown`，不冒充实测数据，不虚构实体细节。

## 1. 目录与模块

```
physical/
├─ constants.js             槽位、权重、trust、尺寸状态、等级常量
├─ util.js                  文本归一化(OpenCC)、fetch、sha、图片尺寸解析、原子写
├─ matcher.js               Release Group / Release 匹配打分
├─ classifier.js            图片 → 物理部位分类（显式槽位 > 来源类型 > 文件名启发式）
├─ completeness.js          7 槽位完整度 + 证据分层 + 缺口 + tier
├─ store.js                 bundle 持久化、素材去重落盘、人工上传导入
├─ collector.js             主编排：MusicBrainz → CAA → Discogs(可选) → 公共实拍补充 → 现有素材审计 → 完整度
├─ report.js                Markdown 报告生成
├─ cli.js                   命令行：collect / upload / summarize
├─ profiles/qilixiang.js    周杰伦《七里香》测试档案（hints、组件/尺寸证据等级、人工核验的公共实拍清单）
├─ providers/
│  ├─ musicbrainz.js        MB Release Group/Release 查询（1 req/s 节流 + 503 长退避）
│  ├─ coverart.js           CAA JSON / 类型端点探测 + wsrv 图片代理下载
│  ├─ publicweb.js          公共销售/拍卖/收藏实拍补充源（逐张写明槽位/来源页/匹配理由/needsReview；排除不同版本）
│  └─ discogs.js            Discogs 补充源（需 DISCOGS_TOKEN；否则 skipped）
└─ reports/                 《七里香》本地产出的 Phase 1 报告
```

## 2. 素材槽位与完整度规则

| 槽位 | 对应实体部位 | 权重 | 必需 |
| --- | --- | --- | --- |
| `front` | 封面 / 盒盖 | 18 | 是 |
| `back` | 封底 / 曲目页 | 14 | 是 |
| `booklet` | 歌词本 / 内页 | 20 | 是 |
| `disc` | CD 盘面（可多页/多碟，`page` 区分） | 16 | 是 |
| `tray` | 内托盘 / 盘扣 | 10 | 否 |
| `spine` | 侧脊 / 书脊 | 10 | 否 |
| `other` | 侧标 / OBI / 贴纸 / 海报 / 回函 | 12 | 否 |

单槽状态：`covered`（trust ≥ 0.80）、`partial`（trust ≥ 0.45）、`weak`（trust > 0）、`missing`（无素材）。  
覆盖率按权重计算：covered=1、partial=0.5、weak=0.25、missing=0；同一文件按 sha256 去重。

| trust | 素材类型 | 含义 |
| --- | --- | --- |
| 0.98 | `user-scan` | 用户明确指定槽位上传的原始平扫/实拍 |
| 0.95 | `user-upload`（明确槽位） | 用户手动上传并明确选择部位 |
| 0.85 | `caa-image` | Cover Art Archive 挂载在该 Release 上的社区图像 |
| 0.72 | `public-listing-photo` | 公共唱片销售平台实拍（同版旁证，非平扫，`needsReview`） |
| 0.66 | `public-auction-photo` | 公共拍卖/收藏实拍（同版旁证，常为多件拼图，`needsReview`） |
| 0.55 | `discogs-image` | Discogs 商品图/辅证（当前未自动下载，仅列候选） |
| 0.50 | `web-reference` | 历史网络参考图（待复核，非逐像素对应） |
| 0.25 | `library-cover` | 曲库封面缓存，只证明封面设计，不是实体扫描 |
| 0.15 | `derived` | 程序派生/裁切 |

> 公共实拍即使内容清晰，trust 也低于 `covered` 的 0.80 阈值，只计 `partial` 并全部 `needsReview`；只有 CAA 社区图像 / 用户上传或扫描能触发 `covered`。`profile.webSources.excluded` 记录已确认属于其他发行版的图片（如 JVR CD+DVD、环球再版），不会入库。

完整度等级：`scan-complete`（A）→ `partial-real-evidence`（B）→ `estimated-structure`（C）→ `metadata-only`（D）。

尺寸状态：`verified`（可靠尺寸：标准规格/实测）、`estimated`（估算，仅作参考）、`unknown`（未知）。标准宝石盒 142×125×10.4mm、CD Ø120mm 只算通用工业规格参考，不是对单件实物的逐件实测；滑套、歌词本当前是估算。

## 3. 数据落盘

```
<DATA_DIR>/physical-media/
├─ albums/<专辑>-<hash8>/
│  ├─ bundle.json
│  └─ assets/<slot>/<sha256前16位>.<ext>
└─ reports/qilixiang-phase1.{md,json}
```

`bundle.json` 主要字段：`release`（具体 MB 发行版）、`match`（分数/置信度/证据/候选）、`providerLog`（各来源状态与原因）、`components[]`（独立实体组件 + 尺寸状态 + 证据等级）、`assets[]`（槽位、文件、宽高、sha256、来源、trust、匹配状态、needsReview）、`completeness`、`missing`、`nextPlan`、`collectionLog`。

## 4. 用法

在 `parallel` 目录下：

```powershell
# 收集并绑定《七里香》（会同时拉取档案 webSources 里的公共实拍；--skip-refs 跳过旧本地 refs 审计）
node physical\cli.js collect qilixiang --data "$env:TEMP\cz-physical-test-online" --skip-refs --cover "$env:TEMP\cz-edge-test\covers\fa963efec28fa1d3.jpg"

# 手动上传补充（示例：歌词本第 1 页，明确槽位）
node physical\cli.js upload qilixiang --data "$env:TEMP\cz-physical-test" --file <路径> --slot booklet --page 1 --note "自扫"

# 重新排版/输出总结
node physical\cli.js summarize qilixiang --data "$env:TEMP\cz-physical-test"
```

可选环境变量：`DISCOGS_TOKEN`（Discogs 补充源 token）、`PHYSICAL_MEDIA_UA`（自定义 User-Agent）。  
Node API：

```js
const { collector, store } = require('./physical');
const bundle = await collector.collectAlbum({ artist: '周杰伦', album: '七里香', profile: require('./physical/profiles/qilixiang'), dataDir, projectRoot });
const st = store.createStore(path.join(dataDir, 'physical-media'));
const { asset, duplicate } = st.importManualUpload({ albumKey: { artist: '周杰伦', album: '七里香' }, releaseMbId: bundle.release.mbid, filePath, slot: 'booklet', page: 1, note: '用户自扫' });
```

人工上传规则：若指定 `releaseMbId` 与当前 bundle 已绑定版本不一致会直接拒绝；显式指定槽位记 `user-scan / trust 0.95 / match=confirmed-by-user`；未指定槽位则用文件名启发式归位（`user-upload / trust 0.75`，低置信度标记 `needsReview`）；同 sha256 文件不会重复入库；上传后自动重算完整度。

## 5. 《七里香》Phase 1 实测结果（2026-12-25）

- **绑定 Release**：MusicBrainz `bf546753-256b-43cb-9310-e78d5b341075`（2004-08-03 / TW / Official / CD + VCD / 2 discs / 10 tracks，条码 `4716331042928`，目录号 `AFD0429 B101007`，Alfa Music），匹配置信度 `high`（100）。
- **Release Group**：`f13d05fa-0e8d-3731-be94-2ca5cfaf5dc0`（七里香 / 周杰倫 / 2004-08-03）。
- **CAA**：当前网络直连 CAA 索引会跳转 archive.org 并失败；改用类型端点探测 + wsrv 代理下载。**该 Release 当前只有 `front`**，实际下载 1 张 1200×1200 JPEG（经代理转码），`back/booklet/medium/tray/spine` 均不存在；未冒称官方扫描。
- **Discogs**：未配置 `DISCOGS_TOKEN` → `skipped`。
- **公共实拍补充（`public-web`，人工逐张核验）**：成功下载 7 张、失败 0、重复 0；4 个不同版本来源（淘宝 JVR CD+DVD、haohuo 环球 CD+DVD、知音人 JVR 帖、m58 多版本水印图）已排除，不进入当前 Release。新增素材：
  - `front`：Thryft 商品正面（1600×1440，带 Parental Advisory 贴纸，trust 0.72）
  - `back`：Thryft 封底（1600×1440，trust 0.72）
  - `booklet`：Thryft 展开跨页（1600×1440，页码未知，trust 0.72）
  - `disc` p.1：Thryft CD 盘面（1600×1440，印有目录号 `AFD0429 B101007`，match=catalog-match，trust 0.75）
  - `tray`：BigGo / Yahoo 拍卖「阿爾發簽名版」合照（透明托盘＋双碟，trust 0.66）
  - `other`：BigGo「附側標及外紙盒」实拍（白色 OBI，trust 0.66）＋ 7788「阿爾發首版全頁側標外紙盒」收藏拼图（1800×1800，trust 0.68）
- **现有本地素材审计**：本轮以 `--skip-refs` 采集，旧 `renderer/collection3d/refs/qilixiang-*.jpg` 未混入；曲库封面作为 `library-cover / trust 0.25 / unverified` 纳入（不参与覆盖判定）。
- **完整度**：**54%**，等级 **B**（`partial-real-evidence`）；covered 1/7（仅 front，CAA 社区图像），partial 5/7（back、booklet、disc、tray、other 均有公共实拍/拼图旁证），missing 1/7（仅 spine）；真实用户扫描 0。9 个唯一素材文件（1 CAA + 7 公共实拍 + 1 曲库封面）。
- **组件与尺寸更新**：可靠尺寸为标准宝石盒 `jewel-case`、标准光盘 `disc-1`、`disc-2`（公共实拍确认是 VCD，非 DVD）；`slipcase`、`tray`、`booklet` 为估算（托盘改用透明托盘＋背面印刷底图，旧「黑色托盘」假设作废）；`obi` 存在性已由公共实拍确认但尺寸未知；`spine-print` 仍为未知结构。歌词本/托盘/滑套/OBI 尺寸仍未实测。

## 6. 下一步（Phase 2）

1. **补齐剩余关键缺口**：当前唯一 missing 是侧脊正拍/平扫；其次需要歌词本整本逐页平扫、第二碟 VCD 单件盘面、托盘/滑套/歌词本/OBI 的实测尺寸。用户自扫或明确槽位的上传可把 back/booklet/disc/tray/other 从 partial 提升为 covered（trust 0.95–0.98）。
2. **2A 独立组件建模**：只对有实测尺寸 + 真实照片的组件做细节模型，组件独立装配（纸滑套、透明宝石盒、透明托盘、CD/VCD、歌词本、OBI），不套统一包装模型；未知尺寸保留 estimated/unknown 与来源 provenance。
3. **2B 素材—组件映射校验**：把 front/back/booklet/disc/tray/other 的实拍绑定到对应组件贴图/几何，并校验比例与像素尺寸；Thryft 白底商品图≠平扫，BigGo/7788 拼图带水印/宣传品，不能直接当单件贴图。
4. **2C 展示层接入**：至少一套发行版本达到 partial-real-evidence 及以上且完成组件级验收后，再注册到 Collection 展示层；不在素材不足时用程序化细节冒充真实。

详见 `reports/qilixiang-phase1.md`。