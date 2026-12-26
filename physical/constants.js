'use strict';

/* Phase 1 of the physical-record digitization system.
   This module only defines shared vocabulary and scoring constants; it does
   not contain any rendering code. */

const ASSET_SLOTS = [
  { id: 'front', label: '正面', component: '封面 / 盒盖', weight: 18, required: true },
  { id: 'back', label: '背面', component: '封底 / 曲目页', weight: 14, required: true },
  { id: 'booklet', label: '歌词本', component: '歌词本 / 内页', weight: 20, required: true },
  { id: 'disc', label: 'CD 盘面', component: '光盘印刷面', weight: 16, required: true },
  { id: 'tray', label: '内托盘', component: '托盘 / 盘扣', weight: 10, required: false },
  { id: 'spine', label: '侧脊', component: '侧脊 / 书脊', weight: 10, required: false },
  { id: 'other', label: '其他印刷品', component: '侧标 / OBI / 贴纸 / 海报 / 回函', weight: 12, required: false }
];

const SLOT_BY_ID = Object.fromEntries(ASSET_SLOTS.map(slot => [slot.id, slot]));

/* Trust is deliberately not a binary "has file" flag. A library cover only
   proves the cover artwork; a CAA upload is a community scan; a pre-existing
   web crop is weaker than a release-bound upload. */
const ASSET_TRUST = {
  'user-upload': 0.95,
  'user-scan': 0.98,
  'caa-image': 0.85,
  'public-listing-photo': 0.72,
  'public-auction-photo': 0.66,
  'discogs-image': 0.55,
  'web-reference': 0.5,
  'library-cover': 0.25,
  'derived': 0.15,
  'unknown': 0.1
};

const ASSET_KIND_LABEL = {
  'user-upload': '用户上传',
  'user-scan': '用户扫描',
  'caa-image': 'Cover Art Archive 社区图像',
  'public-listing-photo': '公共销售平台实拍（同版旁证）',
  'public-auction-photo': '公共拍卖/收藏实拍（同版旁证）',
  'discogs-image': 'Discogs 商品图 / 辅证',
  'web-reference': '历史网络参考图（待复核）',
  'library-cover': '曲库封面（仅封面设计）',
  'derived': '程序派生 / 裁切',
  'unknown': '未分类素材'
};

const MATCH_LABEL = {
  'confirmed-mbid': '已绑定具体 Release MBID',
  'confirmed-by-user': '用户手动关联到发行版本',
  'probable-release': '高可信发行匹配',
  'catalog-match': '按条码/编号匹配',
  'unverified': '来源与版本对应待复核'
};

const DIMENSION_STATUS = {
  verified: '可靠尺寸（标准/公开规格/实测）',
  estimated: '估算尺寸（仅作参考）',
  unknown: '未知尺寸'
};

const EVIDENCE_TIER = {
  'scan-complete': 'A · 关键面均有可信扫描/实拍',
  'partial-real-evidence': 'B · 部分真实素材 + 可靠核心尺寸',
  'estimated-structure': 'C · 仅有推断结构 / 辅助图',
  'metadata-only': 'D · 仅有发行元数据'
};

const IMAGE_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif']);
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

module.exports = {
  ASSET_SLOTS,
  SLOT_BY_ID,
  ASSET_TRUST,
  ASSET_KIND_LABEL,
  MATCH_LABEL,
  DIMENSION_STATUS,
  EVIDENCE_TIER,
  IMAGE_MIME,
  IMAGE_EXT
};