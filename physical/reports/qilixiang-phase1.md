# 《七里香》实体唱片素材与完整度报告（Phase 1）

- 艺人：周杰伦
- 生成时间：2026-12-25T11:22:02.702Z
- 数据目录：`physical-media/albums/七里香-<hash>/bundle.json`
- 完整度：**54%**，等级 **B · 部分真实素材 + 可靠核心尺寸**（`partial-real-evidence`）
- 素材证据：真实用户扫描/实拍 0 个槽位，社区扫描（CAA） 1 个，辅助照片 5 个，仅弱封面 0 个，缺失 1 个

## 1. 已绑定的具体发行版本

| 字段 | 值 |
| --- | --- |
| MusicBrainz Release | `bf546753-256b-43cb-9310-e78d5b341075`（七里香） |
| 艺人 | 周杰倫 |
| 发行日期 | 2004-08-03 |
| 地区 | TW |
| 状态 | Official |
| 条码 | 4716331042928 |
| 目录号 | AFD0429 B101007 |
| 厂牌 | Alfa Music / AFD0429 B101007 |
| 载体 / 碟数 / 曲目 | CD + VCD / 2 / 10 |
| 匹配状态 | **probable-release**（confidence=high，score=100） |
| 匹配证据 | 发行标题精确匹配；艺人精确匹配（简繁归一）；发行年份 2004；地区 TW；载体 CD + VCD；MusicBrainz 官方发行；目录号匹配 AFD0429 B101007；条码匹配 4716331042928；碟数 2 |
| Release Group | `f13d05fa-0e8d-3731-be94-2ca5cfaf5dc0`（七里香，首发 2004-08-03，group 匹配分 100） |

### 候选发行版本（按匹配分排序，前 8）

| 分数 | 日期 | 地区 | 载体 | 条码 | 目录号 | MB Release |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 2004-08-03 | TW | CD + VCD | 4716331042928 | AFD0429 B101007 | `bf546753-256b-43cb-9310-e78d5b341075` |
| 63 | 2004 | CN | CD | 9787799415932 |  | `34834c20-28cd-4087-91fb-fa365d87dee0` |
| 63 | 2004 | CN | CD | 9787799416533 |  | `5b602dc4-29d3-3859-9791-865200e14304` |
| 61 | 2008 | TW | CD + DVD | 886971811124 | 111A07-12 88697181112 | `98929127-6c4c-38d2-991c-720c69b91231` |
| 51 | 2008-01-23 | JP | CD + DVD | 4547366035711 | SICP-1684 / SICP-1685 | `87ac7a72-0842-3d54-a138-418db6f1f13a` |
| 51 | 2026-03-25 | JP | SHM-CD + DVD | 4988031858356 | UICY-16408 | `ee8447d5-660d-4091-b09f-2b1556890f9f` |
| 50 | 2020-11-06 | TW | 12" Vinyl | 0194397682816 | 111A07 / 76828 | `8fa9d9e2-3bb9-46e0-a07c-10a91a8d899e` |
| 19 | 2004-08-03 |  | CD |  |  | `08eed5d1-9f84-4fb7-b11c-380b9407a778` |

## 2. 多来源获取结果

- **Cover Art Archive（主源）**：状态 `ok-via-probe`，方式 `caa-type-probe`，发现 1 个可用部位（front），下载成功 1，失败 0。CAA 索引接口不可直连（timeout after 12000ms）；改用类型端点探测，仅能判断 front/back/booklet/medium/tray/spine 是否存在
- **Discogs（可选补充源）**：状态 `skipped`，未配置 DISCOGS_TOKEN；Discogs 仅作为可选补充源
- **公共销售 / 拍卖 / 收藏实拍（补充源）**：状态 `ok`，下载成功 7，重复跳过 0，失败 0。公共销售/拍卖/收藏实拍只作同版旁证（trust < 0.80，不视为官方或用户平扫）；不同发行版图片不得混入当前 Release
  - Thryft 商品實拍 — 正面：front，1600×1440，直连 — https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99（asset `front-8dbc0a3f6f04`）
  - Thryft 商品實拍 — 封底：back，1600×1440，直连 — https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99（asset `back-bc1fe2887e62`）
  - Thryft 商品實拍 — 歌詞本內頁跨頁：booklet，1600×1440，直连 — https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99（asset `booklet-104e72c4baae`）
  - Thryft 商品實拍 — CD 盤面：disc p.1，1600×1440，直连 — https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99（asset `disc-eeb433f4de9d`）
  - BigGo / Yahoo 拍賣實拍 — 阿爾發簽名版（透明托盤、雙碟）：tray，1400×1464，直连 — https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB%E4%B8%83%E9%87%8C%E9%A6%99（asset `tray-75522630c2d4`）
  - BigGo / Yahoo 拍賣實拍 — 附側標及外紙盒：other，1400×1549，直连 — https://biggo.com.tw/s/%E5%91%A8%E5%82%91%E5%80%AB%EF%BC%9A%E4%B8%83%E9%87%8C%E9%A6%99%20%E5%81%B4%E6%A8%99（asset `other-2d5c6fc6b1ac`）
  - 7788 收藏實拍 — 2004 阿爾發首版帶全頁側標外紙盒：other，1800×1800，直连 — https://ecywang.com/pic/%E4%B8%83%E9%87%8C%E9%A6%99%E4%B8%93%E8%BE%91%E5%86%99%E7%9C%9F/（asset `other-facacb3c4c50`）
  - **排除（不同版本/不适用，不进入当前 Release）**：淘寶 2004 台 JVR Sony 正版 CD+DVD（非環球再版） — 不同發行版：JVR/Sony 台版 CD+DVD，內頁為粉色多折頁；不是當前綁定的 Alfa Music CD+VCD 2004 版，圖片僅作版式旁證，不納入素材（https://mobile-phone.taobao.com/chanpin/0c364e5905efc0525e6f171448e09202.html）
  - **排除（不同版本/不适用，不进入当前 Release）**：haohuo 環球台版 CD+DVD+歌詞本 — 不同發行版：環球 CD+DVD 再版；不能併入當前 Release 素材（https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?origin_type=old_h5&id=3773248661769814217）
  - **排除（不同版本/不适用，不进入当前 Release）**：知音人論壇 JVR 唱片 2004 台版抓軌帖 — JVR CD+DVD 版且圖片帶論壇水印；僅作版式參考，不納入同版證據（https://www.zyrhires.com/forum.php?mod=viewthread&ordertype=1&tid=282）
  - **排除（不同版本/不适用，不进入当前 Release）**：m58 七里香各版本商品圖 — 多為帶 m58.net 水印的商品圖，且涵蓋預購版、普通版、CD+DVD 版等不同版本；僅做版式旁證，不納入同版素材（http://www.m58.net/Product/102/4678.aspx）
- **曲库封面**：已纳入但标记为 `library-cover / trust 0.25`（弱证据，不代表实体扫描） — `C:\Users\32701\AppData\Local\Temp\cz-edge-test\covers\fa963efec28fa1d3.jpg`

## 3. 七个实体部位检查

> 状态阈值：covered（可信扫描/实拍，trust ≥ 0.80，如用户扫描或 CAA 社区图像）、partial（公共销售/拍卖实拍或辅助图，待复核或非平扫，trust ≥ 0.45）、weak（仅弱封面，trust > 0）、missing。公共实拍最高 trust 0.75，因此不能把任一槽位直接算作 covered。

| 槽位 | 对应组件 | 权重 | 状态 | 最佳可信度 | 素材明细 |
| --- | --- | --- | --- | --- | --- |
| 正面（`front`） | 封面 / 盒盖 | 18 | **已覆盖（可信社区/用户扫描或实拍）** | 0.85 | front/front-0f09c8ed451e · caa-image · trust 0.85 · 1200×1200 · 197.8 KB · cover-art-archive(wsrv-proxy) · match=release-bound · 来源页 https://coverartarchive.org/release/bf546753-256b-43cb-9310-e78d5b341075/front-1200<br>front/front-8dbc0a3f6f04 · public-listing-photo · trust 0.72 · 1600×1440 · 2.09 MB · public-web(Thryft)(direct) · match=probable-release · 来源页 https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99 · 图片 https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2e488581-bbdf-4458-bdb1-b4812873f8d2.jpg_processed.png?v=1729233982&width=1600<br>front/front-8159acd6838a · library-cover · trust 0.25 · 1264×1400 · 551.7 KB · library-cover · match=unverified · 来源页 C:\Users\32701\AppData\Local\Temp\cz-edge-test\covers\fa963efec28fa1d3.jpg |
| 背面（`back`） | 封底 / 曲目页 | 14 | **部分（公共实拍/辅助图，待复核或非平扫）** | 0.72 | back/back-bc1fe2887e62 · public-listing-photo · trust 0.72 · 1600×1440 · 2.04 MB · public-web(Thryft)(direct) · match=probable-release · 来源页 https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99 · 图片 https://cdn.shopify.com/s/files/1/0110/0598/4849/files/6ff1fdaa-be3b-48e7-a5b9-772091340488.jpg_processed.png?v=1729233982&width=1600 |
| 歌词本（`booklet`） | 歌词本 / 内页 | 20 | **部分（公共实拍/辅助图，待复核或非平扫）** | 0.72 | booklet/booklet-104e72c4baae · public-listing-photo · trust 0.72 · 1600×1440 · 1.78 MB · public-web(Thryft)(direct) · match=probable-release · 来源页 https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99 · 图片 https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2f8935fe-3e3e-4f79-860d-3f006970fb67.jpg_processed.png?v=1729233982&width=1600 |
| CD 盘面（`disc`） | 光盘印刷面 | 16 | **部分（公共实拍/辅助图，待复核或非平扫）** | 0.75 | disc/disc-eeb433f4de9d · public-listing-photo · trust 0.75 · 1600×1440 · 999.5 KB · public-web(Thryft)(direct) · match=catalog-match · 来源页 https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99 · 图片 https://cdn.shopify.com/s/files/1/0110/0598/4849/files/7e210372-d3dd-4724-a3ba-1e92128f4fac.jpg_processed.png?v=1729233981&width=1600 |
| 内托盘（`tray`） | 托盘 / 盘扣 | 10 | **部分（公共实拍/辅助图，待复核或非平扫）** | 0.66 | tray/tray-75522630c2d4 · public-auction-photo · trust 0.66 · 1400×1464 · 759.0 KB · public-web(BigGo（Yahoo 拍賣聚合）)(direct) · match=probable-release · 来源页 https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB%E4%B8%83%E9%87%8C%E9%A6%99 · 图片 https://aka.doubaocdn.com/l/d5EFD0zMkE |
| 侧脊（`spine`） | 侧脊 / 书脊 | 10 | **缺失** | 0.00 | — |
| 其他印刷品（`other`） | 侧标 / OBI / 贴纸 / 海报 / 回函 | 12 | **部分（公共实拍/辅助图，待复核或非平扫）** | 0.68 | other/other-facacb3c4c50 · public-auction-photo · trust 0.68 · 1800×1800 · 392.5 KB · public-web(7788 收藏（經 ecywang 圖庫聚合）)(direct) · match=probable-release · 来源页 https://ecywang.com/pic/%E4%B8%83%E9%87%8C%E9%A6%99%E4%B8%93%E8%BE%91%E5%86%99%E7%9C%9F/ · 图片 https://pic13.997788.com/_pic_auction/00/08/30/86/8308605.jpg<br>other/other-2d5c6fc6b1ac · public-auction-photo · trust 0.66 · 1400×1549 · 664.0 KB · public-web(BigGo（Yahoo 拍賣聚合）)(direct) · match=probable-release · 来源页 https://biggo.com.tw/s/%E5%91%A8%E5%82%91%E5%80%AB%EF%BC%9A%E4%B8%83%E9%87%8C%E9%A6%99%20%E5%81%B4%E6%A8%99 · 图片 https://aka.doubaocdn.com/l/ebvx5BL0Bf |

**已入库唯一素材文件数**：9（按 sha256 去重，位于该专辑 bundle 目录下的 `assets/`；重复内容不会重复入库或计数）

| 素材 ID | 槽位 | 文件 | 尺寸 | 字节 | sha256 前 12 位 | 来源页 / 图片 | 下载方式 | 匹配 | needsReview |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `front-0f09c8ed451e` | front | `assets/front/0f09c8ed451e645b.jpg` | 1200×1200 | 202541 | `0f09c8ed451e` | cover-art-archive：https://coverartarchive.org/release/bf546753-256b-43cb-9310-e78d5b341075/front-1200 | wsrv-proxy | release-bound | 否 |
| `front-8dbc0a3f6f04` | front | `assets/front/8dbc0a3f6f04fd82.png` | 1600×1440 | 2193970 | `8dbc0a3f6f04` | Thryft：https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99<br>https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2e488581-bbdf-4458-bdb1-b4812873f8d2.jpg_processed.png?v=1729233982&width=1600 | direct | probable-release | 是 |
| `back-bc1fe2887e62` | back | `assets/back/bc1fe2887e625488.png` | 1600×1440 | 2140565 | `bc1fe2887e62` | Thryft：https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99<br>https://cdn.shopify.com/s/files/1/0110/0598/4849/files/6ff1fdaa-be3b-48e7-a5b9-772091340488.jpg_processed.png?v=1729233982&width=1600 | direct | probable-release | 是 |
| `booklet-104e72c4baae` | booklet | `assets/booklet/104e72c4baae9211.png` | 1600×1440 | 1866535 | `104e72c4baae` | Thryft：https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99<br>https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2f8935fe-3e3e-4f79-860d-3f006970fb67.jpg_processed.png?v=1729233982&width=1600 | direct | probable-release | 是 |
| `disc-eeb433f4de9d` | disc p.1 | `assets/disc/eeb433f4de9d7b1f.png` | 1600×1440 | 1023490 | `eeb433f4de9d` | Thryft：https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99<br>https://cdn.shopify.com/s/files/1/0110/0598/4849/files/7e210372-d3dd-4724-a3ba-1e92128f4fac.jpg_processed.png?v=1729233981&width=1600 | direct | catalog-match | 是 |
| `tray-75522630c2d4` | tray | `assets/tray/75522630c2d45d1f.jpg` | 1400×1464 | 777264 | `75522630c2d4` | BigGo（Yahoo 拍賣聚合）：https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB%E4%B8%83%E9%87%8C%E9%A6%99<br>https://aka.doubaocdn.com/l/d5EFD0zMkE | direct | probable-release | 是 |
| `other-2d5c6fc6b1ac` | other | `assets/other/2d5c6fc6b1acfddb.jpg` | 1400×1549 | 679980 | `2d5c6fc6b1ac` | BigGo（Yahoo 拍賣聚合）：https://biggo.com.tw/s/%E5%91%A8%E5%82%91%E5%80%AB%EF%BC%9A%E4%B8%83%E9%87%8C%E9%A6%99%20%E5%81%B4%E6%A8%99<br>https://aka.doubaocdn.com/l/ebvx5BL0Bf | direct | probable-release | 是 |
| `other-facacb3c4c50` | other | `assets/other/facacb3c4c501221.jpg` | 1800×1800 | 401946 | `facacb3c4c50` | 7788 收藏（經 ecywang 圖庫聚合）：https://ecywang.com/pic/%E4%B8%83%E9%87%8C%E9%A6%99%E4%B8%93%E8%BE%91%E5%86%99%E7%9C%9F/<br>https://pic13.997788.com/_pic_auction/00/08/30/86/8308605.jpg | direct | probable-release | 是 |
| `front-8159acd6838a` | front | `assets/front/8159acd6838a238e.jpg` | 1264×1400 | 564946 | `8159acd6838a` | library-cover：C:\Users\32701\AppData\Local\Temp\cz-edge-test\covers\fa963efec28fa1d3.jpg | — | unverified | 是 |

## 4. 独立实体组件结构（不套用统一包装模型）

- 包装类型：**纸滑套 + 内装透明宝石盒 + 白色侧标/OBI（公共实拍佐证）**（`slipcase-jewel-obi`，evidence=`public-photo-evidence`）
- 说明：Thryft 同版销售实拍、BigGo「附側標及外紙盒」拍賣照、7788「2004 阿爾發首版帶全頁側標外紙盒」收藏照均显示外层纸滑套与标准透明宝石盒；其中多张可见白色直幅侧标（OBI）。这些是商品/收藏实拍而非平扫，滑套与盒体尺寸仍未实测。

| 组件 | 类型 | 尺寸（状态） | 证据等级 | 置信度 | 说明 |
| --- | --- | --- | --- | --- | --- |
| 外层纸质滑套（`slipcase`） | slipcase | 12.9 × 14.62 × 1.3 cm（宽×高×深）【estimated】<br>没有官方或实测尺寸；纸厚、覆膜/烫印工艺未知。BigGo「阿爾發簽名版」拍賣照頂部可見左側半圓缺口，但僅為外觀旁證 | `estimate + public-photo-presence` | 0.5 | 公共拍賣/收藏照可確認紙滑套存在、正背面印有專輯封面與封底圖；開口方向、紙厚與精確尺寸仍待實物量測，不將估算說成實測。 |
| 内装透明标准 CD 宝石盒（`jewel-case`） | jewel-case | 14.2 × 12.5 × 1.04 cm（宽×高×深）【verified】<br>宽 142mm × 高 125mm × 厚 10.4mm；盒脊厚度受内页/托盘影响，未单独测量本实物 | `standard-reference + public-photo` | 0.9 | BigGo 与 7788 公共实拍显示为透明宝石盒、透明托盘（非黑色托盘）；盒壳实际厚度与盒盖内侧有无印刷/贴纸仍需实物复核。 |
| 内托盘（`tray`） | tray | 12.5 × 14.2 × 0.6 cm（宽×高×深）【estimated】<br>未取得单件平拍或实测；仅从公共实拍确认其为透明托盘、下方透出印刷底图，盘扣/中轴结构与具体厚度待确认 | `public-photo + estimate` | 0.55 | BigGo「阿爾發簽名版」拍賣合照與 7788 阿爾發首版收藏照可見透明托盤與中軸，托盤下透出印刷底圖；舊檔案「黑色托盤」假設作廢。普通量產版托盤結構仍需實物或單件平拍確認。 |
| CD 盘面（第一碟）（`disc-1`） | disc | Ø 12 cm × 厚 0.12 cm（孔 Ø 1.5 cm）【verified】<br>盘面印刷依据公开实拍描述，非本实物逐件测量 | `standard-reference + public-photo` | 0.85 | Thryft 销售页同版 CD 盘面实拍（1600×1440）清晰印有目录号 AFD0429 B101007、Alfa Music 版权行与 CD 标识；盘面有使用划痕，属公共商品实拍而非官方平扫。 |
| 第二碟（VCD）（`disc-2`） | disc | Ø 12 cm × 厚 0.12 cm（孔 Ø 1.5 cm）【verified】<br>公共实拍显示第二碟为 VCD（盘面印 VCD 字样），与 MusicBrainz 载体 CD+VCD 一致；厚度按标准光盘参考 | `public-photo + standard-reference` | 0.65 | BigGo「阿爾發簽名版」合照右盤與 7788 首版收藏照可見第二碟；盤面完整平掃仍缺，不能只憑合照聲稱已取得第二碟平扫。 |
| 歌词本 / 内页（`booklet`） | booklet | 12 × 12 × ? cm（宽×高×深）【estimated】<br>页数、折页形式（骑马钉/折页/经折页长条）、纸张和印刷工艺未取得真实资料 | `estimate + public-photo` | 0.55 | 公共实拍已见两类页面：Thryft 展开跨页（军官与黑色轿车）和 7788 首版实拍中的歌词本封面（车内军装照）；仅局部页面，頁碼未知，整本逐页平扫仍缺。 |
| 侧脊印刷信息（`spine-print`） | spine-print | 未知（未知结构）<br>尚无侧脊平扫/正拍；外层滑套侧脊与内盒书脊的印刷均未确认 | `metadata-only` | 0.15 | 公共实拍能看到白色 OBI 側標的正面與封底，但沒有滑套側脊/內盒書脊邊視圖；不生成文字或色帶。 |
| 侧标 / OBI（白色全页侧标）（`obi`） | obi | 未知（未知结构）<br>公共实拍可见白色直幅侧标（印「周杰倫 七里香 Jay」与红白 VCD 宣传字样），但无精确尺寸、折法或贴附方式资料 | `public-photo-evidence` | 0.6 | BigGo「附側標及外紙盒」實拍與 7788「阿爾發首版帶全頁側標外紙盒」收藏照可證實 2004 阿爾發首版存在白色 OBI；是否所有量產版均附、以及精確尺寸待實物確認。 |

- 可靠尺寸（verified）：jewel-case、disc-1、disc-2
- 估算尺寸（estimated，禁止当作实测）：slipcase、tray、booklet
- 未知尺寸（unknown）：spine-print、obi
- 已知部分组件：jewel-case、disc-1、disc-2、obi
- 估算结构组件：slipcase、tray、booklet
- 未知结构组件：spine-print

> 说明：标准宝石盒（142×125×10.4mm）与 120mm CD 属 CD 通用工业规格，只算“可靠尺寸参考”，不是对这张台版实物的逐件实测；滑套 12.9×14.62×1.3cm 与歌词本 12×12cm 均为估算。

## 5. 缺失项与完整度

完整度评分：**54%**（1/7 槽位 covered，6/7 槽位有任意素材），等级 **B · 部分真实素材 + 可靠核心尺寸**（`partial-real-evidence`）。

| 槽位 | 状态 | 必需 | 原因 | 建议补充方式 |
| --- | --- | --- | --- | --- |
| 背面（`back`） | partial | 是 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 |
| 歌词本（`booklet`） | partial | 是 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 |
| CD 盘面（`disc`） | partial | 是 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 |
| 内托盘（`tray`） | partial | 否 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 |
| 侧脊（`spine`） | missing | 否 | 尚未获取该部位的图片/扫描 | 上传盒体侧脊平扫/平拍，保持文字水平或垂直正向 |
| 其他印刷品（`other`） | partial | 否 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 |

待人工复核素材：`front-8dbc0a3f6f04`、`back-bc1fe2887e62`、`booklet-104e72c4baae`、`disc-eeb433f4de9d`、`tray-75522630c2d4`、`other-2d5c6fc6b1ac`、`other-facacb3c4c50`、`front-8159acd6838a`（公共销售/拍卖实拍、历史参考图或曲库封面；均非官方/用户平扫）。

## 6. 下一步方案

### 6.1 手动上传补充队列

| 优先级 | 槽位 | 当前状态 | 动作 | 原因 |
| --- | --- | --- | --- | --- |
| P0 | 背面（`back`） | partial | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 |
| P0 | 歌词本（`booklet`） | partial | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 |
| P0 | CD 盘面（`disc`） | partial | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 |
| P1 | 侧脊（`spine`） | missing | 上传盒体侧脊平扫/平拍，保持文字水平或垂直正向 | 尚未获取该部位的图片/扫描 |
| P2 | 内托盘（`tray`） | partial | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 |
| P2 | 其他印刷品（`other`） | partial | 补充用户原始平扫/实拍；若已有图请确认是否同一发行版本，必要时重新裁切/更正分类 | 已有公共销售/拍卖实拍、辅助图或历史参考图，但非官方/用户平扫（或来源仍待复核），未达到可信扫描标准 |

手动上传用法：用户上传文件后调用 `store.importManualUpload({ albumKey, releaseMbId, filePath, slot, page, note })`，文件会被复制到 `physical-media/albums/<album>/assets/<slot>/`，自动记录 sha256、宽高、来源、`match=confirmed-by-user`、trust（明确槽位 0.95 / 自动推断 0.75），并重新计算完整度。

### 6.2 Phase 2 计划

**2A · 按已收集的真实素材重建独立的实体组件模型**

- 前置条件：按 queue 补齐 P0/P1 平扫或实拍；每一份上传素材与当前 Release 绑定
- 只对有实测尺寸+真实照片的组件出细节模型（滑套、盒壳、托盘、盘面、歌词本逐件独立建模）
- 资料不足的组件保持“已知部分还原”，不补齐猜测细节、不用标准盒一套通吃
- 所有未知尺寸继续显式标记 estimated / unknown，模型字段保留尺寸 provenance

**2B · 素材—组件映射与校验**

- 前置条件：Phase 1 bundle.json 中存在真实素材
- 把 front/back/tray/disc/spine 的像素证据绑定到对应 3D 组件贴图与几何
- 为每个组件输出“证据来源/可信度/尺寸状态”的可见数据（只在内部审计与交付说明中体现，不做弹窗式引导）

**2C · 在素材与建模通过验证后，再接入 Collection 展示层**

- 前置条件：至少一套发行版本达到 partial-real-evidence 及以上，并完成组件级验收
- 按组件类型注册独立装配器，而不是单一通用包装模型
- 先离线生成校验图，再回到展馆/鉴赏态接入；素材不足的专辑不伪造 3D 细节

## 7. 限制与注意

1. 第一阶段没有制作或修改任何最终 3D 展示界面，也没有把估算尺寸写进模型当作实测。
2. CAA 在本网络环境下索引接口（307 → archive.org）不可直连，实际通过 CAA 图片类型端点探测并用 wsrv 图片代理下载；七里香台版 CAA 当前只有 `front`。back/booklet/disc/tray/other 的补充来自公开销售、拍卖与收藏实拍，它们不是官方平扫、也不是用户原始扫描，trust 最高 0.75，所以只计 `partial`，并全部标记 `needsReview`。
3. 现有公共照片存在局限：Thryft 为白底商品处理图；BigGo/Yahoo 与 7788 多为多件拼图、带水印或带签名/宣传品，不能直接当单件贴图；侧脊仍无正拍，歌词本只有局部页面，第二碟 VCD 未单独平扫。
4. 已主动排除不同发行版素材（淘宝 JVR/Sony CD+DVD、haohuo 环球 CD+DVD、知音人 JVR 抓轨帖、m58 多版本水印图），不把它们混入当前 Alfa Music 2004 CD+VCD Release。
5. Discogs 未配置 token 时记录为 skipped；后续如提供 `DISCOGS_TOKEN` 可重新运行补充搜索，但 Discogs 图片仍只按低可信补充素材处理，除非人工确认为同一版本实拍。
6. 发行版本匹配由 MusicBrainz 候选打分得出；用户可以指定其他 release mbid 重新绑定；公共实拍的逐张归属也可人工复核或替换为用户自扫。
