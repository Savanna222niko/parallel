'use strict';

/*
 * 周杰伦《七里香》测试档案（Phase 1）
 * hints 只用于在 MusicBrainz 候选发行中挑选目标版本，不能当作已获取素材。
 * 尺寸按来源状态拆分：标准宝石盒 / 120mm 光盘属通用工业规格（可靠尺寸参考）；
 * 滑套、托盤、歌词本属估算；其余未知。任何一项都不冒充该实物的逐件实测。
 *
 * webSources：从公开销售/拍卖/收藏页逐张人工核验后整理的同版实拍候选。
 * 它们不是官方平扫或用户扫描，统一标记 needsReview，trust < 0.80；
 * 确认属于其他发行版的图片放在 excluded，不进入当前 Release 素材。
 */
const THRYFT_PAGE = 'https://thryft.asia/products/%E4%B8%83%E9%87%8C%E9%A6%99';
const BIGGO_OBI_PAGE = 'https://biggo.com.tw/s/%E5%91%A8%E5%82%91%E5%80%AB%EF%BC%9A%E4%B8%83%E9%87%8C%E9%A6%99%20%E5%81%B4%E6%A8%99';
const BIGGO_SIGNED_PAGE = 'https://biggo.com.tw/s/%E5%91%A8%E6%9D%B0%E5%80%AB%E4%B8%83%E9%87%8C%E9%A6%99';
const ECYWANG_PAGE = 'https://ecywang.com/pic/%E4%B8%83%E9%87%8C%E9%A6%99%E4%B8%93%E8%BE%91%E5%86%99%E7%9C%9F/';

module.exports = {
  albumKey: { artist: '周杰伦', album: '七里香' },
  hints: {
    year: 2004,
    country: 'TW',
    format: 'CD',
    discCount: 2,
    catalogNumber: 'AFD0429 B101007',
    barcode: '4716331042928',
    label: 'Alfa Music',
    note: '目标版本：2004-08-03 台湾发行、Alfa Music、CD + VCD（2 discs）标准版'
  },
  packaging: {
    type: 'slipcase-jewel-obi',
    label: '纸滑套 + 内装透明宝石盒 + 白色侧标/OBI（公共实拍佐证）',
    evidence: 'public-photo-evidence',
    note: 'Thryft 同版销售实拍、BigGo「附側標及外紙盒」拍賣照、7788「2004 阿爾發首版帶全頁側標外紙盒」收藏照均显示外层纸滑套与标准透明宝石盒；其中多张可见白色直幅侧标（OBI）。这些是商品/收藏实拍而非平扫，滑套与盒体尺寸仍未实测。'
  },
  components: [
    {
      id: 'slipcase',
      kind: 'slipcase',
      name: '外层纸质滑套',
      material: '印刷卡纸',
      dimensions: {
        widthCm: 12.9,
        heightCm: 14.62,
        depthCm: 1.3,
        status: 'estimated',
        source: '历史资料估算（包裹标准宝石盒的余量假设）',
        note: '没有官方或实测尺寸；纸厚、覆膜/烫印工艺未知。BigGo「阿爾發簽名版」拍賣照頂部可見左側半圓缺口，但僅為外觀旁證'
      },
      evidence: 'estimate + public-photo-presence',
      confidence: 0.5,
      notes: '公共拍賣/收藏照可確認紙滑套存在、正背面印有專輯封面與封底圖；開口方向、紙厚與精確尺寸仍待實物量測，不將估算說成實測。'
    },
    {
      id: 'jewel-case',
      kind: 'jewel-case',
      name: '内装透明标准 CD 宝石盒',
      material: '透明聚苯乙烯盒壳（透明托盘）',
      dimensions: {
        widthCm: 14.2,
        heightCm: 12.5,
        depthCm: 1.04,
        status: 'verified',
        source: 'CD 标准宝石盒通用工业规格（非本专辑单件实测）',
        note: '宽 142mm × 高 125mm × 厚 10.4mm；盒脊厚度受内页/托盘影响，未单独测量本实物'
      },
      evidence: 'standard-reference + public-photo',
      confidence: 0.9,
      notes: 'BigGo 与 7788 公共实拍显示为透明宝石盒、透明托盘（非黑色托盘）；盒壳实际厚度与盒盖内侧有无印刷/贴纸仍需实物复核。'
    },
    {
      id: 'tray',
      kind: 'tray',
      name: '内托盘',
      material: '透明塑料托盘（托盤下透出背面印刷圖）',
      dimensions: {
        widthCm: 12.5,
        heightCm: 14.2,
        depthCm: 0.6,
        status: 'estimated',
        source: '按标准宝石盒内托盘估算（非本实物实测）',
        note: '未取得单件平拍或实测；仅从公共实拍确认其为透明托盘、下方透出印刷底图，盘扣/中轴结构与具体厚度待确认'
      },
      evidence: 'public-photo + estimate',
      confidence: 0.55,
      notes: 'BigGo「阿爾發簽名版」拍賣合照與 7788 阿爾發首版收藏照可見透明托盤與中軸，托盤下透出印刷底圖；舊檔案「黑色托盤」假設作廢。普通量產版托盤結構仍需實物或單件平拍確認。'
    },
    {
      id: 'disc-1',
      kind: 'disc',
      name: 'CD 盘面（第一碟）',
      material: '标准 CD（银白印刷盘面）',
      dimensions: {
        diameterCm: 12.0,
        thicknessCm: 0.12,
        holeDiameterCm: 1.5,
        status: 'verified',
        source: 'CD 标准规格',
        note: '盘面印刷依据公开实拍描述，非本实物逐件测量'
      },
      evidence: 'standard-reference + public-photo',
      confidence: 0.85,
      notes: 'Thryft 销售页同版 CD 盘面实拍（1600×1440）清晰印有目录号 AFD0429 B101007、Alfa Music 版权行与 CD 标识；盘面有使用划痕，属公共商品实拍而非官方平扫。'
    },
    {
      id: 'disc-2',
      kind: 'disc',
      name: '第二碟（VCD）',
      material: '标准 VCD 光盘（白色印刷盘面，强光下可见彩虹反光）',
      dimensions: {
        diameterCm: 12.0,
        thicknessCm: 0.12,
        holeDiameterCm: 1.5,
        status: 'verified',
        source: 'VCD 标准 12 cm 规格（非本实物逐件实测）',
        note: '公共实拍显示第二碟为 VCD（盘面印 VCD 字样），与 MusicBrainz 载体 CD+VCD 一致；厚度按标准光盘参考'
      },
      evidence: 'public-photo + standard-reference',
      confidence: 0.65,
      notes: 'BigGo「阿爾發簽名版」合照右盤與 7788 首版收藏照可見第二碟；盤面完整平掃仍缺，不能只憑合照聲稱已取得第二碟平扫。'
    },
    {
      id: 'booklet',
      kind: 'booklet',
      name: '歌词本 / 内页',
      material: '印刷纸',
      dimensions: {
        widthCm: 12.0,
        heightCm: 12.0,
        status: 'estimated',
        source: '通用 CD 歌词本尺寸估算（闭合态约 120mm 方形）',
        note: '页数、折页形式（骑马钉/折页/经折页长条）、纸张和印刷工艺未取得真实资料'
      },
      evidence: 'estimate + public-photo',
      confidence: 0.55,
      notes: '公共实拍已见两类页面：Thryft 展开跨页（军官与黑色轿车）和 7788 首版实拍中的歌词本封面（车内军装照）；仅局部页面，頁碼未知，整本逐页平扫仍缺。'
    },
    {
      id: 'spine-print',
      kind: 'spine-print',
      name: '侧脊印刷信息',
      material: '印刷',
      dimensions: {
        value: null,
        status: 'unknown',
        source: '',
        note: '尚无侧脊平扫/正拍；外层滑套侧脊与内盒书脊的印刷均未确认'
      },
      evidence: 'metadata-only',
      confidence: 0.15,
      notes: '公共实拍能看到白色 OBI 側標的正面與封底，但沒有滑套側脊/內盒書脊邊視圖；不生成文字或色帶。'
    },
    {
      id: 'obi',
      kind: 'obi',
      name: '侧标 / OBI（白色全页侧标）',
      material: '白色印刷纸质侧标',
      dimensions: {
        value: null,
        status: 'unknown',
        source: '',
        note: '公共实拍可见白色直幅侧标（印「周杰倫 七里香 Jay」与红白 VCD 宣传字样），但无精确尺寸、折法或贴附方式资料'
      },
      evidence: 'public-photo-evidence',
      confidence: 0.6,
      notes: 'BigGo「附側標及外紙盒」實拍與 7788「阿爾發首版帶全頁側標外紙盒」收藏照可證實 2004 阿爾發首版存在白色 OBI；是否所有量產版均附、以及精確尺寸待實物確認。'
    }
  ],
  webSources: {
    items: [
      {
        id: 'thryft-front',
        title: 'Thryft 商品實拍 — 正面',
        slot: 'front',
        page: null,
        url: 'https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2e488581-bbdf-4458-bdb1-b4812873f8d2.jpg_processed.png?v=1729233982&width=1600',
        fallbackUrls: ['https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2e488581-bbdf-4458-bdb1-b4812873f8d2.jpg_processed.png?v=1729233982&width=900'],
        sourcePage: THRYFT_PAGE,
        platform: 'Thryft',
        sourceTitle: '七里香 by Jay Chou（Alfa Music / 2004 / Taiwan）',
        kind: 'public-listing-photo',
        trust: 0.72,
        matchStatus: 'probable-release',
        matchConfidence: 0.8,
        matchNote: '同一销售页图组中的盘面实拍印有目录号 AFD0429 B101007，与目标 Release 目录号一致；属同版销售实拍，非官方平扫',
        note: '公共销售平台正面实拍（1600×1440），左下带 Parental Advisory 贴纸；应与 CAA 无贴纸正面区分使用，不能当官方平扫',
        needsReview: true,
        width: 1600
      },
      {
        id: 'thryft-back',
        title: 'Thryft 商品實拍 — 封底',
        slot: 'back',
        page: null,
        url: 'https://cdn.shopify.com/s/files/1/0110/0598/4849/files/6ff1fdaa-be3b-48e7-a5b9-772091340488.jpg_processed.png?v=1729233982&width=1600',
        fallbackUrls: ['https://cdn.shopify.com/s/files/1/0110/0598/4849/files/6ff1fdaa-be3b-48e7-a5b9-772091340488.jpg_processed.png?v=1729233982&width=900'],
        sourcePage: THRYFT_PAGE,
        platform: 'Thryft',
        sourceTitle: '七里香 by Jay Chou（Alfa Music / 2004 / Taiwan）',
        kind: 'public-listing-photo',
        trust: 0.72,
        matchStatus: 'probable-release',
        matchConfidence: 0.8,
        matchNote: '同一销售页图组的盘面实拍印有目录号 AFD0429 B101007；封底曲目与 Alfa 版资料一致，视为高可信同版实拍',
        note: '公共销售平台封底/曲目页实拍（1600×1440），白底裁切处理；非平扫，表面有轻微反光/边角磨痕',
        needsReview: true,
        width: 1600
      },
      {
        id: 'thryft-booklet-spread',
        title: 'Thryft 商品實拍 — 歌詞本內頁跨頁',
        slot: 'booklet',
        page: null,
        url: 'https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2f8935fe-3e3e-4f79-860d-3f006970fb67.jpg_processed.png?v=1729233982&width=1600',
        fallbackUrls: ['https://cdn.shopify.com/s/files/1/0110/0598/4849/files/2f8935fe-3e3e-4f79-860d-3f006970fb67.jpg_processed.png?v=1729233982&width=900'],
        sourcePage: THRYFT_PAGE,
        platform: 'Thryft',
        sourceTitle: '七里香 by Jay Chou（Alfa Music / 2004 / Taiwan）',
        kind: 'public-listing-photo',
        trust: 0.72,
        matchStatus: 'probable-release',
        matchConfidence: 0.78,
        matchNote: '同一销售页图组含目录号 AFD0429 B101007 的碟面照片；此处只能证明同版销售商品含此跨页，页码未标',
        note: '公共销售平台展开内页其中一跨页实拍（1600×1440，车内/车旁军装男子与黑色轿车）；非整本逐页，页码未知，装订中缝可见',
        needsReview: true,
        width: 1600
      },
      {
        id: 'thryft-disc-cd',
        title: 'Thryft 商品實拍 — CD 盤面',
        slot: 'disc',
        page: 1,
        url: 'https://cdn.shopify.com/s/files/1/0110/0598/4849/files/7e210372-d3dd-4724-a3ba-1e92128f4fac.jpg_processed.png?v=1729233981&width=1600',
        fallbackUrls: ['https://cdn.shopify.com/s/files/1/0110/0598/4849/files/7e210372-d3dd-4724-a3ba-1e92128f4fac.jpg_processed.png?v=1729233981&width=900'],
        sourcePage: THRYFT_PAGE,
        platform: 'Thryft',
        sourceTitle: '七里香 by Jay Chou（Alfa Music / 2004 / Taiwan）',
        kind: 'public-listing-photo',
        trust: 0.75,
        matchStatus: 'catalog-match',
        matchConfidence: 0.9,
        matchNote: 'CD 盘面清晰印有目录号 AFD0429 B101007 与 2004 Alfa Music 版权行，与目标 Release 目录号一致；盘面型号/编号为直接匹配证据',
        note: '第一碟 CD 盘面实拍（1600×1440），可见 AFD0429 B101007、Alfa Music、vol.5、CD 字样；盘面有使用划痕，非平扫',
        needsReview: true,
        width: 1600
      },
      {
        id: 'biggo-signed-tray-discs',
        title: 'BigGo / Yahoo 拍賣實拍 — 阿爾發簽名版（透明托盤、雙碟）',
        slot: 'tray',
        page: null,
        url: 'https://aka.doubaocdn.com/l/d5EFD0zMkE',
        fallbackUrls: [],
        sourcePage: BIGGO_SIGNED_PAGE,
        platform: 'BigGo（Yahoo 拍賣聚合）',
        sourceTitle: '周杰倫 七里香 阿爾發簽名版',
        kind: 'public-auction-photo',
        trust: 0.66,
        matchStatus: 'probable-release',
        matchConfidence: 0.65,
        matchNote: '阿爾發簽名版拍賣合照；包裝、透明托盤、CD/VCD 雙碟與歌迷卡等特徵接近目標 2004 Alfa 版，但照片未逐項顯示目錄號',
        note: '1400×1464 拍賣實拍合照：下方兩只透明托盤與中軸清楚可見，托盤下透出背面印刷圖；左盤印 CD、右盤印 VCD 且有彩虹反光；上方另有簽名宣傳卡、預購禮與歌迷卡。非單件平拍，量產普通版托盤仍需實物復核',
        needsReview: true,
        width: 1600
      },
      {
        id: 'biggo-obi-side',
        title: 'BigGo / Yahoo 拍賣實拍 — 附側標及外紙盒',
        slot: 'other',
        page: null,
        url: 'https://aka.doubaocdn.com/l/ebvx5BL0Bf',
        fallbackUrls: [],
        sourcePage: BIGGO_OBI_PAGE,
        platform: 'BigGo（Yahoo 拍賣聚合）',
        sourceTitle: '周杰倫 七里香（附側標及外紙盒）',
        kind: 'public-auction-photo',
        trust: 0.66,
        matchStatus: 'probable-release',
        matchConfidence: 0.65,
        matchNote: '拍賣標題明示附側標及外紙盒；照片無目錄號，版本（Alfa 或其他再版）待復核',
        note: '1400×1549 拍賣實拍拼圖：上方為封底＋右側白色直幅 OBI（印「周杰倫 七里香 Jay」）；下方為透明寶石盒與外紙盒封面。可證明 OBI 與外紙盒存在，但沒有側脊邊視圖，不可當側脊平掃',
        needsReview: true,
        width: 1600
      },
      {
        id: 'auction-8308605-obi-layout',
        title: '7788 收藏實拍 — 2004 阿爾發首版帶全頁側標外紙盒',
        slot: 'other',
        page: null,
        url: 'https://pic13.997788.com/_pic_auction/00/08/30/86/8308605.jpg',
        fallbackUrls: ['https://pic9.997788.com/_pic_auction/00/08/30/86/8308605.jpg'],
        sourcePage: ECYWANG_PAGE,
        platform: '7788 收藏（經 ecywang 圖庫聚合）',
        sourceTitle: '周杰倫 七里香 Jay CD VCD 2004年阿爾發首版 帶全頁側標外紙盒',
        kind: 'public-auction-photo',
        trust: 0.68,
        matchStatus: 'probable-release',
        matchConfidence: 0.7,
        matchNote: '拍賣/收藏標題明示 2004 阿爾發首版 CD+VCD、全頁側標與外紙盒；照片可見雙碟、封底曲目與側標，但無目錄號近攝，仍需開盒核對',
        note: '1800×1800 收藏實拍拼圖：全頁白色側標（OBI）、封底、外紙盒、歌詞本封面（車內軍裝照）、兩張光盤與打開的托盤盒；右下角有 7788 水印。適合做包裝/OBI 存在性旁證，不適合直接當單件平掃或貼圖',
        needsReview: true,
        width: 1800
      }
    ],
    excluded: [
      {
        title: '淘寶 2004 台 JVR Sony 正版 CD+DVD（非環球再版）',
        url: 'https://mobile-phone.taobao.com/chanpin/0c364e5905efc0525e6f171448e09202.html',
        reason: '不同發行版：JVR/Sony 台版 CD+DVD，內頁為粉色多折頁；不是當前綁定的 Alfa Music CD+VCD 2004 版，圖片僅作版式旁證，不納入素材'
      },
      {
        title: 'haohuo 環球台版 CD+DVD+歌詞本',
        url: 'https://haohuo.jinritemai.com/ecommerce/trade/detail/index.html?origin_type=old_h5&id=3773248661769814217',
        reason: '不同發行版：環球 CD+DVD 再版；不能併入當前 Release 素材'
      },
      {
        title: '知音人論壇 JVR 唱片 2004 台版抓軌帖',
        url: 'https://www.zyrhires.com/forum.php?mod=viewthread&ordertype=1&tid=282',
        reason: 'JVR CD+DVD 版且圖片帶論壇水印；僅作版式參考，不納入同版證據'
      },
      {
        title: 'm58 七里香各版本商品圖',
        url: 'http://www.m58.net/Product/102/4678.aspx',
        reason: '多為帶 m58.net 水印的商品圖，且涵蓋預購版、普通版、CD+DVD 版等不同版本；僅做版式旁證，不納入同版素材'
      }
    ]
  },
  existingInputs: [
    { path: 'renderer/collection3d/refs/qilixiang-front.jpg', slotHint: 'front', label: '历史封面参考图（此前从公开资料整理，非 CAA 扫描）' },
    { path: 'renderer/collection3d/refs/qilixiang-back.jpg', slotHint: 'back', label: '历史封底参考图（公开商品图/资料裁切，可能含水印，未逐像素对应台版 2CD）' },
    { path: 'renderer/collection3d/refs/qilixiang-disc.jpg', slotHint: 'disc', label: '历史盘面参考图（来源与具体碟号未确认）' }
  ],
  knownGaps: [
    '滑套侧脊与内盒书脊的正拍/平扫（现有公共照片只有 OBI 与封底/封面，没有侧脊边视图）',
    '歌词本整本逐页平扫（目前只有一张展开跨页与一张封面的合照局部）',
    '第二碟 VCD 的完整单件盘面平扫（仅见合照旁的盘面）',
    '内托盘、滑套、歌词本、OBI 的实测尺寸与结构细部（当前托盘/滑套/歌词本尺寸为估算，OBI 尺寸未知）',
    '用户原始扫描/实拍（用于把 back/booklet/disc/tray/other 从 partial 提升为 covered）',
    '滑套与歌词本的实测尺寸（当前为估算）'
  ]
};